"""API smoke tests. Uses a throwaway SQLite file so no Postgres is needed in CI;
the literature table (pgvector) is excluded from create_all (tests/conftest.py).
Every request here is made as the account that owns patient 1."""

import pytest
from fastapi.testclient import TestClient

from app.core import db as dbmod
from app.main import app
from app.models import Patient, Session
from tests.conftest import API_TEST_USER, TEST_PASSWORD


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        r = c.post("/api/v1/auth/login",
                   json={"username": API_TEST_USER, "password": TEST_PASSWORD})
        assert r.status_code == 200, r.text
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

    asked = []

    def fake_analyze(path, exercise, target_rom_deg=None):
        asked.append((exercise, target_rom_deg))
        return CVAnalyzeResponse(peak_angle_deg=110, mean_angle_deg=80, rep_count=10,
                                 quality_score=0.9, model_version="stub")

    monkeypatch_module.setattr(clients, "analyze_video", fake_analyze)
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


    import hashlib

    from app.services.provenance import request_identity

    provenance = s["metrics"]["raw"]["provenance"]
    assert provenance["video"]["sha256"] == hashlib.sha256(b"x").hexdigest()
    assert provenance["request_sha256"] == request_identity(provenance["request"])
    assert provenance["request"]["plan"]["target_rom_deg"] == 120
    # The CV service is told the plan's target: it sizes the repetition rule by it.
    assert asked == [("flexion", 120)]
    assert s["metrics"]["raw"]["agent_model_version"] == "stub"
    assert client.get("/api/v1/progress").json()["points"][0]["session_id"] == sid


def test_movement_checks_are_stored_and_reach_the_agent(client, monkeypatch):
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients

    checks = [{"check": "trunk_lean", "status": "flagged", "value": 14, "threshold": 10,
               "unit": "deg", "severity": "mild", "reps": [2, 3], "detail": "backward"}]
    monkeypatch.setattr(clients, "analyze_video", lambda p, e, t=None: CVAnalyzeResponse(
        peak_angle_deg=110, mean_angle_deg=80, rep_count=10, quality_score=0.9,
        model_version="stub", side="right", camera_view="side", movement_checks=checks))
    seen = []

    def recommend(req):
        seen.append(req)
        return AgentRecommendResponse(summary="ok", body="ok", citations=[],
                                      escalate=False, model_version="stub")

    monkeypatch.setattr(clients, "recommend", recommend)
    r = client.post("/api/v1/sessions", data={"exercise": "flexion"}, files={"video": ("a.mp4", b"x")})
    s = client.get(f"/api/v1/sessions/{r.json()['id']}").json()
    expected = {"side": "right", "camera_view": "side", "checks": checks}
    assert s["metrics"]["raw"]["movement"] == expected
    assert seen[0].current.raw["movement"] == expected


def test_service_issues_are_stored_and_returned(client, monkeypatch):
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients

    monkeypatch.setattr(clients, "analyze_video", lambda p, e, t=None: CVAnalyzeResponse(
        peak_angle_deg=110, mean_angle_deg=80, rep_count=10, quality_score=0.9, model_version="stub"))
    issues = [{"service": "llm", "detail": "429 RESOURCE_EXHAUSTED"}]
    monkeypatch.setattr(clients, "recommend", lambda req: AgentRecommendResponse(
        summary="ok", body="ok", citations=[], escalate=False, model_version="template",
        service_issues=issues))
    r = client.post("/api/v1/sessions", data={"exercise": "flexion"}, files={"video": ("a.mp4", b"x")})
    s = client.get(f"/api/v1/sessions/{r.json()['id']}").json()
    assert s["service_issues"] == issues
    assert s["metrics"]["raw"]["service_issues"] == issues


def test_sessions_without_service_issues_return_an_empty_list(client):
    sessions = client.get("/api/v1/sessions").json()
    old = client.get(f"/api/v1/sessions/{sessions[-1]['id']}").json()
    assert isinstance(old["service_issues"], list)


def test_forward_emails_pt_and_stamps_once(client, monkeypatch_module):
    from app.models import Patient
    from app.services import mailer

    sid = client.get("/api/v1/sessions").json()[0]["id"]

    # No PT email on file -> 409, nothing sent.
    r = client.post(f"/api/v1/sessions/{sid}/forward")
    assert r.status_code == 409
    with dbmod.SessionLocal() as s:
        s.get(Patient, 1).pt_email = "pt@example.org"
        s.commit()

    # Mail not configured -> 503, timestamp still empty.
    r = client.post(f"/api/v1/sessions/{sid}/forward")
    assert r.status_code == 503
    assert client.get(f"/api/v1/sessions/{sid}").json()["recommendation"]["forwarded_to_pt_at"] is None

    sent = []
    monkeypatch_module.setattr(mailer, "send", lambda report: sent.append(report))
    monkeypatch_module.setattr(mailer.settings, "smtp_host", "fake")
    r = client.post(f"/api/v1/sessions/{sid}/forward")
    assert r.status_code == 200
    stamp = r.json()["recommendation"]["forwarded_to_pt_at"]
    assert stamp
    assert len(sent) == 1 and sent[0].to == "pt@example.org" and "110" in sent[0].text

    # Second click is idempotent: same timestamp, no second email.
    assert client.post(f"/api/v1/sessions/{sid}/forward").json()["recommendation"]["forwarded_to_pt_at"] == stamp
    assert len(sent) == 1


def test_pt_contact_can_be_saved_and_cleared(client):
    response = client.patch("/api/v1/patients/me/pt-contact",
                            json={"pt_email": "  therapist@example.org  "})
    assert response.status_code == 200
    assert response.json()["pt_email"] == "therapist@example.org"
    assert client.get("/api/v1/patients/me").json()["pt_email"] == "therapist@example.org"
    for invalid in ("not-an-email", "a@example.org\r\nBcc: x@example.org", "a@b.org,c@d.org"):
        assert client.patch("/api/v1/patients/me/pt-contact",
                            json={"pt_email": invalid}).status_code == 422
    assert client.patch("/api/v1/patients/me/pt-contact",
                        json={"pt_email": None}).json()["pt_email"] is None


def test_failed_email_can_be_retried(client, monkeypatch):
    import smtplib

    from app.models import Recommendation, Session, SessionMetrics, SessionStatus
    from app.services import mailer

    with dbmod.SessionLocal() as db:
        db.get(Patient, 1).pt_email = "pt@example.org"
        sess = Session(patient_id=1, exercise="flexion", video_path="test",
                       status=SessionStatus.complete)
        sess.metrics = SessionMetrics(peak_angle_deg=100, mean_angle_deg=80, rep_count=10,
                                      quality_score=0.9, quality_passed=True, recovery_score=90)
        sess.recommendation = Recommendation(summary="ok", body="report", citations=[])
        db.add(sess)
        db.commit()
        sid = sess.id

    def failure(*args):
        raise smtplib.SMTPException("provider rejected secret internal details")

    monkeypatch.setattr(mailer, "send_report", failure)
    response = client.post(f"/api/v1/sessions/{sid}/forward")
    assert response.status_code == 502
    assert "secret" not in response.text
    assert client.get(f"/api/v1/sessions/{sid}").json()["recommendation"]["forwarded_to_pt_at"] is None
    monkeypatch.setattr(mailer, "send_report", lambda *args: None)
    assert client.post(f"/api/v1/sessions/{sid}/forward").json()["recommendation"]["forwarded_to_pt_at"]


def test_upload_reads_recording_time_from_video_metadata(client, monkeypatch_module):
    from datetime import UTC, datetime, timedelta

    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients
    from tests.test_video_meta import mp4

    monkeypatch_module.setattr(
        clients, "analyze_video",
        lambda p, e, t=None: CVAnalyzeResponse(peak_angle_deg=110, mean_angle_deg=80,
                                               rep_count=10, quality_score=0.9,
                                               model_version="stub"),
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
    with dbmod.SessionLocal() as s:
        # Other tests insert complete sessions with placeholder paths ("test"), and
        # list order between same-second rows is not fixed: pick an uploaded one.
        sid = next(x["id"] for x in sessions if x["status"] == "complete"
                   and Path(s.get(SessionModel, x["id"]).video_path).exists())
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
        lambda p, e, t=None: CVAnalyzeResponse(peak_angle_deg=56, mean_angle_deg=40,
                                               rep_count=10, quality_score=0.9,
                                               model_version="stub"),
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


def test_forward_rejects_missing_and_incomplete_sessions(client):
    assert client.post("/api/v1/sessions/999999/forward").status_code == 404
    with dbmod.SessionLocal() as db:
        sess = Session(patient_id=1, exercise="flexion", video_path="test")
        db.add(sess)
        db.commit()
        sid = sess.id
    assert client.post(f"/api/v1/sessions/{sid}/forward").status_code == 409


def test_hard_red_flag_overrides_agent_and_withholds_exercise_advice(client, monkeypatch):
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients

    monkeypatch.setattr(clients, "analyze_video", lambda *args: CVAnalyzeResponse(
        peak_angle_deg=150, mean_angle_deg=80, rep_count=10,
        quality_score=0.9, model_version="test-cv",
    ))
    monkeypatch.setattr(clients, "recommend", lambda *args: AgentRecommendResponse(
        summary="Keep exercising", body="Increase repetitions", citations=[],
        escalate=False, model_version="test-agent",
    ))
    response = client.post("/api/v1/sessions", data={"exercise": "flexion"},
                           files={"video": ("a.mp4", b"hard-flag-video")})
    result = client.get(f"/api/v1/sessions/{response.json()['id']}").json()
    assert result["recommendation"]["escalate"]
    assert "ceiling" in result["recommendation"]["escalation_reason"]
    assert "Increase repetitions" not in result["recommendation"]["body"]


def test_low_quality_video_has_provenance_but_no_recommendation(client, monkeypatch):
    from app.schemas import CVAnalyzeResponse
    from app.services import clients

    monkeypatch.setattr(clients, "analyze_video", lambda *args: CVAnalyzeResponse(
        peak_angle_deg=150, mean_angle_deg=80, rep_count=10,
        quality_score=0.2, model_version="test-cv", quality_issues=["joints obscured"],
    ))
    def unexpected(*args):
        raise AssertionError("Agent must not run on low quality recordings")
    monkeypatch.setattr(clients, "recommend", unexpected)
    response = client.post("/api/v1/sessions", data={"exercise": "flexion"},
                           files={"video": ("a.mp4", b"blurry")})
    result = client.get(f"/api/v1/sessions/{response.json()['id']}").json()
    assert result["status"] == "needs_retake"
    assert result["recommendation"] is None
    assert result["metrics"]["recovery_score"] is None
    assert result["metrics"]["raw"]["provenance"]["video"]["size_bytes"] == 6


def test_analysis_excludes_later_sessions_and_checkins(client, monkeypatch, tmp_path):
    from datetime import datetime

    from app.models import HealthUpdate, SessionMetrics, SessionStatus
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients
    from app.services.pipeline import _process

    video = tmp_path / "clip.mp4"
    video.write_bytes(b"fixture")
    observed = []
    monkeypatch.setattr(clients, "analyze_video", lambda *args: CVAnalyzeResponse(
        peak_angle_deg=110, mean_angle_deg=80, rep_count=10,
        quality_score=0.9, model_version="test-cv",
    ))
    def recommend(req):
        observed.append(req)
        return AgentRecommendResponse(summary="ok", body="ok", citations=[],
                                      escalate=False, model_version="test-agent")
    monkeypatch.setattr(clients, "recommend", recommend)
    with dbmod.SessionLocal() as db:
        patient = Patient(display_name="Snapshot patient")
        db.add(patient)
        db.flush()
        for year, peak in ((2019, 100), (2021, 170)):
            previous = Session(patient_id=patient.id, exercise="flexion", video_path="old",
                               status=SessionStatus.complete, created_at=datetime(year, 1, 1))
            previous.metrics = SessionMetrics(
                peak_angle_deg=peak, mean_angle_deg=80, rep_count=10,
                quality_score=0.9, quality_passed=True, recovery_score=90,
            )
            db.add(previous)
        db.add_all([
            HealthUpdate(patient_id=patient.id, pain_score=2, notes="mild stiffness",
                         recorded_at=datetime(2019, 1, 1)),
            HealthUpdate(patient_id=patient.id, pain_score=9, notes="future concern",
                         recorded_at=datetime(2021, 1, 1)),
        ])
        current = Session(patient_id=patient.id, exercise="flexion", video_path=str(video),
                          recorded_at=datetime(2020, 1, 1), recorded_at_source="metadata",
                          created_at=datetime(2026, 1, 1))
        db.add(current)
        db.commit()
        _process(db, current.id)
        assert current.status == SessionStatus.complete
        req = observed[0]
        assert [p.peak_angle_deg for p in req.history] == [100]
        assert [u.pain_score for u in req.health_updates] == [2]
        assert req.timing.recorded_at_source == "metadata"
        assert current.metrics.raw["provenance"]["recorded_at"].startswith("2020-01-01")
        assert current.metrics.raw["provenance"]["request"]["health_updates"][0]["notes"] == "mild stiffness"


def test_legacy_forward_timestamp_does_not_prevent_actual_email(client, monkeypatch):
    from datetime import UTC, datetime

    from app.models import Recommendation, SessionMetrics, SessionStatus
    from app.services import mailer

    sent = []
    monkeypatch.setattr(mailer, "send_report", lambda patient, sess: sent.append(sess.id))
    with dbmod.SessionLocal() as db:
        db.get(Patient, 1).pt_email = "pt@example.org"
        sess = Session(patient_id=1, exercise="flexion", video_path="legacy",
                       status=SessionStatus.complete)
        sess.metrics = SessionMetrics(peak_angle_deg=100, mean_angle_deg=80, rep_count=10,
                                      quality_score=0.9, quality_passed=True, recovery_score=90)
        sess.recommendation = Recommendation(summary="ok", body="report", citations=[],
                                              forwarded_to_pt_at=datetime(2020, 1, 1, tzinfo=UTC))
        db.add(sess)
        db.commit()
        sid = sess.id
    response = client.post(f"/api/v1/sessions/{sid}/forward")
    assert response.status_code == 200
    assert sent == [sid]
    assert response.json()["metrics"]["raw"]["pt_delivery"]["recipient"] == "pt@example.org"
    assert client.post(f"/api/v1/sessions/{sid}/forward").status_code == 200
    assert sent == [sid]


def test_old_video_uses_recording_order_even_if_prior_video_uploaded_later(client, monkeypatch, tmp_path):
    from datetime import datetime

    from app.models import SessionMetrics, SessionStatus
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients
    from app.services.pipeline import _process

    clip = tmp_path / "old-video.mp4"
    clip.write_bytes(b"old clip")
    observed = []
    monkeypatch.setattr(clients, "analyze_video", lambda *args: CVAnalyzeResponse(
        peak_angle_deg=110, mean_angle_deg=80, rep_count=10,
        quality_score=0.9, model_version="test-cv",
    ))
    def recommend(req):
        observed.append(req)
        return AgentRecommendResponse(summary="ok", body="ok", citations=[],
                                      escalate=False, model_version="test-agent")
    monkeypatch.setattr(clients, "recommend", recommend)
    with dbmod.SessionLocal() as db:
        patient = Patient(display_name="Recording order patient")
        db.add(patient)
        db.flush()
        future = Session(patient_id=patient.id, exercise="flexion", video_path="unused",
                         status=SessionStatus.complete, recorded_at=datetime(2026, 1, 11))
        future.metrics = SessionMetrics(peak_angle_deg=170, mean_angle_deg=80, rep_count=10,
                                        quality_score=0.9, quality_passed=True, recovery_score=90)
        db.add(future)
        db.flush()
        current = Session(patient_id=patient.id, exercise="flexion", video_path=str(clip),
                          recorded_at=datetime(2026, 1, 10), recorded_at_source="metadata")
        db.add(current)
        db.flush()
        prior = Session(patient_id=patient.id, exercise="flexion", video_path="unused",
                        status=SessionStatus.complete, recorded_at=datetime(2026, 1, 8))
        prior.metrics = SessionMetrics(peak_angle_deg=110, mean_angle_deg=80, rep_count=10,
                                       quality_score=0.9, quality_passed=True, recovery_score=90)
        db.add(prior)
        db.commit()
        assert prior.id > current.id
        _process(db, current.id)
        assert [p.session_id for p in observed[0].history] == [prior.id]
        assert observed[0].timing.days_since_previous == 2
        assert current.metrics.raw["red_flags"] == []
        assert not current.recommendation.escalate


# What the app's live coaching counted during a recording (schemas.LiveSummary).
LIVE = {
    "version": "live-1", "ended": "target", "reps": 3, "target_reps": 3, "target_rom_deg": 120,
    "peaks_deg": [118.4, 121.0, 122.6], "target_hits": 2, "side": "left", "camera_view": "front",
    "faults": {"trunk_lean": [2], "uneven_reps": [1]},
}


def _upload_live(client, live):
    import json

    body = live if isinstance(live, str) else json.dumps(live)
    return client.post("/api/v1/sessions", data={"exercise": "flexion", "live_summary": body},
                       files={"video": ("a.mp4", b"x")})


def test_live_summary_is_stored_with_the_session_and_kept_out_of_the_analysis(client, monkeypatch):
    from app.schemas import AgentRecommendResponse, CVAnalyzeResponse
    from app.services import clients

    seen = {}
    monkeypatch.setattr(
        clients, "analyze_video",
        lambda p, e, t=None: CVAnalyzeResponse(peak_angle_deg=110, mean_angle_deg=80, rep_count=10,
                                       quality_score=0.9, model_version="stub"))

    def recommend(req):
        seen["req"] = req.model_dump_json()
        return AgentRecommendResponse(summary="ok", body="keep going", citations=[],
                                      escalate=False, model_version="stub")

    monkeypatch.setattr(clients, "recommend", recommend)
    r = _upload_live(client, LIVE)
    assert r.status_code == 202 and r.json()["live_summary"] == LIVE
    s = client.get(f"/api/v1/sessions/{r.json()['id']}").json()
    assert s["status"] == "complete" and s["live_summary"] == LIVE
    # The report is measured from the recording: the live numbers (3 repetitions,
    # a 122.6 degree best) change nothing, and neither the stored metrics nor the
    # agent's request carry them.
    assert s["metrics"]["rep_count"] == 10 and s["metrics"]["peak_angle_deg"] == 110
    assert s["metrics"]["recovery_score"] == pytest.approx(100 * (0.7 * 110 / 120 + 0.3), 0.01)
    assert "live" not in s["metrics"]["raw"]
    assert "live-1" not in seen["req"] and "122.6" not in seen["req"]


def test_uploads_without_live_coaching_have_no_live_summary(client):
    for extra in ({}, {"live_summary": ""}, {"live_summary": "  "}):
        r = client.post("/api/v1/sessions", data={"exercise": "flexion", **extra},
                        files={"video": ("a.mp4", b"x")})
        assert r.status_code == 202 and r.json()["live_summary"] is None


@pytest.mark.parametrize("bad,why", [
    ("{not json", "live_summary is not valid"),
    ("[1, 2]", "live_summary is not valid"),
    ({**LIVE, "ended": "bored"}, "ended"),
    ({**LIVE, "reps": -1}, "reps"),
    ({**LIVE, "peaks_deg": [118.4, 900]}, "peaks_deg"),
    ({**LIVE, "peaks_deg": [1.0] * 201}, "peaks_deg"),
    ({**LIVE, "faults": {"slouching": [1]}}, "faults"),
    ({**LIVE, "faults": {"trunk_lean": [0]}}, "faults"),
    ({**LIVE, "recovery_score": 100}, "recovery_score"),
    ({k: v for k, v in LIVE.items() if k != "reps"}, "reps"),
    ("x" * 20_001, "too long"),
])
def test_a_malformed_live_summary_is_refused_and_nothing_is_stored(client, bad, why):
    with dbmod.SessionLocal() as db:
        before = db.query(Session).count()
    r = _upload_live(client, bad)
    assert r.status_code == 422 and why in r.json()["detail"]
    with dbmod.SessionLocal() as db:
        assert db.query(Session).count() == before


def test_live_summary_defaults_cover_a_set_tracked_without_a_side_or_view(client):
    minimal = {k: v for k, v in LIVE.items() if k not in ("side", "camera_view", "faults")}
    r = _upload_live(client, {**minimal, "ended": "pain", "reps": 0, "peaks_deg": [],
                              "target_hits": 0})
    assert r.status_code == 202
    assert r.json()["live_summary"] == {
        **minimal, "ended": "pain", "reps": 0, "peaks_deg": [], "target_hits": 0,
        "side": None, "camera_view": "unknown", "faults": {}}
