from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app.api.deps import current_patient
from app.core.db import get_db
from app.models import ExercisePlan, HealthUpdate, Patient
from app.schemas import ExercisePlanOut, HealthUpdateIn, HealthUpdateOut, PatientOut, PTContactIn

router = APIRouter(tags=["patients"])


@router.get("/patients/me", response_model=PatientOut)
def me(patient: Patient = Depends(current_patient)):
    return patient


@router.patch("/patients/me/pt-contact", response_model=PatientOut)
def update_pt_contact(
    body: PTContactIn,
    patient: Patient = Depends(current_patient),
    db: DBSession = Depends(get_db),
):
    patient.pt_email = body.pt_email
    db.commit()
    db.refresh(patient)
    return patient


@router.get("/patients/me/plan", response_model=list[ExercisePlanOut])
def my_plan(patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)):
    return db.scalars(select(ExercisePlan).where(ExercisePlan.patient_id == patient.id)).all()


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
