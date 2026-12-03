"""Shared test setup: a throwaway SQLite database (no Postgres needed in CI) and
helpers to make signed-in clients. The pgvector literature table is left out.

The environment is set before anything imports `app`, because the database engine
is created on first import."""

import os
import secrets
import tempfile

os.environ.setdefault("ARCTRAC_DATABASE_URL",
                      "sqlite:///" + os.path.join(tempfile.mkdtemp(), "t.db"))
os.environ.setdefault("ARCTRAC_VIDEO_DIR", tempfile.mkdtemp())
os.environ.setdefault("ARCTRAC_NEWS_ENABLED", "false")  # tests never call Europe PMC

import pytest

# One random password for every account the tests create.
TEST_PASSWORD = secrets.token_urlsafe(12)
# The account that owns patient 1, which the older API tests act as.
API_TEST_USER = "api-test"


def init_sqlite() -> None:
    """Tables, plus patient 1 with a flexion plan and its account."""
    from app import models  # noqa: F401
    from app.core import db as dbmod
    from app.core import security
    from app.models import ExercisePlan, LiteratureChunk, Patient, User

    tables = [t for t in dbmod.Base.metadata.sorted_tables
              if t.name != LiteratureChunk.__tablename__]
    dbmod.Base.metadata.create_all(dbmod.engine, tables=tables)
    with dbmod.SessionLocal() as s:
        if s.get(Patient, 1) is None:
            user = User(username=API_TEST_USER, display_name="Test",
                        password_hash=security.hash_password(TEST_PASSWORD))
            s.add(user)
            s.flush()
            s.add(Patient(id=1, display_name="Test", user_id=user.id))
            s.add(ExercisePlan(patient_id=1, exercise="flexion", phase="p2",
                               target_rom_deg=120, target_reps=10, max_rom_deg=140))
            s.commit()


@pytest.fixture(scope="session", autouse=True)
def sqlite_app():
    """The app on SQLite for the whole run: startup creates tables with init_sqlite."""
    from app import main
    from app.core import db as dbmod

    mp = pytest.MonkeyPatch()
    mp.setattr(dbmod, "init_db", init_sqlite)
    mp.setattr(main, "init_db", init_sqlite)
    init_sqlite()
    yield
    mp.undo()


@pytest.fixture
def new_client():
    """`new_client()` gives a TestClient with its own cookies (its own browser)."""
    from fastapi.testclient import TestClient

    from app.main import app

    opened = []

    def make() -> TestClient:
        client = TestClient(app)
        client.__enter__()
        opened.append(client)
        return client

    yield make
    for client in opened:
        client.__exit__(None, None, None)


@pytest.fixture
def register():
    """`register(client, role="patient", **fields)` creates an account with a unique
    username and leaves `client` signed in as it. Returns the account, with the
    password under "password"."""

    def do(client, role: str = "patient", **fields) -> dict:
        body = {"username": f"u{secrets.token_hex(5)}", "password": TEST_PASSWORD,
                "display_name": f"Test {role}", "role": role, **fields}
        resp = client.post("/api/v1/auth/register", json=body)
        assert resp.status_code == 201, resp.text
        return {**resp.json(), "password": body["password"]}

    return do


@pytest.fixture
def patient(new_client, register):
    """A signed-in patient: (client, account)."""
    client = new_client()
    return client, register(client)


@pytest.fixture
def db():
    from app.core import db as dbmod

    with dbmod.SessionLocal() as session:
        yield session


def patient_id_of(client) -> int:
    return client.get("/api/v1/patients/me").json()["id"]
