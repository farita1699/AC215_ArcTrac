"""Seed the demo patient with a plan, and the demo accounts. Idempotent.
Run: `uv run python -m app.seed`.

Accounts: `demo` signs in as the demo patient and `demo-pt` as a therapist that
patient is linked to. Both get the password in ARCTRAC_DEMO_PASSWORD; without it no
demo sign-in is created (the patient data is still seeded), and the same goes for a
password shorter than 8 characters. A password that is set later is applied on the
next run; an existing password is never changed."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.core import security
from app.core.config import settings
from app.core.db import SessionLocal, init_db
from app.models import ExercisePlan, Patient, User
from app.models.account import ROLE_PATIENT, ROLE_THERAPIST

DEMO_USERNAME = "demo"
DEMO_PT_USERNAME = "demo-pt"
DEMO_WEEKS_POST_OP = 8  # as the demo history says


def ensure_user(db, username: str, display_name: str, role: str, password: str) -> User | None:
    user = db.scalar(select(User).where(User.username == username))
    if user is None and password:
        user = User(username=username, display_name=display_name, role=role,
                    password_hash=security.hash_password(password))
        if role == ROLE_THERAPIST:
            user.link_code = security.new_link_code()
        db.add(user)
        db.flush()
        print(f"created account {username}")
    return user


def demo_password() -> str:
    """The demo password, or "" when none is set or it breaks the rule every other
    account follows (8 to 128 characters). With "" no demo sign-in is created."""
    password = settings.demo_password
    problem = security.password_problem(password) if password else None
    if problem:
        print(f"ARCTRAC_DEMO_PASSWORD is not used: {problem}")
        return ""
    return password


def seed() -> None:
    password = demo_password()
    init_db()
    db = SessionLocal()
    try:
        patient = db.get(Patient, 1)
        if patient is None:
            patient = Patient(
                id=1,
                display_name="Demo Patient",
                medical_history=(
                    "Right shoulder arthroscopic rotator cuff repair, 8 weeks post-op. "
                    "Phase 2 (active-assisted ROM). No other relevant conditions."
                ),
                pt_email="pt@example.org",
            )
            db.add(patient)
            db.add_all(
                [
                    ExercisePlan(patient_id=1, exercise="flexion", phase="phase_2",
                                 target_rom_deg=120, target_reps=10, max_rom_deg=140),
                    ExercisePlan(patient_id=1, exercise="abduction", phase="phase_2",
                                 target_rom_deg=90, target_reps=10, max_rom_deg=110),
                    ExercisePlan(patient_id=1, exercise="scaption", phase="phase_2",
                                 target_rom_deg=100, target_reps=10, max_rom_deg=120),
                    ExercisePlan(patient_id=1, exercise="external_rotation", phase="phase_2",
                                 target_rom_deg=30, target_reps=10, max_rom_deg=45),
                ]
            )
            db.flush()
            print("seeded demo patient 1")
        else:
            print("demo patient already present")

        # Profile fields added with accounts: fill them in on older databases too.
        if patient.surgery_date is None:
            created = patient.created_at or datetime.now(UTC)
            patient.surgery_date = (created - timedelta(weeks=DEMO_WEEKS_POST_OP)).date()
        if patient.affected_side is None:
            patient.affected_side = "right"

        user = ensure_user(db, DEMO_USERNAME, patient.display_name, ROLE_PATIENT, password)
        therapist = ensure_user(db, DEMO_PT_USERNAME, "Demo Therapist", ROLE_THERAPIST, password)
        if user and patient.user_id is None:
            patient.user_id = user.id
        if therapist and patient.therapist_id is None:
            patient.therapist_id = therapist.id
        if not password and user is None:
            print("no demo sign-in was created: set ARCTRAC_DEMO_PASSWORD (8 characters or more)")
        db.commit()
    finally:
        db.close()
    # The demo patient was inserted with an explicit id: move the id sequence past it.
    from app.core.db import sync_patient_sequence

    sync_patient_sequence()


if __name__ == "__main__":
    seed()
