"""Exercise guide, recovery roadmap, handbooks and adherence."""

import itertools
from datetime import date, datetime

import pytest

from app import content
from app.models import Patient, Session, SessionStatus
from app.services import patients as svc
from tests.conftest import patient_id_of

API = "/api/v1"


def test_exercise_guide_covers_every_exercise_with_cues(patient):
    client, _ = patient
    guide = client.get(f"{API}/guide/exercises").json()
    assert [e["exercise"] for e in guide["exercises"]] == [
        "flexion", "abduction", "scaption", "external_rotation"]
    for entry in guide["exercises"]:
        assert entry["steps"] and entry["camera"]
        assert all(c["cue"] and c["title"] for c in entry["checks"])
        # Short wording for live coaching: every check that can be judged while the
        # patient moves has one; uneven repetitions are known only after the set.
        for c in entry["checks"]:
            assert bool(c["live_cue"]) == (c["check"] != "uneven_reps")
            assert c["live_cue"] is None or len(c["live_cue"]) <= 60
    assert "physical therapist" in guide["note"]


@pytest.mark.parametrize("days,weeks,stage", [
    (0, 0, "immobilization"), (13, 1, "immobilization"), (14, 2, "passive_rom"),
    (41, 5, "passive_rom"), (42, 6, "active_rom"), (83, 11, "active_rom"),
    (84, 12, "strengthening"), (400, 57, "strengthening"),
])
def test_roadmap_stage_follows_weeks_since_surgery(days, weeks, stage):
    today = date(2026, 12, 2)
    out = content.roadmap(date.fromordinal(today.toordinal() - days), today)
    assert out["weeks_since_surgery"] == weeks and out["current_stage"] == stage


def test_roadmap_without_a_usable_surgery_date_names_no_stage():
    today = date(2026, 12, 2)
    for surgery in (None, date(2027, 1, 1)):  # unknown, or still ahead
        out = content.roadmap(surgery, today)
        assert out["current_stage"] is None and out["weeks_since_surgery"] is None
        assert len(out["stages"]) == 4


def test_roadmap_stages_are_contiguous():
    stages = content.ROADMAP_STAGES
    assert stages[0]["from_week"] == 0 and stages[-1]["to_week"] is None
    for before, after in itertools.pairwise(stages):
        assert before["to_week"] == after["from_week"]


def test_roadmap_endpoint_uses_the_patients_surgery_date(patient):
    client, _ = patient
    assert client.get(f"{API}/guide/roadmap").json()["current_stage"] is None
    client.patch(f"{API}/patients/me", json={"surgery_date": "2020-01-01"})
    out = client.get(f"{API}/guide/roadmap").json()
    assert out["current_stage"] == "strengthening" and "consensus statement" in out["source"]


def test_a_therapist_reads_the_roadmap_with_no_stage_marked(new_client, register):
    pt = new_client()
    register(pt, role="therapist")
    out = pt.get(f"{API}/guide/roadmap").json()
    assert out["current_stage"] is None and len(out["stages"]) == 4
    assert pt.get(f"{API}/guide/exercises").status_code == 200


def test_handbooks_are_https_links_listed_once(patient):
    client, _ = patient
    books = client.get(f"{API}/resources/handbooks").json()["handbooks"]
    urls = [b["url"] for b in books]
    assert len(books) >= 5 and len(set(urls)) == len(urls)
    assert all(u.startswith("https://") for u in urls)
    assert all(b["title"] and b["publisher"] and b["kind"] for b in books)


def test_library_is_empty_without_the_literature_table(patient):
    client, _ = patient
    assert client.get(f"{API}/resources/library").json() == {"sources": []}


def _sessions(db, patient_id, stamps, status=SessionStatus.complete):
    for stamp in stamps:
        db.add(Session(patient_id=patient_id, exercise="flexion", video_path="none",
                       status=status, recorded_at=stamp))
    db.commit()


def test_adherence_counts_days_this_week_and_the_streak(patient, db):
    client, _ = patient
    pid = patient_id_of(client)
    today = date(2026, 12, 3)  # a Thursday
    _sessions(db, pid, [datetime(2026, 11, 28, 10), datetime(2026, 12, 1, 9),
                        datetime(2026, 12, 2, 9), datetime(2026, 12, 2, 18),
                        datetime(2026, 12, 3, 8)])
    _sessions(db, pid, [datetime(2026, 11, 30, 9)], status=SessionStatus.needs_retake)
    out = svc.adherence(db, db.get(Patient, pid), today=today)
    assert out.week_start == date(2026, 11, 30)
    assert out.days_this_week == 3  # Tue, Wed, Thu; the retake on Monday does not count
    assert out.streak_days == 3
    assert len(out.days) == 12 * 7 - 3 and out.days[-1].date == today
    assert {d.date.isoformat(): d.sessions for d in out.days if d.sessions} == {
        "2026-11-28": 1, "2026-12-01": 1, "2026-12-02": 2, "2026-12-03": 1}


def test_streak_survives_until_the_end_of_today(patient, db):
    client, _ = patient
    pid = patient_id_of(client)
    _sessions(db, pid, [datetime(2026, 12, 1, 9), datetime(2026, 12, 2, 9)])
    who = db.get(Patient, pid)
    assert svc.adherence(db, who, today=date(2026, 12, 3)).streak_days == 2  # nothing yet today
    assert svc.adherence(db, who, today=date(2026, 12, 4)).streak_days == 0  # a day was missed


def test_adherence_uses_the_patients_time_zone(patient, db):
    client, _ = patient
    pid = patient_id_of(client)
    _sessions(db, pid, [datetime(2026, 12, 2, 23, 30)])  # UTC
    who = db.get(Patient, pid)
    utc_day = svc.adherence(db, who, today=date(2026, 12, 3))
    east = svc.adherence(db, who, tz_offset_min=480, today=date(2026, 12, 3))  # UTC+8
    assert [d.date.day for d in utc_day.days if d.sessions] == [2]
    assert [d.date.day for d in east.days if d.sessions] == [3]


def test_adherence_endpoint(patient):
    client, _ = patient
    client.patch(f"{API}/patients/me", json={"weekly_goal": 4})
    out = client.get(f"{API}/adherence?tz_offset_min=-300").json()
    assert out["weekly_goal"] == 4 and out["streak_days"] == 0 and out["days_this_week"] == 0
    assert client.get(f"{API}/adherence?tz_offset_min=5000").status_code == 422
