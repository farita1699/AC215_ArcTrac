"""Shared dependencies: who is making the request.

Signing in (api/auth.py) sets an HttpOnly cookie that holds a random token; the
database keeps only its hash, with an expiry. `current_user` resolves the cookie to
the account, `current_patient` to the patient that account owns, and
`current_therapist` checks the role. Every data endpoint depends on one of them, so
no request can read another account's data."""

from datetime import UTC, datetime

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app.core import security
from app.core.db import get_db
from app.models import AuthSession, Patient, User
from app.models.account import ROLE_PATIENT, ROLE_THERAPIST

SESSION_COOKIE = "arctrac_session"


def utc(dt: datetime) -> datetime:
    """SQLite (tests) returns naive datetimes; Postgres returns aware ones."""
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt


def current_auth_session(request: Request, db: DBSession = Depends(get_db)) -> AuthSession:
    token = request.cookies.get(SESSION_COOKIE)
    row = None
    if token:
        row = db.scalar(
            select(AuthSession).where(AuthSession.token_hash == security.token_hash(token))
        )
    if row is None or utc(row.expires_at) <= datetime.now(UTC):
        raise HTTPException(status_code=401, detail="Sign in to continue")
    return row


def current_user(
    auth: AuthSession = Depends(current_auth_session), db: DBSession = Depends(get_db)
) -> User:
    user = db.get(User, auth.user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in to continue")
    return user


def current_patient(
    user: User = Depends(current_user), db: DBSession = Depends(get_db)
) -> Patient:
    if user.role != ROLE_PATIENT:
        raise HTTPException(status_code=403, detail="This is available to patient accounts only")
    patient = db.scalar(select(Patient).where(Patient.user_id == user.id))
    if patient is None:
        raise HTTPException(status_code=404, detail="No patient record for this account")
    return patient


def current_therapist(user: User = Depends(current_user)) -> User:
    if user.role != ROLE_THERAPIST:
        raise HTTPException(status_code=403, detail="This is available to therapist accounts only")
    return user
