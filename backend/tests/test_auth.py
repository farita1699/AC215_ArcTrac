"""Accounts: registering, signing in and out, and that one account cannot reach
another account's data."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.core import security
from app.core.config import settings
from app.models import AuthSession, Patient, Session, SessionStatus, User
from tests.conftest import patient_id_of

API = "/api/v1"
PROTECTED = ["/patients/me", "/patients/me/plan", "/sessions", "/progress", "/health-updates",
             "/adherence", "/chat/messages", "/news", "/guide/exercises", "/guide/roadmap",
             "/resources/handbooks", "/therapist/patients", "/auth/me"]


def test_password_hash_roundtrip_and_malformed_values():
    stored = security.hash_password("correct horse")
    assert stored.startswith("scrypt$") and "correct horse" not in stored
    assert security.verify_password("correct horse", stored)
    assert not security.verify_password("wrong horse", stored)
    assert security.hash_password("correct horse") != stored  # a new salt every time
    for bad in (None, "", "plain", "scrypt$1$2", "md5$a$b$c$d$e", "scrypt$x$8$1$AAAA$AAAA"):
        assert not security.verify_password("correct horse", bad)


@pytest.mark.parametrize("username,ok", [
    ("maria", True), ("m.garcia-2", True), ("ab", False), ("Maria", False),
    ("-maria", False), ("maria garcia", False), ("a" * 41, False),
])
def test_username_rules(username, ok):
    assert (security.username_problem(username) is None) == ok


def test_register_signs_in_and_creates_the_patient(new_client, register, db):
    client = new_client()
    account = register(client, surgery_date="2026-10-01", affected_side="left",
                       medical_history="  Left cuff repair.  ")
    assert account["role"] == "patient" and account["link_code"] is None
    assert "password" not in client.get(f"{API}/auth/me").json()
    me = client.get(f"{API}/patients/me").json()
    assert me["surgery_date"] == "2026-10-01" and me["affected_side"] == "left"
    assert me["medical_history"] == "Left cuff repair." and me["weekly_goal"] == 5
    assert client.get(f"{API}/patients/me/plan").json() == []  # no targets until a PT gives them

    user = db.scalar(select(User).where(User.username == account["username"]))
    assert security.verify_password(account["password"], user.password_hash)
    assert db.scalar(select(Patient).where(Patient.user_id == user.id)).display_name == "Test patient"


def test_session_cookie_is_http_only_and_the_token_is_stored_hashed(new_client, register, db):
    client = new_client()
    body = {"username": "cookie-check", "password": "a-long-password", "display_name": "C"}
    resp = client.post(f"{API}/auth/register", json=body)
    cookie = resp.headers["set-cookie"]
    assert "arctrac_session=" in cookie and "HttpOnly" in cookie and "SameSite=lax" in cookie
    token = client.cookies["arctrac_session"]
    stored = db.scalars(select(AuthSession.token_hash)).all()
    assert token not in stored and security.token_hash(token) in stored


def test_usernames_are_case_insensitive_and_unique(new_client, register):
    client = new_client()
    account = register(client)
    again = new_client().post(f"{API}/auth/register", json={
        "username": account["username"].upper(), "password": account["password"],
        "display_name": "Someone else"})
    assert again.status_code == 409
    signed_in = new_client().post(f"{API}/auth/login", json={
        "username": f"  {account['username'].upper()} ", "password": account["password"]})
    assert signed_in.status_code == 200


@pytest.mark.parametrize("change", [
    {"username": "ab"}, {"username": "has space"}, {"password": "short"},
    {"display_name": ""}, {"role": "admin"}, {"affected_side": "both"},
    {"therapist_code": "NOSUCH99"},
])
def test_register_rejects_bad_input(new_client, change):
    body = {"username": "valid-name", "password": "long-enough-password",
            "display_name": "Valid", **change}
    assert new_client().post(f"{API}/auth/register", json=body).status_code == 422


def test_registration_can_be_closed(new_client, monkeypatch):
    monkeypatch.setattr(settings, "registration_open", False)
    resp = new_client().post(f"{API}/auth/register", json={
        "username": "late-comer", "password": "long-enough-password", "display_name": "L"})
    assert resp.status_code == 403


@pytest.mark.parametrize("path", PROTECTED)
def test_everything_needs_a_sign_in(new_client, path):
    assert new_client().get(f"{API}{path}").status_code == 401


def test_wrong_password_and_unknown_user_get_the_same_answer(new_client, register):
    account = register(new_client())
    wrong = new_client().post(f"{API}/auth/login", json={
        "username": account["username"], "password": "not-the-password"})
    unknown = new_client().post(f"{API}/auth/login", json={
        "username": "nobody-here", "password": "not-the-password"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_logout_ends_the_session_on_the_server(new_client, register):
    client = new_client()
    register(client)
    token = client.cookies["arctrac_session"]
    assert client.post(f"{API}/auth/logout").status_code == 204
    assert client.get(f"{API}/auth/me").status_code == 401
    # A copy of the old cookie is no use either.
    thief = new_client()
    thief.cookies.set("arctrac_session", token)
    assert thief.get(f"{API}/auth/me").status_code == 401


def test_expired_session_is_refused(new_client, register, db):
    client = new_client()
    register(client)
    row = db.scalar(select(AuthSession).where(
        AuthSession.token_hash == security.token_hash(client.cookies["arctrac_session"])))
    row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    assert client.get(f"{API}/patients/me").status_code == 401


def test_change_password_signs_out_other_browsers(new_client, register):
    here = new_client()
    account = register(here)
    elsewhere = new_client()
    creds = {"username": account["username"], "password": account["password"]}
    assert elsewhere.post(f"{API}/auth/login", json=creds).status_code == 200

    wrong = here.post(f"{API}/auth/password", json={
        "current_password": "not-it", "new_password": "a-brand-new-password"})
    assert wrong.status_code == 403
    short = here.post(f"{API}/auth/password", json={
        "current_password": account["password"], "new_password": "short"})
    assert short.status_code == 422
    done = here.post(f"{API}/auth/password", json={
        "current_password": account["password"], "new_password": "a-brand-new-password"})
    assert done.status_code == 204
    assert here.get(f"{API}/auth/me").status_code == 200
    assert elsewhere.get(f"{API}/auth/me").status_code == 401
    assert new_client().post(f"{API}/auth/login", json=creds).status_code == 401
    assert new_client().post(f"{API}/auth/login", json={
        **creds, "password": "a-brand-new-password"}).status_code == 200


def test_a_patient_cannot_see_another_patients_data(new_client, register, db):
    alice, bob = new_client(), new_client()
    register(alice)
    register(bob)
    alice_id = patient_id_of(alice)
    sess = Session(patient_id=alice_id, exercise="flexion", video_path="none",
                   status=SessionStatus.complete)
    db.add(sess)
    db.commit()
    alice.post(f"{API}/health-updates", json={"pain_score": 4, "notes": "private note"})

    assert [s["id"] for s in alice.get(f"{API}/sessions").json()] == [sess.id]
    assert bob.get(f"{API}/sessions").json() == []
    assert bob.get(f"{API}/sessions/{sess.id}").status_code == 404
    assert bob.delete(f"{API}/sessions/{sess.id}").status_code == 404
    assert bob.post(f"{API}/sessions/{sess.id}/forward").status_code == 404
    assert bob.get(f"{API}/health-updates").json() == []
    assert alice.get(f"{API}/sessions/{sess.id}").status_code == 200


def test_profile_can_be_updated_field_by_field(patient):
    client, _ = patient
    r = client.patch(f"{API}/patients/me", json={"weekly_goal": 3, "surgery_date": "2026-09-15"})
    assert r.status_code == 200 and r.json()["weekly_goal"] == 3
    r = client.patch(f"{API}/patients/me", json={"medical_history": "Right side."})
    body = r.json()
    assert body["medical_history"] == "Right side." and body["surgery_date"] == "2026-09-15"
    assert client.patch(f"{API}/patients/me", json={"surgery_date": None}).json()["surgery_date"] is None
    assert client.patch(f"{API}/patients/me", json={"weekly_goal": 9}).status_code == 422
    assert client.patch(f"{API}/patients/me", json={"display_name": None}).json()["display_name"]
    assert client.patch(f"{API}/patients/me", json={"display_name": "   "}).json()["display_name"]


def test_a_new_name_shows_on_the_account_too(patient):
    client, _ = patient
    assert client.patch(f"{API}/patients/me", json={"display_name": " Sam Rivera "}).json()[
        "display_name"] == "Sam Rivera"
    assert client.get(f"{API}/auth/me").json()["display_name"] == "Sam Rivera"


def test_patient_enters_own_targets_and_needs_them_to_record(patient):
    client, _ = patient
    upload = {"data": {"exercise": "abduction"}, "files": {"video": ("a.mp4", b"x")}}
    refused = client.post(f"{API}/sessions", **upload)
    assert refused.status_code == 409 and "targets" in refused.json()["detail"]

    plan = {"phase": "phase_2", "target_rom_deg": 90, "target_reps": 10, "max_rom_deg": 110}
    saved = client.put(f"{API}/patients/me/plan/abduction", json=plan)
    assert saved.status_code == 200 and saved.json()["source"] == "patient"
    changed = client.put(f"{API}/patients/me/plan/abduction", json={**plan, "target_rom_deg": 95})
    assert changed.json()["id"] == saved.json()["id"]  # one row per exercise
    assert [p["target_rom_deg"] for p in client.get(f"{API}/patients/me/plan").json()] == [95]

    assert client.put(f"{API}/patients/me/plan/abduction",
                      json={**plan, "max_rom_deg": 80}).status_code == 422  # limit below target
    assert client.put(f"{API}/patients/me/plan/abduction",
                      json={**plan, "phase": "phase_9"}).status_code == 422
    assert client.put(f"{API}/patients/me/plan/jumping", json=plan).status_code == 404
    assert client.delete(f"{API}/patients/me/plan/abduction").status_code == 204
    assert client.get(f"{API}/patients/me/plan").json() == []


def test_a_therapist_account_has_no_patient_pages(new_client, register):
    client = new_client()
    register(client, role="therapist")
    for path in ("/patients/me", "/sessions", "/chat/messages", "/adherence"):
        assert client.get(f"{API}{path}").status_code == 403
