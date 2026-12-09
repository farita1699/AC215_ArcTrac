"""Session processing orchestrator.

    upload -> CV analyze -> quality gate -> recovery score -> agent -> store

It runs in a FastAPI BackgroundTask (in-process, no retry). The function takes
only a session id, so it can move to a task queue without changing the API layer."""

import logging
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session as DBSession

from app.core.config import settings
from app.core.db import SessionLocal
from app.models import (
    ExercisePlan,
    HealthUpdate,
    Patient,
    Recommendation,
    Session,
    SessionMetrics,
    SessionStatus,
)
from app.schemas import (
    AgentRecommendRequest,
    ExercisePlanOut,
    HealthUpdateOut,
    PatientOut,
    ProgressPoint,
    SessionMetricsOut,
    SessionTiming,
)
from app.services import clients
from app.services.provenance import request_identity, video_identity
from app.services.scoring import SCORING_VERSION, compute_recovery_score

log = logging.getLogger(__name__)


def process_session(session_id: int) -> None:
    db = SessionLocal()
    try:
        _process(db, session_id)
    except Exception as exc:
        log.exception("session %s failed", session_id)
        db.rollback()
        sess = db.get(Session, session_id)
        if sess:
            sess.status = SessionStatus.failed
            sess.error_message = str(exc)[:2000]
            db.commit()
    finally:
        db.close()


def _process(db: DBSession, session_id: int) -> None:
    sess = db.get(Session, session_id)
    if sess is None:
        return
    sess.status = SessionStatus.processing
    db.commit()

    # 1. Computer vision
    video = video_identity(Path(sess.video_path))
    plan = db.scalar(
        select(ExercisePlan).where(
            ExercisePlan.patient_id == sess.patient_id, ExercisePlan.exercise == sess.exercise
        )
    )
    # The plan's target sizes the swing of the arm that counts as a repetition.
    cv = clients.analyze_video(
        Path(sess.video_path), sess.exercise, plan.target_rom_deg if plan else None
    )

    # 2. Quality gate
    passed = cv.quality_score >= settings.quality_threshold

    # 3. Deterministic score + red flags
    history = _history(db, sess)
    # Recency is judged against when THIS session was recorded (video metadata
    # when plausible, else upload time), so an old video uploaded today doesn't
    # pretend to be current progress — and only recent sessions can trip the
    # decline red flag or count as "the previous session".
    current_time = _utc(sess.recorded_at or sess.created_at) or datetime.now(UTC)
    _annotate_recency(history, now=current_time, window_days=settings.recency_window_days)
    recent_peaks = [p.peak_angle_deg for p in history if p.is_recent][-3:]
    score = compute_recovery_score(
        peak_angle_deg=cv.peak_angle_deg,
        rep_count=cv.rep_count,
        target_rom_deg=plan.target_rom_deg if plan else None,
        target_reps=plan.target_reps if plan else None,
        max_rom_deg=plan.max_rom_deg if plan else None,
        recent_peaks=recent_peaks,
    )

    metrics = SessionMetrics(
        session_id=sess.id,
        peak_angle_deg=cv.peak_angle_deg,
        mean_angle_deg=cv.mean_angle_deg,
        rep_count=cv.rep_count,
        quality_score=cv.quality_score,
        quality_passed=passed,
        recovery_score=score.recovery_score if passed else None,
        raw={
            "quality_issues": cv.quality_issues,
            "angle_series": cv.angle_series,
            # Reaches the agent inside current.raw (the agent lifts it out).
            "movement": {
                "side": cv.side,
                "camera_view": cv.camera_view,
                "checks": cv.movement_checks,
            },
            "cv_model_version": cv.model_version,
            "red_flags": score.red_flags,
            "provenance": {
                "schema_version": 1,
                "video": video,
                "scoring_version": SCORING_VERSION,
                "quality_threshold": settings.quality_threshold,
                "recorded_at": current_time.isoformat(),
                "recorded_at_source": sess.recorded_at_source or "upload",
                "recency_window_days": settings.recency_window_days,
            },
        },
    )
    db.add(metrics)

    if not passed:
        sess.status = SessionStatus.needs_retake
        db.commit()
        return

    # 4. Agent
    patient = db.get(Patient, sess.patient_id)
    updates = db.scalars(
        select(HealthUpdate)
        .where(
            HealthUpdate.patient_id == sess.patient_id,
            HealthUpdate.recorded_at <= current_time,
        )
        .order_by(HealthUpdate.recorded_at.desc(), HealthUpdate.id.desc())
        .limit(5)
    ).all()
    recent = [p for p in history if p.is_recent]
    req = AgentRecommendRequest(
        patient=PatientOut.model_validate(patient),
        plan=ExercisePlanOut.model_validate(plan) if plan else None,
        current=SessionMetricsOut.model_validate(metrics),
        history=history,
        health_updates=[HealthUpdateOut.model_validate(u) for u in updates],
        timing=SessionTiming(
            recorded_at=current_time,
            recorded_at_source=sess.recorded_at_source or "upload",
            recency_window_days=settings.recency_window_days,
            days_since_previous=recent[-1].days_ago if recent else None,
        ),
    )
    # Keep an exact request snapshot before adding response metadata. This
    # captures the plan/check-ins/history used, even if they change later.
    request_snapshot = req.model_dump(mode="json")
    agent = clients.recommend(req)
    metrics.raw = {
        **metrics.raw,
        "agent_model_version": agent.model_version,
        # Shown to the patient by the app (SessionOut.service_issues).
        "service_issues": agent.service_issues,
        "provenance": {
            **metrics.raw["provenance"],
            "request": request_snapshot,
            "request_sha256": request_identity(request_snapshot),
            "agent": agent.provenance,
        },
    }

    # 5. Hard escalation override: deterministic red flags always win.
    escalate = agent.escalate or bool(score.red_flags)
    reasons = list(score.red_flags)
    for part in (agent.escalation_reason or "").split("; "):
        if part and part not in reasons:  # agent echoes our flags; don't repeat them
            reasons.append(part)
    reason = "; ".join(reasons) or None
    if score.red_flags and not agent.escalate:
        agent.summary = "Please contact your physical therapist before continuing."
        agent.body = (
            "This session requires clinician review: " + reason + ". "
            "No further exercise recommendation is given until your PT has reviewed it."
        )

    db.add(
        Recommendation(
            session_id=sess.id,
            summary=agent.summary,
            body=agent.body,
            citations=agent.citations,
            escalate=escalate,
            escalation_reason=reason,
        )
    )
    sess.status = SessionStatus.complete
    db.commit()


def _history(db: DBSession, sess: Session) -> list[ProgressPoint]:
    """Prior completed recordings, ordered by event time rather than upload id.

    A historical video can be uploaded after a newer recording. Only videos
    recorded before this session may contribute to its trend or red flags.
    """
    rows = db.execute(
        select(Session, SessionMetrics)
        .join(SessionMetrics, SessionMetrics.session_id == Session.id)
        .where(
            Session.patient_id == sess.patient_id,
            Session.exercise == sess.exercise,
            Session.id != sess.id,
            func.coalesce(Session.recorded_at, Session.created_at) < (sess.recorded_at or sess.created_at),
            Session.status == SessionStatus.complete,
            SessionMetrics.quality_passed.is_(True),
        )
        .order_by(func.coalesce(Session.recorded_at, Session.created_at), Session.id)
    ).all()
    return [
        ProgressPoint(
            session_id=s.id,
            exercise=s.exercise,
            recorded_at=s.recorded_at or s.created_at,
            peak_angle_deg=m.peak_angle_deg,
            recovery_score=m.recovery_score,
        )
        for s, m in rows
    ]


def _utc(dt: datetime | None) -> datetime | None:
    """SQLite (tests) returns naive datetimes; Postgres returns aware ones."""
    return dt.replace(tzinfo=UTC) if dt is not None and dt.tzinfo is None else dt


def _annotate_recency(history: list[ProgressPoint], now: datetime, window_days: int) -> None:
    """Fill days_ago / is_recent on each history point, relative to `now` (the
    current session's recording time). The agent gets these precomputed so the
    LLM never does date math; only in-window points inform progression."""
    for p in history:
        days = (now - _utc(p.recorded_at)).days
        p.days_ago = max(days, 0)
        # Keep the existing tolerance for a small clock skew, while excluding
        # genuinely future points even when this helper is used independently.
        age_seconds = (now - _utc(p.recorded_at)).total_seconds()
        p.is_recent = -120 <= age_seconds <= window_days * 86400
