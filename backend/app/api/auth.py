"""Accounts: register, sign in, sign out, change password.

A patient account owns one Patient row. A therapist account gets a link code;
patients who enter it (at registration or on their profile) become visible to that
therapist in the PT portal (api/therapist.py)."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DBSession

from app.api.deps import SESSION_COOKIE, current_auth_session, current_user
from app.core import security
from app.core.config import settings
from app.core.db import get_db
from app.models import AuthSession, Patient, User
from app.models.account import ROLE_PATIENT, ROLE_THERAPIST
from app.schemas import AccountOut, LoginIn, PasswordChangeIn, RegisterIn

router = APIRouter(prefix="/auth", tags=["auth"])


def find_therapist(db: DBSession, code: str) -> User | None:
    return db.scalar(
        select(User).where(User.link_code == code.strip().upper(), User.role == ROLE_THERAPIST)
    )


def start_session(db: DBSession, user: User, request: Request, response: Response) -> None:
    """Create a sign-in for `user` and put its token in the cookie."""
    token, token_hash = security.new_token()
    db.add(AuthSession(
        user_id=user.id, token_hash=token_hash,
        expires_at=datetime.now(UTC) + timedelta(days=settings.session_days),
    ))
    # Behind Cloud Run the app is served over HTTPS; locally over HTTP.
    secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    response.set_cookie(SESSION_COOKIE, token, max_age=settings.session_days * 86400,
                        httponly=True, secure=secure, samesite="lax", path="/")


@router.post("/register", response_model=AccountOut, status_code=201)
def register(body: RegisterIn, request: Request, response: Response,
             db: DBSession = Depends(get_db)):
    if not settings.registration_open:
        raise HTTPException(403, "New accounts cannot be created right now")
    username = security.normalize_username(body.username)
    for field, problem in (("username", security.username_problem(username)),
                           ("password", security.password_problem(body.password))):
        if problem:
            raise HTTPException(422, f"{field}: {problem}")
    if db.scalar(select(User.id).where(User.username == username)):
        raise HTTPException(409, "That username is taken")

    therapist = None
    if body.role == ROLE_PATIENT and body.therapist_code and body.therapist_code.strip():
        therapist = find_therapist(db, body.therapist_code)
        if therapist is None:
            raise HTTPException(422, "therapist_code: No therapist has that link code")

    user = User(username=username, password_hash=security.hash_password(body.password),
                role=body.role, display_name=body.display_name.strip())
    if body.role == ROLE_THERAPIST:
        user.link_code = security.new_link_code()
    db.add(user)
    try:
        db.flush()
        if body.role == ROLE_PATIENT:
            db.add(Patient(
                display_name=user.display_name, user_id=user.id,
                medical_history=(body.medical_history or "").strip() or None,
                surgery_date=body.surgery_date, affected_side=body.affected_side,
                therapist_id=therapist.id if therapist else None,
            ))
        start_session(db, user, request, response)
        db.commit()
    except IntegrityError as exc:  # same username registered at the same moment
        db.rollback()
        raise HTTPException(409, "That username is taken") from exc
    return user


@router.post("/login", response_model=AccountOut)
def login(body: LoginIn, request: Request, response: Response, db: DBSession = Depends(get_db)):
    user = db.scalar(select(User).where(User.username == security.normalize_username(body.username)))
    if user is None:
        security.burn_time(body.password)
    if user is None or not security.verify_password(body.password, user.password_hash):
        raise HTTPException(401, "Wrong username or password")
    # Old expired sign-ins of this account are of no use to anyone: drop them here.
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id,
                                         AuthSession.expires_at <= datetime.now(UTC)))
    start_session(db, user, request, response)
    db.commit()
    return user


@router.post("/logout", status_code=204)
def logout(request: Request, db: DBSession = Depends(get_db)):
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == security.token_hash(token)))
        db.commit()
    response = Response(status_code=204)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


@router.get("/me", response_model=AccountOut)
def me(user: User = Depends(current_user)):
    return user


@router.post("/password", status_code=204)
def change_password(body: PasswordChangeIn, user: User = Depends(current_user),
                    auth: AuthSession = Depends(current_auth_session),
                    db: DBSession = Depends(get_db)):
    if not security.verify_password(body.current_password, user.password_hash):
        raise HTTPException(403, "The current password is not right")
    if problem := security.password_problem(body.new_password):
        raise HTTPException(422, f"new_password: {problem}")
    user.password_hash = security.hash_password(body.new_password)
    # Sign out every other browser; this one stays signed in.
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.id != auth.id))
    db.commit()
    return Response(status_code=204)
