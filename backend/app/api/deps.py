"""Shared dependencies. `current_patient` is the auth seam: at Milestone 2 it
returns the demo patient; at Milestone 3 swap the body for JWT/OAuth decoding
and nothing else in the API layer changes."""

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session as DBSession

from app.core.config import settings
from app.core.db import get_db
from app.models import Patient


def current_patient(db: DBSession = Depends(get_db)) -> Patient:
    patient = db.get(Patient, settings.demo_patient_id)
    if patient is None:
        raise HTTPException(status_code=500, detail="Demo patient not seeded; run `make seed`.")
    return patient
