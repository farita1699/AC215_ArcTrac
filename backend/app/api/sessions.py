import logging
import smtplib
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import get_args

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Response,
    UploadFile,
)
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app.api.deps import current_patient
from app.core.config import settings
from app.core.db import get_db
from app.models import ExercisePlan, Patient, Session, SessionStatus
from app.schemas import Exercise, LiveSummary, ProgressOut, SessionOut, SessionSummary
from app.services import mailer
from app.services import patients as svc
from app.services.pipeline import process_session
from app.services.video_meta import resolve_recorded_at

log = logging.getLogger(__name__)
router = APIRouter(tags=["sessions"])

VALID_EXERCISES = set(get_args(Exercise))
MAX_LIVE_SUMMARY_CHARS = 20_000  # a full one is under 2,000


def _live_summary(raw: str | None) -> dict | None:
    """The optional live-coaching summary of an upload, checked against its
    schema. A malformed one is refused rather than stored half-understood."""
    if raw is None or not raw.strip():
        return None
    if len(raw) > MAX_LIVE_SUMMARY_CHARS:
        raise HTTPException(422, "live_summary is too long")
    try:
        return LiveSummary.model_validate_json(raw).model_dump(mode="json")
    except ValidationError as exc:
        problems = "; ".join(f"{'.'.join(map(str, e['loc'])) or 'live_summary'}: {e['msg']}"
                             for e in exc.errors()[:3])
        raise HTTPException(422, f"live_summary is not valid: {problems}") from exc


@router.post("/sessions", response_model=SessionOut, status_code=202)
async def create_session(
    background: BackgroundTasks,
    exercise: str = Form(...),
    video: UploadFile = File(...),
    live_summary: str | None = Form(None),
    patient: Patient = Depends(current_patient),
    db: DBSession = Depends(get_db),
):
    """Upload an exercise recording. Returns 202 immediately; poll GET /sessions/{id}
    until status is `complete`, `needs_retake`, or `failed`.

    `live_summary` (optional, JSON: schemas.LiveSummary) is what the app's live
    coaching counted while the recording was made. It is stored with the session
    and shown as "live estimates"; the analysis of the recording does not use it."""
    if exercise not in VALID_EXERCISES:
        raise HTTPException(400, f"exercise must be one of {sorted(VALID_EXERCISES)}")
    live = _live_summary(live_summary)
    # The score and the safety limit both come from the prescribed targets, so a
    # recording of an exercise without targets cannot be judged.
    has_plan = db.scalar(select(ExercisePlan.id).where(ExercisePlan.patient_id == patient.id,
                                                       ExercisePlan.exercise == exercise))
    if not has_plan:
        raise HTTPException(409, "No targets are set for this exercise yet. Add the targets "
                                 "your PT gave you on the Profile page, or link your therapist.")

    video_dir = Path(settings.video_dir) / str(patient.id)
    video_dir.mkdir(parents=True, exist_ok=True)
    suffix = Path(video.filename or "upload.mp4").suffix or ".mp4"
    dest = video_dir / f"{uuid.uuid4()}{suffix}"
    with dest.open("wb") as f:
        while chunk := await video.read(1024 * 1024):
            f.write(chunk)

    recorded_at, recorded_at_source = resolve_recorded_at(dest, datetime.now(UTC))
    sess = Session(
        patient_id=patient.id,
        exercise=exercise,
        video_path=str(dest),
        recorded_at=recorded_at,
        recorded_at_source=recorded_at_source,
        live_summary=live,
    )
    db.add(sess)
    db.commit()
    db.refresh(sess)

    background.add_task(process_session, sess.id)
    return sess


@router.get("/sessions", response_model=list[SessionSummary])
def list_sessions(patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)):
    return svc.session_summaries(db, patient.id)


@router.get("/sessions/{session_id}", response_model=SessionOut)
def get_session(
    session_id: int, patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)
):
    sess = db.get(Session, session_id)
    if sess is None or sess.patient_id != patient.id:
        raise HTTPException(404, "session not found")
    return sess


@router.delete("/sessions/{session_id}", status_code=204)
def delete_session(
    session_id: int, patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)
):
    """Delete a session with its metrics, recommendation and stored video.
    Deleting mid-processing is safe: the background task finds the row gone
    (or fails its insert) and stops without effect."""
    sess = db.get(Session, session_id)
    if sess is None or sess.patient_id != patient.id:
        raise HTTPException(404, "session not found")
    try:
        Path(sess.video_path).unlink(missing_ok=True)
    except OSError:
        pass  # a stale file is cleaned up later; the DB row must still go
    db.delete(sess)  # metrics + recommendation cascade (models/session.py)
    db.commit()
    return Response(status_code=204)


@router.post("/sessions/{session_id}/forward", response_model=SessionOut)
def forward_to_pt(
    session_id: int, patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)
):
    """Email the session report to the patient's PT (proposal objective 7) and
    record when it was sent. The timestamp is only written after delivery
    succeeds, so the button can be retried after an outage."""
    # Serialize concurrent clicks across backend workers. The lock is released
    # on commit (or by the request dependency on any error).
    sess = db.scalar(
        select(Session).where(Session.id == session_id, Session.patient_id == patient.id)
        .with_for_update()
    )
    if sess is None:
        raise HTTPException(404, "session not found")
    if sess.status != SessionStatus.complete or sess.recommendation is None or sess.metrics is None:
        raise HTTPException(409, "session has no recommendation to forward")
    # Older releases only stamped forwarded_to_pt_at without sending email.
    # A stored SMTP receipt distinguishes an accepted report from that marker.
    delivery = (sess.metrics.raw or {}).get("pt_delivery")
    if sess.recommendation.forwarded_to_pt_at is not None and delivery:
        return sess  # already sent; idempotent
    if not patient.pt_email:
        raise HTTPException(409, "no physical therapist email is on file for this patient")
    try:
        mailer.send_report(patient, sess)
    except mailer.MailNotConfigured as exc:
        raise HTTPException(503, f"email delivery is not configured: {exc}") from exc
    except (smtplib.SMTPException, OSError) as exc:
        log.exception("forwarding session %s to %s failed", sess.id, patient.pt_email)
        raise HTTPException(502, "could not send the report; please retry later") from exc
    sess.recommendation.forwarded_to_pt_at = datetime.now(UTC)
    sess.metrics.raw = {
        **(sess.metrics.raw or {}),
        "pt_delivery": {
            "recipient": patient.pt_email,
            "accepted_at": sess.recommendation.forwarded_to_pt_at.isoformat(),
        },
    }
    db.commit()
    db.refresh(sess)
    return sess


@router.get("/progress", response_model=ProgressOut)
def progress(
    exercise: str | None = None,
    patient: Patient = Depends(current_patient),
    db: DBSession = Depends(get_db),
):
    return ProgressOut(points=svc.progress_points(db, patient.id, exercise))
