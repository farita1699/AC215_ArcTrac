from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

ROLE_PATIENT = "patient"
ROLE_THERAPIST = "therapist"


class User(Base):
    """Someone who can sign in. A patient user owns one Patient row (patients.user_id);
    a therapist user sees the patients linked to them (patients.therapist_id)."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True, index=True)  # lowercase
    password_hash: Mapped[str] = mapped_column(String(200))  # core/security.py
    role: Mapped[str] = mapped_column(String(20), default=ROLE_PATIENT)
    display_name: Mapped[str] = mapped_column(String(120))
    # Therapists only: the code a patient enters to link their account to this PT.
    link_code: Mapped[str | None] = mapped_column(String(12), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuthSession(Base):
    """One sign-in. The browser holds the token in an HttpOnly cookie; only the
    token's SHA-256 is stored here. Deleting the row signs that browser out."""

    __tablename__ = "auth_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
