"""PT report email: content is built from stored session data only, and SMTP
delivery is exercised against a fake server (no network)."""

from datetime import UTC, datetime
from email import message_from_bytes

import pytest

from app.core.config import settings
from app.models import Patient, Recommendation, Session, SessionMetrics, SessionStatus
from app.services import mailer


def _session(escalate: bool = False) -> tuple[Patient, Session]:
    patient = Patient(id=1, display_name="Demo Patient", pt_email="pt@example.org",
                      medical_history="RCR 8 weeks post-op")
    sess = Session(id=7, patient_id=1, exercise="external_rotation", video_path="x",
                   status=SessionStatus.complete, created_at=datetime(2026, 10, 19, 9, 30, tzinfo=UTC))
    sess.metrics = SessionMetrics(
        peak_angle_deg=112.4, mean_angle_deg=80.1, rep_count=9, quality_score=0.93,
        quality_passed=True, recovery_score=88.2,
        raw={"red_flags": ["peak ROM 112° exceeds protocol ceiling 45°"] if escalate else []},
    )
    sess.recommendation = Recommendation(
        summary="Good session", body="Keep going <carefully>.",
        citations=[{"id": 3, "title": "ASSET consensus", "section": "Phase 2"}],
        escalate=escalate, escalation_reason="pain 8/10" if escalate else None,
    )
    return patient, sess


def test_report_contains_stored_numbers_and_sources():
    patient, sess = _session()
    r = mailer.build_report(patient, sess)
    assert r.to == "pt@example.org"
    assert "external rotation" in r.subject and "routine" in r.subject
    for needle in ("112", "80", "Repetitions: 9", "88/100", "93%", "ASSET consensus", "Phase 2",
                   "RCR 8 weeks", "2026-10-19 09:30"):
        assert needle in r.text, needle
    assert "&lt;carefully&gt;" in r.html  # body is escaped in HTML
    assert "Red flags" not in r.text


def test_escalated_report_is_flagged():
    patient, sess = _session(escalate=True)
    r = mailer.build_report(patient, sess)
    assert "CLINICIAN REVIEW REQUIRED" in r.subject
    assert "pain 8/10" in r.text
    assert "exceeds protocol ceiling" in r.text
    assert "Clinician review required" in r.html


def test_report_uses_video_recording_time_instead_of_upload_time():
    patient, sess = _session()
    sess.recorded_at = datetime(2026, 10, 1, 10, 0, tzinfo=UTC)
    sess.recorded_at_source = "metadata"
    report = mailer.build_report(patient, sess)
    assert "2026-10-01 10:00 UTC" in report.text
    assert "2026-10-01 10:00 UTC" in report.html
    assert "2026-10-19 09:30 UTC" not in report.text


def test_send_requires_smtp_host(monkeypatch):
    monkeypatch.setattr(settings, "smtp_host", "")
    with pytest.raises(mailer.MailNotConfigured):
        mailer.send(mailer.Report(to="a@b", subject="s", text="t", html="<p>t</p>"))


def test_send_delivers_multipart_message(monkeypatch):
    sent = {}

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            sent["host"], sent["port"] = host, port

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def starttls(self, context):
            sent["tls"] = True

        def login(self, user, password):
            sent["login"] = (user, password)

        def send_message(self, msg):
            sent["msg"] = msg

    monkeypatch.setattr(mailer.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(settings, "smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "smtp_port", 587)
    monkeypatch.setattr(settings, "smtp_starttls", True)
    monkeypatch.setattr(settings, "smtp_user", "u")
    monkeypatch.setattr(settings, "smtp_password", "p")

    patient, sess = _session()
    mailer.send_report(patient, sess)

    assert sent["host"] == "smtp.test" and sent["port"] == 587
    assert sent["tls"] and sent["login"] == ("u", "p")
    msg = message_from_bytes(bytes(sent["msg"]))
    assert msg["To"] == "pt@example.org"
    assert msg.is_multipart()
    assert {p.get_content_type() for p in msg.walk()} >= {"text/plain", "text/html"}


def test_implicit_tls_uses_ssl_connection(monkeypatch):
    sent = {}

    class FakeSSL:
        def __init__(self, host, port, timeout, context):
            sent["port"] = port
            assert context.check_hostname

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def send_message(self, message):
            sent["to"] = message["To"]

    monkeypatch.setattr(settings, "smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "smtp_port", 465)
    monkeypatch.setattr(settings, "smtp_ssl", True)
    monkeypatch.setattr(settings, "smtp_starttls", False)
    monkeypatch.setattr(settings, "smtp_user", "")
    monkeypatch.setattr(mailer.smtplib, "SMTP_SSL", FakeSSL)
    mailer.send_report(*_session())
    assert sent == {"port": 465, "to": "pt@example.org"}


def test_conflicting_tls_settings_are_not_treated_as_sent(monkeypatch):
    monkeypatch.setattr(settings, "smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "smtp_ssl", True)
    monkeypatch.setattr(settings, "smtp_starttls", True)
    with pytest.raises(mailer.MailNotConfigured):
        mailer.send_report(*_session())
