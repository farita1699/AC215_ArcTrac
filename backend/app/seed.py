"""Seed the demo patient + a plan. Idempotent. Run: `uv run python -m app.seed`."""

from app.core.db import SessionLocal, init_db
from app.models import ExercisePlan, Patient


def seed() -> None:
    init_db()
    db = SessionLocal()
    try:
        if db.get(Patient, 1) is None:
            db.add(
                Patient(
                    id=1,
                    display_name="Demo Patient",
                    medical_history=(
                        "Right shoulder arthroscopic rotator cuff repair, 8 weeks post-op. "
                        "Phase 2 (active-assisted ROM). No other relevant conditions."
                    ),
                    pt_email="pt@example.org",
                )
            )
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
            db.commit()
            print("seeded demo patient 1")
        else:
            print("demo patient already present")
    finally:
        db.close()


if __name__ == "__main__":
    seed()
