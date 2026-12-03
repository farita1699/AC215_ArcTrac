from typing import get_args

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session as DBSession

from app.api.auth import find_therapist
from app.api.deps import current_patient
from app.core.db import get_db
from app.models import ExercisePlan, HealthUpdate, Patient, User
from app.schemas import (
    AdherenceOut,
    Exercise,
    ExercisePlanIn,
    HealthUpdateIn,
    HealthUpdateOut,
    PatientProfileIn,
    PatientProfileOut,
    PlanOut,
    PTContactIn,
    TherapistLinkIn,
)
from app.services import patients as svc

router = APIRouter(tags=["patients"])

VALID_EXERCISES = set(get_args(Exercise))


@router.get("/patients/me", response_model=PatientProfileOut)
def me(patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)):
    return svc.profile(db, patient)


@router.patch("/patients/me", response_model=PatientProfileOut)
def update_profile(body: PatientProfileIn, patient: Patient = Depends(current_patient),
                   db: DBSession = Depends(get_db)):
    changes = {field: (value.strip() or None) if isinstance(value, str) else value
               for field, value in body.model_dump(exclude_unset=True).items()}
    if changes.get("display_name") is None:
        changes.pop("display_name", None)  # a name cannot be cleared
    for field, value in changes.items():
        setattr(patient, field, value)
    if "display_name" in changes and patient.user_id is not None:
        # One name everywhere: the account shows it too.
        db.get(User, patient.user_id).display_name = changes["display_name"]
    db.commit()
    db.refresh(patient)
    return svc.profile(db, patient)


@router.patch("/patients/me/pt-contact", response_model=PatientProfileOut)
def update_pt_contact(
    body: PTContactIn,
    patient: Patient = Depends(current_patient),
    db: DBSession = Depends(get_db),
):
    patient.pt_email = body.pt_email
    db.commit()
    db.refresh(patient)
    return svc.profile(db, patient)


@router.post("/patients/me/therapist", response_model=PatientProfileOut)
def link_therapist(body: TherapistLinkIn, patient: Patient = Depends(current_patient),
                   db: DBSession = Depends(get_db)):
    """Share this patient's sessions, check-ins and plan with the therapist who
    owns the link code."""
    therapist = find_therapist(db, body.code)
    if therapist is None:
        raise HTTPException(404, "No therapist has that link code")
    patient.therapist_id = therapist.id
    db.commit()
    return svc.profile(db, patient)


@router.delete("/patients/me/therapist", response_model=PatientProfileOut)
def unlink_therapist(patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)):
    patient.therapist_id = None
    db.commit()
    return svc.profile(db, patient)


@router.get("/patients/me/plan", response_model=list[PlanOut])
def my_plan(patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)):
    return svc.plans(db, patient.id)


@router.put("/patients/me/plan/{exercise}", response_model=PlanOut)
def set_my_plan(exercise: str, body: ExercisePlanIn, patient: Patient = Depends(current_patient),
                db: DBSession = Depends(get_db)):
    """A patient without a linked therapist enters the targets their PT gave them.
    Once a therapist is linked, only that therapist changes them."""
    if exercise not in VALID_EXERCISES:
        raise HTTPException(404, "unknown exercise")
    if patient.therapist_id is not None:
        raise HTTPException(403, "Your therapist sets your targets")
    return svc.upsert_plan(db, patient.id, exercise, body, source="patient")


@router.delete("/patients/me/plan/{exercise}", status_code=204)
def remove_my_plan(exercise: str, patient: Patient = Depends(current_patient),
                   db: DBSession = Depends(get_db)):
    if patient.therapist_id is not None:
        raise HTTPException(403, "Your therapist sets your targets")
    db.execute(delete(ExercisePlan).where(ExercisePlan.patient_id == patient.id,
                                          ExercisePlan.exercise == exercise))
    db.commit()
    return Response(status_code=204)


@router.get("/adherence", response_model=AdherenceOut)
def my_adherence(
    tz_offset_min: int = Query(default=0, ge=-840, le=840),
    patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db),
):
    return svc.adherence(db, patient, tz_offset_min)


@router.get("/health-updates", response_model=list[HealthUpdateOut])
def list_health_updates(
    patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)
):
    return db.scalars(
        select(HealthUpdate)
        .where(HealthUpdate.patient_id == patient.id)
        .order_by(HealthUpdate.recorded_at.desc())
    ).all()


@router.post("/health-updates", response_model=HealthUpdateOut, status_code=201)
def create_health_update(
    body: HealthUpdateIn,
    patient: Patient = Depends(current_patient),
    db: DBSession = Depends(get_db),
):
    row = HealthUpdate(patient_id=patient.id, pain_score=body.pain_score, notes=body.notes)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row
