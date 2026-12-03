"""The PT portal: linking with a code, what a therapist sees, and setting targets."""

from datetime import UTC, datetime, timedelta

from app.models import HealthUpdate, Recommendation, Session, SessionMetrics, SessionStatus
from tests.conftest import patient_id_of

API = "/api/v1"
PLAN = {"phase": "phase_2", "target_rom_deg": 120, "target_reps": 10, "max_rom_deg": 140}


def linked_pair(new_client, register):
    """(therapist client, therapist account, patient client, patient id)."""
    pt = new_client()
    account = register(pt, role="therapist")
    patient = new_client()
    register(patient, therapist_code=account["link_code"])
    return pt, account, patient, patient_id_of(patient)


def test_therapist_gets_a_link_code_and_patients_link_with_it(new_client, register):
    pt = new_client()
    account = register(pt, role="therapist")
    assert len(account["link_code"]) == 8
    assert pt.get(f"{API}/therapist/patients").json() == []

    patient = new_client()
    register(patient)
    assert patient.post(f"{API}/patients/me/therapist", json={"code": "ZZZZ9999"}).status_code == 404
    linked = patient.post(f"{API}/patients/me/therapist",
                          json={"code": f" {account['link_code'].lower()} "})
    assert linked.status_code == 200 and linked.json()["therapist_name"] == "Test therapist"
    assert [p["id"] for p in pt.get(f"{API}/therapist/patients").json()] == [patient_id_of(patient)]

    assert patient.delete(f"{API}/patients/me/therapist").json()["therapist_name"] is None
    assert pt.get(f"{API}/therapist/patients").json() == []


def test_registering_with_a_code_links_at_once(new_client, register):
    pt, _, _, patient_id = linked_pair(new_client, register)
    assert [p["id"] for p in pt.get(f"{API}/therapist/patients").json()] == [patient_id]


def test_therapist_sets_targets_and_the_patient_can_no_longer_edit_them(new_client, register):
    pt, _, patient, patient_id = linked_pair(new_client, register)
    saved = pt.put(f"{API}/therapist/patients/{patient_id}/plan/flexion", json=PLAN)
    assert saved.status_code == 200 and saved.json()["source"] == "therapist"
    assert patient.get(f"{API}/patients/me/plan").json()[0]["target_rom_deg"] == 120
    assert patient.put(f"{API}/patients/me/plan/flexion", json=PLAN).status_code == 403
    assert patient.delete(f"{API}/patients/me/plan/flexion").status_code == 403
    assert pt.put(f"{API}/therapist/patients/{patient_id}/plan/jumping", json=PLAN).status_code == 404
    assert pt.delete(f"{API}/therapist/patients/{patient_id}/plan/flexion").status_code == 204
    assert patient.get(f"{API}/patients/me/plan").json() == []


def test_a_therapist_only_reaches_linked_patients(new_client, register):
    pt, _, _, patient_id = linked_pair(new_client, register)
    stranger = new_client()
    register(stranger)
    stranger_id = patient_id_of(stranger)
    other_pt = new_client()
    register(other_pt, role="therapist")

    for client, pid in ((pt, stranger_id), (other_pt, patient_id)):
        assert client.get(f"{API}/therapist/patients/{pid}").status_code == 404
        assert client.get(f"{API}/therapist/patients/{pid}/progress").status_code == 404
        assert client.put(f"{API}/therapist/patients/{pid}/plan/flexion", json=PLAN).status_code == 404
    # A patient account cannot use the portal at all.
    assert stranger.get(f"{API}/therapist/patients").status_code == 403
    assert stranger.get(f"{API}/therapist/patients/{patient_id}").status_code == 403


def test_summary_and_detail_show_the_patients_activity(new_client, register, db):
    pt, _, _patient, patient_id = linked_pair(new_client, register)
    now = datetime.now(UTC)

    def add(days_ago: int, score: float, escalate: bool) -> int:
        sess = Session(patient_id=patient_id, exercise="flexion", video_path="none",
                       status=SessionStatus.complete, recorded_at=now - timedelta(days=days_ago))
        sess.metrics = SessionMetrics(peak_angle_deg=100, mean_angle_deg=80, rep_count=10,
                                      quality_score=0.9, quality_passed=True, recovery_score=score)
        sess.recommendation = Recommendation(summary="s", body="b", citations=[], escalate=escalate)
        db.add(sess)
        db.flush()
        return sess.id

    newest = add(1, 88.0, True)
    add(5, 80.0, False)
    add(20, 70.0, True)  # too old to count as an open flag or a session this week
    db.add(HealthUpdate(patient_id=patient_id, pain_score=6, notes="sore after sleeping"))
    db.commit()

    summary = pt.get(f"{API}/therapist/patients").json()[0]
    assert summary["sessions_7d"] == 2 and summary["open_flags"] == 1
    assert summary["latest_score"] == 88.0 and summary["latest_pain"] == 6

    detail = pt.get(f"{API}/therapist/patients/{patient_id}").json()
    assert next(s["id"] for s in detail["sessions"]) == newest
    assert detail["sessions"][0]["escalated"] is True
    assert detail["health_updates"][0]["notes"] == "sore after sleeping"
    assert detail["patient"]["therapist_name"] == "Test therapist"
    assert detail["adherence"]["weekly_goal"] == 5

    points = pt.get(f"{API}/therapist/patients/{patient_id}/progress?exercise=flexion").json()["points"]
    assert [p["recovery_score"] for p in points] == [70.0, 80.0, 88.0]
    one = pt.get(f"{API}/therapist/patients/{patient_id}/sessions/{newest}")
    assert one.status_code == 200 and one.json()["recommendation"]["escalate"] is True

    other = new_client()
    register(other)
    foreign = Session(patient_id=patient_id_of(other), exercise="flexion", video_path="none")
    db.add(foreign)
    db.commit()
    assert pt.get(f"{API}/therapist/patients/{patient_id}/sessions/{foreign.id}").status_code == 404
