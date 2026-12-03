"""Queries shared by the patient's own endpoints and the therapist portal, so both
show the same numbers."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session as DBSession

from app.models import (
    ExercisePlan,
    Patient,
    Recommendation,
    Session,
    SessionMetrics,
    SessionStatus,
    User,
)
from app.models.patient import DEFAULT_WEEKLY_GOAL
from app.schemas import (
    AdherenceDay,
    AdherenceOut,
    ExercisePlanIn,
    PatientProfileOut,
    ProgressPoint,
    SessionSummary,
)

ADHERENCE_WEEKS = 12


def profile(db: DBSession, patient: Patient) -> PatientProfileOut:
    therapist = db.get(User, patient.therapist_id) if patient.therapist_id else None
    return PatientProfileOut(
        id=patient.id, display_name=patient.display_name,
        medical_history=patient.medical_history, pt_email=patient.pt_email,
        surgery_date=patient.surgery_date, affected_side=patient.affected_side,
        weekly_goal=patient.weekly_goal or DEFAULT_WEEKLY_GOAL,
        therapist_name=therapist.display_name if therapist else None,
    )


def plans(db: DBSession, patient_id: int) -> list[ExercisePlan]:
    return list(db.scalars(
        select(ExercisePlan).where(ExercisePlan.patient_id == patient_id).order_by(ExercisePlan.id)
    ))


def upsert_plan(db: DBSession, patient_id: int, exercise: str, body: ExercisePlanIn,
                source: str) -> ExercisePlan:
    """Set the targets for one exercise (one row per patient and exercise)."""
    row = db.scalar(select(ExercisePlan).where(ExercisePlan.patient_id == patient_id,
                                               ExercisePlan.exercise == exercise))
    if row is None:
        row = ExercisePlan(patient_id=patient_id, exercise=exercise)
        db.add(row)
    row.phase = body.phase
    row.target_rom_deg = body.target_rom_deg
    row.target_reps = body.target_reps
    row.max_rom_deg = body.max_rom_deg
    row.source = source
    db.commit()
    db.refresh(row)
    return row


def session_summaries(db: DBSession, patient_id: int) -> list[SessionSummary]:
    rows = db.execute(
        select(Session, SessionMetrics, Recommendation.escalate)
        .outerjoin(SessionMetrics, SessionMetrics.session_id == Session.id)
        .outerjoin(Recommendation, Recommendation.session_id == Session.id)
        .where(Session.patient_id == patient_id)
        .order_by(func.coalesce(Session.recorded_at, Session.created_at).desc())
    ).all()
    return [
        SessionSummary(
            id=s.id,
            exercise=s.exercise,
            status=s.status.value,
            created_at=s.created_at,
            recorded_at=s.recorded_at,
            recorded_at_source=s.recorded_at_source,
            recovery_score=m.recovery_score if m else None,
            escalated=bool(escalate),
        )
        for s, m, escalate in rows
    ]


def progress_points(db: DBSession, patient_id: int, exercise: str | None) -> list[ProgressPoint]:
    q = (
        select(Session, SessionMetrics)
        .join(SessionMetrics, SessionMetrics.session_id == Session.id)
        .where(Session.patient_id == patient_id, SessionMetrics.quality_passed.is_(True))
        .order_by(func.coalesce(Session.recorded_at, Session.created_at))
    )
    if exercise:
        q = q.where(Session.exercise == exercise)
    return [
        ProgressPoint(
            session_id=s.id,
            exercise=s.exercise,
            recorded_at=s.recorded_at or s.created_at,
            peak_angle_deg=m.peak_angle_deg,
            recovery_score=m.recovery_score,
        )
        for s, m in db.execute(q).all()
    ]


def _aware(dt: datetime) -> datetime:
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt


def adherence(db: DBSession, patient: Patient, tz_offset_min: int = 0,
              today: date | None = None) -> AdherenceOut:
    """Practice days: days (in the patient's own time zone, given as minutes east of
    UTC) with at least one analysed session. A week runs Monday to Sunday. The streak
    counts back from today, or from yesterday when today has no session yet, so it
    does not drop to zero every morning."""
    offset = timedelta(minutes=tz_offset_min)
    today = today or (datetime.now(UTC) + offset).date()
    first = today - timedelta(days=today.weekday(), weeks=ADHERENCE_WEEKS - 1)
    rows = db.execute(
        select(func.coalesce(Session.recorded_at, Session.created_at))
        .where(Session.patient_id == patient.id, Session.status == SessionStatus.complete)
    ).scalars()
    per_day: dict[date, int] = {}
    for when in rows:
        day = (_aware(when) + offset).date()
        per_day[day] = per_day.get(day, 0) + 1

    cursor = today if per_day.get(today) else today - timedelta(days=1)
    streak = 0
    while per_day.get(cursor):
        streak += 1
        cursor -= timedelta(days=1)

    week_start = today - timedelta(days=today.weekday())
    days = [first + timedelta(days=i) for i in range((today - first).days + 1)]
    return AdherenceOut(
        weekly_goal=patient.weekly_goal or DEFAULT_WEEKLY_GOAL,
        days_this_week=sum(1 for d in days if d >= week_start and per_day.get(d)),
        streak_days=streak,
        week_start=week_start,
        days=[AdherenceDay(date=d, sessions=per_day.get(d, 0)) for d in days],
    )
