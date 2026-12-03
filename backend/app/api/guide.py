"""Read-only guidance pages: how to do each exercise, the recovery roadmap, the
official handbooks, and the sources ArcTrac's own answers draw on."""

import logging
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session as DBSession

from app import content
from app.api.deps import current_user
from app.core.db import get_db
from app.models import Patient, User
from app.models.account import ROLE_PATIENT

log = logging.getLogger(__name__)
router = APIRouter(tags=["guide"])


@router.get("/guide/exercises")
def exercise_guide(_: User = Depends(current_user)):
    return {
        "note": content.GUIDE_NOTE,
        "exercises": [
            {**entry, "checks": [{"check": c, **content.MOVEMENT_CUES[c]} for c in entry["checks"]]}
            for entry in content.EXERCISE_GUIDE
        ],
    }


@router.get("/guide/roadmap")
def roadmap(
    tz_offset_min: int = Query(default=0, ge=-840, le=840),
    user: User = Depends(current_user),
    db: DBSession = Depends(get_db),
):
    """The stages of recovery. A patient also gets their own place in them; a
    therapist reads the same stages with no stage marked."""
    surgery_date = None
    if user.role == ROLE_PATIENT:
        surgery_date = db.scalar(select(Patient.surgery_date).where(Patient.user_id == user.id))
    today = (datetime.now(UTC) + timedelta(minutes=tz_offset_min)).date()
    return content.roadmap(surgery_date, today)


@router.get("/resources/handbooks")
def handbooks(_: User = Depends(current_user)):
    return {"handbooks": content.HANDBOOKS}


@router.get("/resources/library")
def library(_: User = Depends(current_user), db: DBSession = Depends(get_db)):
    """The papers and protocols behind ArcTrac's recommendations and chat answers
    (the agent's literature table). Empty when that table is not there yet."""
    try:
        rows = db.execute(text(
            """SELECT source_id, MIN(title) AS title, MIN(year) AS year,
                      MIN(evidence_level) AS evidence_level,
                      MIN(intervention_type) AS intervention_type
               FROM literature_chunks
               WHERE intervention_type IS DISTINCT FROM 'movement_feedback'
               GROUP BY source_id ORDER BY MIN(year) DESC NULLS LAST, MIN(title)"""
        )).mappings().all()
    except SQLAlchemyError as exc:  # table missing (SQLite in tests, a database never synced)
        log.info("literature library unavailable: %s", type(exc).__name__)
        db.rollback()
        rows = []
    return {"sources": [dict(r) for r in rows]}
