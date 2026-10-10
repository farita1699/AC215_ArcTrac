"""API smoke tests. Uses a throwaway SQLite file so no Postgres is needed in CI;
the literature table (pgvector) is excluded from create_all here."""

import os
import tempfile

import pytest

os.environ["ARCTRAC_DATABASE_URL"] = "sqlite:///" + os.path.join(tempfile.mkdtemp(), "t.db")
os.environ["ARCTRAC_VIDEO_DIR"] = tempfile.mkdtemp()

from fastapi.testclient import TestClient

from app.core import db as dbmod
from app.main import app
from app.models import ExercisePlan, LiteratureChunk, Patient


def _init_sqlite():
    from app import models  # noqa: F401

    tables = [t for t in dbmod.Base.metadata.sorted_tables if t.name != LiteratureChunk.__tablename__]
    dbmod.Base.metadata.create_all(dbmod.engine, tables=tables)
    with dbmod.SessionLocal() as s:
        if s.get(Patient, 1) is None:
            s.add(Patient(id=1, display_name="Test"))
            s.add(ExercisePlan(patient_id=1, exercise="flexion", phase="p2",
                               target_rom_deg=120, target_reps=10, max_rom_deg=140))
            s.commit()


@pytest.fixture(scope="module")
def client(monkeypatch_module):
    monkeypatch_module.setattr(dbmod, "init_db", _init_sqlite)
    import app.main as m

    monkeypatch_module.setattr(m, "init_db", _init_sqlite)
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def monkeypatch_module():
    mp = pytest.MonkeyPatch()
    yield mp
    mp.undo()


def test_health(client):
    assert client.get("/api/v1/health").json()["status"] == "ok"


def test_me_and_plan(client):
    assert client.get("/api/v1/patients/me").json()["id"] == 1
    plan = client.get("/api/v1/patients/me/plan").json()
    assert plan[0]["exercise"] == "flexion"


def test_health_update_roundtrip(client):
    r = client.post("/api/v1/health-updates", json={"pain_score": 3, "notes": "stiff"})
    assert r.status_code == 201
    assert client.get("/api/v1/health-updates").json()[0]["pain_score"] == 3


def test_upload_rejects_bad_exercise(client):
    r = client.post("/api/v1/sessions", data={"exercise": "jumping"}, files={"video": ("a.mp4", b"x")})
    assert r.status_code == 400


def test_upload_runs_pipeline_with_stubbed_services(client, monkeypatch_module):
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients

    monkeypatch_module.setattr(
        clients, "analyze_video",
        lambda p, e: CVAnalyzeResponse(peak_angle_deg=110, mean_angle_deg=80, rep_count=10,
                                       quality_score=0.9, model_version="stub"),
    )
    monkeypatch_module.setattr(
        clients, "recommend",
        lambda req: AgentRecommendResponse(summary="ok", body="keep going", citations=[],
                                           escalate=False, model_version="stub"),
    )
    r = client.post("/api/v1/sessions", data={"exercise": "flexion"}, files={"video": ("a.mp4", b"x")})
    assert r.status_code == 202
    sid = r.json()["id"]
    # TestClient runs BackgroundTasks synchronously, so it is already done.
    s = client.get(f"/api/v1/sessions/{sid}").json()
    assert s["status"] == "complete"
    assert s["metrics"]["recovery_score"] == pytest.approx(100 * (0.7 * 110 / 120 + 0.3), 0.01)
    assert s["recommendation"]["summary"] == "ok"
    assert client.get("/api/v1/progress").json()["points"][0]["session_id"] == sid
    assert client.post(f"/api/v1/sessions/{sid}/forward").json()["recommendation"]["forwarded_to_pt_at"]
