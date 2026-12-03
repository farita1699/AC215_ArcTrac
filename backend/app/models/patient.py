from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base

DEFAULT_WEEKLY_GOAL = 5


class Patient(Base):
    __tablename__ = "patients"

    id: Mapped[int] = mapped_column(primary_key=True)
    display_name: Mapped[str] = mapped_column(String(120))
    # Free-text history the agent is allowed to reason over (surgery date,
    # affected side, comorbidities). Structured fields can be split out later.
    medical_history: Mapped[str | None] = mapped_column(Text)
    pt_email: Mapped[str | None] = mapped_column(String(254))
    # The account that signs in as this patient (models/account.py). NULL = no sign-in.
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), unique=True)
    # The therapist account this patient linked to with a link code; that PT sees
    # the patient's sessions and sets the exercise targets.
    therapist_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True)
    surgery_date: Mapped[date | None] = mapped_column(Date)
    affected_side: Mapped[str | None] = mapped_column(String(10))  # left | right
    # Practice days per week the patient aims for; NULL = DEFAULT_WEEKLY_GOAL.
    weekly_goal: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    health_updates: Mapped[list["HealthUpdate"]] = relationship(back_populates="patient")
    plans: Mapped[list["ExercisePlan"]] = relationship(back_populates="patient")


class HealthUpdate(Base):
    """Periodic patient-entered status: pain, notes, concerns. Feeds the agent."""

    __tablename__ = "health_updates"

    id: Mapped[int] = mapped_column(primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    pain_score: Mapped[int] = mapped_column(Integer)  # 0-10 NRS
    notes: Mapped[str | None] = mapped_column(Text)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    patient: Mapped[Patient] = relationship(back_populates="health_updates")


class ExercisePlan(Base):
    """A PT-prescribed exercise with its target. One row per exercise per phase."""

    __tablename__ = "exercise_plans"

    id: Mapped[int] = mapped_column(primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    exercise: Mapped[str] = mapped_column(String(40))  # flexion | abduction | scaption | external_rotation
    phase: Mapped[str] = mapped_column(String(40))  # e.g. "phase_2_active_assisted"
    target_rom_deg: Mapped[int] = mapped_column(Integer)
    target_reps: Mapped[int] = mapped_column(Integer)
    # Hard ceiling from protocol; exceeding it is a red flag the agent must escalate.
    max_rom_deg: Mapped[int | None] = mapped_column(Integer)
    # Who entered the targets: "therapist" or "patient" (as told by their PT);
    # NULL = seeded demo data.
    source: Mapped[str | None] = mapped_column(String(20))

    patient: Mapped[Patient] = relationship(back_populates="plans")
