"""The PT portal: a therapist sees the patients who linked to them with their link
code, and sets those patients' exercise targets. A patient who is not linked to the
signed-in therapist does not exist as far as these endpoints are concerned (404)."""

from datetime import UTC, datetime, timedelta
from typing import get_args

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session as DBSession

from app.api.deps import current_therapist, utc
from app.core.db import get_db
from app.models import (
    ExercisePlan,
    HealthUpdate,
    Patient,
    Recommendation,
    Session,
    SessionMetrics,
    User,
)
from app.schemas import (
    Exercise,
    ExercisePlanIn,
    PlanOut,
    ProgressOut,
    SessionOut,
    TherapistPatientDetail,
    TherapistPatientSummary,
)
from app.services import patients as svc

router = APIRouter(prefix="/therapist", tags=["therapist"])

VALID_EXERCISES = set(get_args(Exercise))
FLAG_WINDOW_DAYS = 14


def linked_patient(patient_id: int, therapist: User = Depends(current_therapist),
                   db: DBSession = Depends(get_db)) -> Patient:
    patient = db.get(Patient, patient_id)
    if patient is None or patient.therapist_id != therapist.id:
        raise HTTPException(404, "patient not found")
    return patient


@router.get("/patients", response_model=list[TherapistPatientSummary])
def my_patients(therapist: User = Depends(current_therapist), db: DBSession = Depends(get_db)):
    now = datetime.now(UTC)
    out = []
    patients = db.scalars(select(Patient).where(Patient.therapist_id == therapist.id)
                          .order_by(Patient.display_name))
    for patient in patients:
        when = func.coalesce(Session.recorded_at, Session.created_at)
        sessions = db.execute(
            select(when, SessionMetrics.recovery_score, Recommendation.escalate)
            .outerjoin(SessionMetrics, SessionMetrics.session_id == Session.id)
            .outerjoin(Recommendation, Recommendation.session_id == Session.id)
            .where(Session.patient_id == patient.id).order_by(when.desc())
        ).all()
        times = [utc(t) for t, _, _ in sessions]
        pain = db.execute(
            select(HealthUpdate.pain_score, HealthUpdate.recorded_at)
            .where(HealthUpdate.patient_id == patient.id)
            .order_by(HealthUpdate.recorded_at.desc(), HealthUpdate.id.desc()).limit(1)
        ).first()
        out.append(TherapistPatientSummary(
            id=patient.id, display_name=patient.display_name,
            surgery_date=patient.surgery_date, affected_side=patient.affected_side,
            last_session_at=times[0] if times else None,
            latest_score=next((score for _, score, _ in sessions if score is not None), None),
            sessions_7d=sum(1 for t in times if now - t <= timedelta(days=7)),
            open_flags=sum(1 for t, (_, _, esc) in zip(times, sessions, strict=True)
                           if esc and now - t <= timedelta(days=FLAG_WINDOW_DAYS)),
            latest_pain=pain[0] if pain else None,
            latest_pain_at=pain[1] if pain else None,
        ))
    return out


@router.get("/patients/{patient_id}", response_model=TherapistPatientDetail)
def patient_detail(
    tz_offset_min: int = Query(default=0, ge=-840, le=840),
    patient: Patient = Depends(linked_patient), db: DBSession = Depends(get_db),
):
    updates = db.scalars(
        select(HealthUpdate).where(HealthUpdate.patient_id == patient.id)
        .order_by(HealthUpdate.recorded_at.desc()).limit(20)
    ).all()
    return TherapistPatientDetail(
        patient=svc.profile(db, patient),
        plan=svc.plans(db, patient.id),
        health_updates=updates,
        sessions=svc.session_summaries(db, patient.id),
        adherence=svc.adherence(db, patient, tz_offset_min),
    )


@router.get("/patients/{patient_id}/progress", response_model=ProgressOut)
def patient_progress(exercise: str | None = None, patient: Patient = Depends(linked_patient),
                     db: DBSession = Depends(get_db)):
    return ProgressOut(points=svc.progress_points(db, patient.id, exercise))


@router.get("/patients/{patient_id}/sessions/{session_id}", response_model=SessionOut)
def patient_session(session_id: int, patient: Patient = Depends(linked_patient),
                    db: DBSession = Depends(get_db)):
    sess = db.get(Session, session_id)
    if sess is None or sess.patient_id != patient.id:
        raise HTTPException(404, "session not found")
    return sess


@router.put("/patients/{patient_id}/plan/{exercise}", response_model=PlanOut)
def set_plan(exercise: str, body: ExercisePlanIn, patient: Patient = Depends(linked_patient),
             db: DBSession = Depends(get_db)):
    if exercise not in VALID_EXERCISES:
        raise HTTPException(404, "unknown exercise")
    return svc.upsert_plan(db, patient.id, exercise, body, source="therapist")


@router.delete("/patients/{patient_id}/plan/{exercise}", status_code=204)
def remove_plan(exercise: str, patient: Patient = Depends(linked_patient),
                db: DBSession = Depends(get_db)):
    """Stop prescribing an exercise: the patient can no longer record it."""
    db.execute(delete(ExercisePlan).where(ExercisePlan.patient_id == patient.id,
                                          ExercisePlan.exercise == exercise))
    db.commit()
    return Response(status_code=204)
