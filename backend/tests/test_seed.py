"""The seed (app/seed.py) on its own empty SQLite database: what it creates, that a
second run changes nothing, and what the demo password switches on."""

from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker

from app import seed as seedmod
from app.core import security
from app.core.config import settings
from app.core.db import Base
from app.models import ExercisePlan, LiteratureChunk, Patient, User
from tests.conftest import TEST_PASSWORD


@pytest.fixture
def seed_db(tmp_path, monkeypatch):
    """`seed()` pointed at a fresh database. Yields (session factory, sequence calls)."""
    engine = create_engine(f"sqlite:///{tmp_path / 'seed.db'}")
    tables = [t for t in Base.metadata.sorted_tables if t.name != LiteratureChunk.__tablename__]
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(seedmod, "init_db", lambda: Base.metadata.create_all(engine, tables=tables))
    monkeypatch.setattr(seedmod, "SessionLocal", factory)
    # Postgres only: moves the id sequence past the demo patient. Recorded, not run.
    sequence_calls = []
    monkeypatch.setattr("app.core.db.sync_patient_sequence", lambda: sequence_calls.append(1))
    monkeypatch.setattr(settings, "demo_password", "")
    yield factory, sequence_calls
    engine.dispose()


def count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


def test_seed_without_a_password_creates_the_demo_patient_but_no_sign_in(seed_db, capsys):
    factory, sequence_calls = seed_db
    seedmod.seed()

    with factory() as db:
        patient = db.get(Patient, 1)
        assert patient.display_name == "Demo Patient" and patient.affected_side == "right"
        weeks = (date.today() - patient.surgery_date) / timedelta(weeks=1)
        assert weeks == pytest.approx(seedmod.DEMO_WEEKS_POST_OP, abs=0.3)
        plans = db.scalars(select(ExercisePlan).where(ExercisePlan.patient_id == 1)).all()
        assert {p.exercise for p in plans} == {"flexion", "abduction", "scaption", "external_rotation"}
        assert all(p.max_rom_deg > p.target_rom_deg for p in plans)
        assert count(db, User) == 0
        assert patient.user_id is None and patient.therapist_id is None
    assert sequence_calls == [1]
    assert "no demo sign-in was created" in capsys.readouterr().out


def test_seed_with_a_password_creates_both_demo_accounts_and_links_them(seed_db, monkeypatch):
    factory, _ = seed_db
    monkeypatch.setattr(settings, "demo_password", TEST_PASSWORD)
    seedmod.seed()

    with factory() as db:
        users = {u.username: u for u in db.scalars(select(User)).all()}
        assert set(users) == {seedmod.DEMO_USERNAME, seedmod.DEMO_PT_USERNAME}
        demo, therapist = users[seedmod.DEMO_USERNAME], users[seedmod.DEMO_PT_USERNAME]
        assert demo.role == "patient" and therapist.role == "therapist"
        assert security.verify_password(TEST_PASSWORD, demo.password_hash)
        assert TEST_PASSWORD not in demo.password_hash
        assert therapist.link_code and len(therapist.link_code) == security.LINK_CODE_LEN
        assert demo.link_code is None
        patient = db.get(Patient, 1)
        assert patient.user_id == demo.id and patient.therapist_id == therapist.id


def test_a_second_run_changes_nothing(seed_db, monkeypatch, capsys):
    factory, _ = seed_db
    monkeypatch.setattr(settings, "demo_password", TEST_PASSWORD)
    seedmod.seed()
    with factory() as db:
        before = {u.username: (u.id, u.password_hash, u.link_code) for u in db.scalars(select(User))}
        surgery = db.get(Patient, 1).surgery_date
    capsys.readouterr()

    # A different password on the second run must not replace the first one.
    monkeypatch.setattr(settings, "demo_password", TEST_PASSWORD + "-changed")
    seedmod.seed()

    with factory() as db:
        after = {u.username: (u.id, u.password_hash, u.link_code) for u in db.scalars(select(User))}
        assert after == before
        assert count(db, Patient) == 1 and count(db, ExercisePlan) == 4
        assert db.get(Patient, 1).surgery_date == surgery
    assert "demo patient already present" in capsys.readouterr().out


def test_a_password_set_later_adds_the_sign_ins_to_the_existing_patient(seed_db, monkeypatch):
    factory, _ = seed_db
    seedmod.seed()
    with factory() as db:
        assert count(db, User) == 0

    monkeypatch.setattr(settings, "demo_password", TEST_PASSWORD)
    seedmod.seed()

    with factory() as db:
        assert count(db, User) == 2 and count(db, Patient) == 1
        patient = db.get(Patient, 1)
        demo = db.scalar(select(User).where(User.username == seedmod.DEMO_USERNAME))
        assert patient.user_id == demo.id and patient.therapist_id is not None


def test_a_demo_password_shorter_than_the_account_rule_creates_no_sign_in(seed_db, monkeypatch, capsys):
    factory, _ = seed_db
    monkeypatch.setattr(settings, "demo_password", "short")
    seedmod.seed()

    with factory() as db:
        assert count(db, User) == 0 and count(db, Patient) == 1
    out = capsys.readouterr().out
    assert "ARCTRAC_DEMO_PASSWORD is not used" in out and "no demo sign-in was created" in out


def test_the_api_runs_the_seed_while_starting_only_when_asked(monkeypatch):
    """ARCTRAC_SEED_ON_START (docker compose sets it): one command gives a seeded stack."""
    from fastapi.testclient import TestClient

    from app import main

    runs = []
    monkeypatch.setattr(main, "seed", lambda: runs.append("seed"))
    monkeypatch.setattr(main, "init_db", lambda: runs.append("init_db"))

    with TestClient(main.app):
        pass
    assert runs == ["init_db"]

    monkeypatch.setattr(settings, "seed_on_start", True)
    with TestClient(main.app):
        pass
    assert runs == ["init_db", "seed"]
