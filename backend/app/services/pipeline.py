"""Session processing orchestrator.

    upload -> CV analyze -> quality gate -> recovery score -> agent -> store

At Milestone 2 this runs in a FastAPI BackgroundTask (in-process, fire-and-
forget). The function signature takes only a session id so it can be moved to a
Celery/Cloud Tasks worker later without changing the API layer."""

import logging
from pathlib import Path

from sqlalchemy import select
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
)
from app.services import clients
from app.services.scoring import compute_recovery_score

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
    cv = clients.analyze_video(Path(sess.video_path), sess.exercise)

    # 2. Quality gate
    passed = cv.quality_score >= settings.quality_threshold

    # 3. Deterministic score + red flags
    plan = db.scalar(
        select(ExercisePlan).where(
            ExercisePlan.patient_id == sess.patient_id, ExercisePlan.exercise == sess.exercise
        )
    )
    history = _history(db, sess.patient_id, sess.exercise, exclude=sess.id)
    recent_peaks = [p.peak_angle_deg for p in history[-3:]]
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
            "cv_model_version": cv.model_version,
            "red_flags": score.red_flags,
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
        .where(HealthUpdate.patient_id == sess.patient_id)
        .order_by(HealthUpdate.recorded_at.desc())
        .limit(5)
    ).all()
    req = AgentRecommendRequest(
        patient=PatientOut.model_validate(patient),
        plan=ExercisePlanOut.model_validate(plan) if plan else None,
        current=SessionMetricsOut.model_validate(metrics),
        history=history,
        health_updates=[HealthUpdateOut.model_validate(u) for u in updates],
    )
    agent = clients.recommend(req)

    # 5. Hard escalation override: deterministic red flags always win.
    escalate = agent.escalate or bool(score.red_flags)
    reasons = list(score.red_flags)
    for part in (agent.escalation_reason or "").split("; "):
        if part and part not in reasons:  # agent echoes our flags; don't repeat them
            reasons.append(part)
    reason = "; ".join(reasons) or None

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


def _history(db: DBSession, patient_id: int, exercise: str, exclude: int) -> list[ProgressPoint]:
    rows = db.execute(
        select(Session, SessionMetrics)
        .join(SessionMetrics, SessionMetrics.session_id == Session.id)
        .where(
            Session.patient_id == patient_id,
            Session.exercise == exercise,
            Session.id != exclude,
            SessionMetrics.quality_passed.is_(True),
        )
        .order_by(Session.created_at)
    ).all()
    return [
        ProgressPoint(
            session_id=s.id,
            exercise=s.exercise,
            recorded_at=s.created_at,
            peak_angle_deg=m.peak_angle_deg,
            recovery_score=m.recovery_score,
        )
        for s, m in rows
    ]
