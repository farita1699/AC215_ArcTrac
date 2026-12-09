import enum
from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Enum, Float, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base


class SessionStatus(str, enum.Enum):
    queued = "queued"  # video stored, waiting for CV
    processing = "processing"  # CV and/or agent running
    needs_retake = "needs_retake"  # failed quality gate; no recommendation issued
    complete = "complete"  # metrics + recommendation available
    failed = "failed"  # pipeline error; see error_message


class Session(Base):
    """One recorded exercise attempt by a patient."""

    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    exercise: Mapped[str] = mapped_column(String(40))
    video_path: Mapped[str] = mapped_column(String(500))
    status: Mapped[SessionStatus] = mapped_column(Enum(SessionStatus), default=SessionStatus.queued)
    error_message: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # When the exercise was recorded, per the video file's embedded metadata when
    # plausible (source "metadata"), else the upload time (source "upload").
    # created_at stays the untouched audit record. See services/video_meta.py.
    recorded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    recorded_at_source: Mapped[str | None] = mapped_column(String(10))
    # What the app's live coaching counted while this recording was made
    # (schemas.LiveSummary), or NULL for a recording made any other way. It is
    # shown next to the report as "live estimates" and nothing else reads it:
    # it is deliberately not in SessionMetrics.raw, which the scoring and the
    # agent see.
    live_summary: Mapped[dict[str, Any] | None] = mapped_column(JSON)

    metrics: Mapped["SessionMetrics | None"] = relationship(
        back_populates="session", uselist=False, cascade="all, delete-orphan"
    )
    recommendation: Mapped["Recommendation | None"] = relationship(
        back_populates="session", uselist=False, cascade="all, delete-orphan"
    )


class SessionMetrics(Base):
    """Output of the CV pipeline plus the deterministic recovery score."""

    __tablename__ = "session_metrics"

    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("sessions.id"), unique=True)
    peak_angle_deg: Mapped[float] = mapped_column(Float)
    mean_angle_deg: Mapped[float] = mapped_column(Float)
    rep_count: Mapped[int] = mapped_column(Integer)
    quality_score: Mapped[float] = mapped_column(Float)  # 0-1 from CV quality gate
    quality_passed: Mapped[bool] = mapped_column(Boolean)
    recovery_score: Mapped[float | None] = mapped_column(Float)  # 0-100, deterministic
    # Full per-frame angle series etc. Kept as JSON so the CV service can evolve
    # its output without a migration every time.
    raw: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    session: Mapped[Session] = relationship(back_populates="metrics")


class Recommendation(Base):
    """Agent output for a session. `escalate=True` means recommendations were
    withheld and the patient was told to contact their clinician."""

    __tablename__ = "recommendations"

    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("sessions.id"), unique=True)
    summary: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    citations: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    escalate: Mapped[bool] = mapped_column(Boolean, default=False)
    escalation_reason: Mapped[str | None] = mapped_column(Text)
    forwarded_to_pt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    session: Mapped[Session] = relationship(back_populates="recommendation")
