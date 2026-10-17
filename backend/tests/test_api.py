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
    # b"x" has no readable metadata -> recording time falls back to upload time.
    assert s["recorded_at_source"] == "upload" and s["recorded_at"]
    assert client.get("/api/v1/progress").json()["points"][0]["session_id"] == sid
    assert client.post(f"/api/v1/sessions/{sid}/forward").json()["recommendation"]["forwarded_to_pt_at"]


def test_upload_reads_recording_time_from_video_metadata(client, monkeypatch_module):
    from datetime import UTC, datetime, timedelta

    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients
    from tests.test_video_meta import mp4

    monkeypatch_module.setattr(
        clients, "analyze_video",
        lambda p, e: CVAnalyzeResponse(peak_angle_deg=110, mean_angle_deg=80, rep_count=10,
                                       quality_score=0.9, model_version="stub"),
    )
    captured = {}

    def fake_recommend(req):
        captured["req"] = req
        return AgentRecommendResponse(summary="ok", body="keep going", citations=[],
                                      escalate=False, model_version="stub")

    monkeypatch_module.setattr(clients, "recommend", fake_recommend)

    recorded = datetime.now(UTC).replace(microsecond=0) - timedelta(days=3)
    r = client.post("/api/v1/sessions", data={"exercise": "flexion"},
                    files={"video": ("clip.mp4", mp4(recorded))})
    s = client.get(f"/api/v1/sessions/{r.json()['id']}").json()
    assert s["recorded_at_source"] == "metadata"
    assert s["recorded_at"].startswith(recorded.strftime("%Y-%m-%dT%H:%M:%S"))

    # The agent payload carries timing + per-point recency computed by the backend.
    timing = captured["req"].timing
    assert timing.recorded_at_source == "metadata"
    assert timing.recency_window_days >= 1
    for p in captured["req"].history:
        assert p.days_ago is not None and p.is_recent is not None


def test_delete_session_removes_rows_and_video(client):
    from pathlib import Path

    from app.models import Recommendation, SessionMetrics
    from app.models import Session as SessionModel

    sessions = client.get("/api/v1/sessions").json()
    sid = next(s["id"] for s in sessions if s["status"] == "complete")
    with dbmod.SessionLocal() as s:
        video = Path(s.get(SessionModel, sid).video_path)
    assert video.exists()

    assert client.delete(f"/api/v1/sessions/{sid}").status_code == 204
    assert client.get(f"/api/v1/sessions/{sid}").status_code == 404
    assert not video.exists()
    with dbmod.SessionLocal() as s:
        assert s.query(SessionMetrics).filter_by(session_id=sid).first() is None
        assert s.query(Recommendation).filter_by(session_id=sid).first() is None

    assert client.delete("/api/v1/sessions/99999").status_code == 404


def test_stale_history_does_not_trip_decline_flag_or_count_as_previous(client, monkeypatch_module):
    """A 54° drop vs a session recorded outside the recency window must neither
    raise the decline red flag nor be offered to the agent as 'recent'."""
    from datetime import UTC, datetime, timedelta

    from app.models import Session as SessionModel
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients

    monkeypatch_module.setattr(
        clients, "analyze_video",
        lambda p, e: CVAnalyzeResponse(peak_angle_deg=56, mean_angle_deg=40, rep_count=10,
                                       quality_score=0.9, model_version="stub"),
    )
    captured = {}

    def fake_recommend(req):
        captured["req"] = req
        return AgentRecommendResponse(summary="ok", body="keep going", citations=[],
                                      escalate=False, model_version="stub")

    monkeypatch_module.setattr(clients, "recommend", fake_recommend)

    # Age every earlier flexion session (peaks 110) out of the recency window.
    with dbmod.SessionLocal() as s:
        for row in s.query(SessionModel).all():
            row.recorded_at = datetime.now(UTC) - timedelta(days=40)
        s.commit()

    r = client.post("/api/v1/sessions", data={"exercise": "flexion"}, files={"video": ("a.mp4", b"x")})
    sess = client.get(f"/api/v1/sessions/{r.json()['id']}").json()
    assert sess["status"] == "complete"
    assert not sess["recommendation"]["escalate"]  # no "dropped vs recent average"
    assert captured["req"].timing.days_since_previous is None
    assert all(p.is_recent is False for p in captured["req"].history)
