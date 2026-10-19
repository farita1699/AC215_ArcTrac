"""Email the session report to the patient's physical therapist (proposal objective 7).

Plain SMTP via the standard library, so no extra dependency. Where the mail goes
is decided by ARCTRAC_SMTP_* settings (app/core/config.py):

- docker compose points at the `mailpit` container, a local mail catcher with a
  web inbox at http://localhost:8025. Nothing leaves your machine.
- For real delivery set ARCTRAC_SMTP_HOST/PORT/USER/PASSWORD to a provider
  (Gmail app password, SendGrid, Mailgun ...) in .env.

`send_report` is the single seam the API calls; tests monkeypatch it."""

import logging
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage

from app.core.config import settings
from app.models import Patient, Session

log = logging.getLogger(__name__)


class MailNotConfigured(RuntimeError):
    pass


@dataclass
class Report:
    to: str
    subject: str
    text: str
    html: str


def build_report(patient: Patient, sess: Session) -> Report:
    """Render the report from stored data only: every number in the email is the
    same number the patient saw. Nothing is recomputed here."""
    m, r = sess.metrics, sess.recommendation
    assert m is not None and r is not None
    exercise = sess.exercise.replace("_", " ")
    recorded = sess.recorded_at or sess.created_at
    when = recorded.strftime("%Y-%m-%d %H:%M UTC") if recorded else ""
    flags = list((m.raw or {}).get("red_flags", []))
    status = "CLINICIAN REVIEW REQUIRED" if r.escalate else "routine"

    subject = f"ArcTrac report: {patient.display_name} - {exercise} - {status}"

    lines = [
        f"ArcTrac session report for {patient.display_name}",
        f"Exercise: {exercise}",
        f"Recorded: {when}",
        f"Session id: {sess.id}",
        "",
        "Measurements",
        f"  Peak range of motion: {m.peak_angle_deg:.0f} deg",
        f"  Mean range of motion: {m.mean_angle_deg:.0f} deg",
        f"  Repetitions: {m.rep_count}",
        f"  Recovery score: {m.recovery_score:.0f}/100" if m.recovery_score is not None else "  Recovery score: n/a",
        f"  Recording quality: {m.quality_score * 100:.0f}%",
        "",
    ]
    if r.escalate:
        lines += ["ESCALATION", f"  {r.escalation_reason or 'threshold crossed'}", ""]
    if flags:
        lines += ["Red flags (deterministic)"] + [f"  - {f}" for f in flags] + [""]
    lines += ["Recommendation shown to the patient", f"  {r.summary}", "", r.body, ""]
    if r.citations:
        lines += ["Sources cited"] + [
            f"  [{c.get('id')}] {c.get('title', '')}"
            + (f" - {c['section']}" if c.get("section") else "")
            for c in r.citations
        ] + [""]
    snapshot = (m.raw or {}).get("provenance", {}).get("request", {})
    history = snapshot.get("patient", {}).get("medical_history", patient.medical_history)
    if history:
        lines += ["Patient history at analysis", f"  {history}", ""]
    lines += [
        ("This report was generated automatically by ArcTrac from a home exercise "
        "recording. Measurements come from pose estimation on a single camera; "
        "the recommendation text was drafted by a language model and checked "
        "against the measurements and cited sources. It is not a clinical assessment."),
    ]
    text = "\n".join(lines)

    def esc(s: str) -> str:
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    banner = (
        '<p style="background:#fde8e8;border:1px solid #f5b5b5;padding:8px 12px;color:#7a1f1f">'
        f"<strong>Clinician review required.</strong> {esc(r.escalation_reason or '')}</p>"
        if r.escalate
        else ""
    )
    flag_html = (
        "<h3>Red flags</h3><ul>" + "".join(f"<li>{esc(f)}</li>" for f in flags) + "</ul>" if flags else ""
    )
    cites_html = (
        "<h3>Sources cited</h3><ol>"
        + "".join(
            f"<li>{esc(str(c.get('title', '')))}"
            + (f" &mdash; {esc(str(c['section']))}" if c.get("section") else "")
            + "</li>"
            for c in r.citations
        )
        + "</ol>"
        if r.citations
        else ""
    )
    score = f"{m.recovery_score:.0f}/100" if m.recovery_score is not None else "n/a"
    html = f"""<html><body style="font-family:system-ui,sans-serif;max-width:640px;color:#222">
<h2 style="margin-bottom:4px">ArcTrac session report</h2>
<p style="margin-top:0;color:#555">{esc(patient.display_name)} &middot; {esc(exercise)} &middot; {esc(when)} &middot; session {sess.id}</p>
{banner}
<h3>Measurements</h3>
<table cellpadding="4" style="border-collapse:collapse">
<tr><td>Peak range of motion</td><td><strong>{m.peak_angle_deg:.0f}&deg;</strong></td></tr>
<tr><td>Mean range of motion</td><td>{m.mean_angle_deg:.0f}&deg;</td></tr>
<tr><td>Repetitions</td><td>{m.rep_count}</td></tr>
<tr><td>Recovery score</td><td><strong>{score}</strong></td></tr>
<tr><td>Recording quality</td><td>{m.quality_score * 100:.0f}%</td></tr>
</table>
{flag_html}
<h3>Recommendation shown to the patient</h3>
<p><strong>{esc(r.summary)}</strong></p>
<p style="white-space:pre-line">{esc(r.body)}</p>
{cites_html}
{f"<h3>Patient history at analysis</h3><p>{esc(history)}</p>" if history else ""}
<p style="font-size:12px;color:#777;margin-top:24px">Generated automatically by ArcTrac from a home
exercise recording. Measurements come from pose estimation on a single camera; the recommendation
text was drafted by a language model and checked against the measurements and cited sources.
It is not a clinical assessment.</p>
</body></html>"""

    return Report(to=patient.pt_email or "", subject=subject, text=text, html=html)


def send(report: Report) -> None:
    """Deliver via SMTP. Raises MailNotConfigured when no host is set, and
    smtplib / OSError exceptions when delivery fails."""
    if not settings.smtp_host:
        raise MailNotConfigured("ARCTRAC_SMTP_HOST is not set")
    if settings.smtp_ssl and settings.smtp_starttls:
        raise MailNotConfigured("use either SMTP_SSL or SMTP_STARTTLS, not both")
    msg = EmailMessage()
    msg["Subject"] = report.subject
    msg["From"] = settings.smtp_from
    msg["To"] = report.to
    msg.set_content(report.text)
    msg.add_alternative(report.html, subtype="html")

    smtp = smtplib.SMTP_SSL if settings.smtp_ssl else smtplib.SMTP
    kwargs = {"context": ssl.create_default_context()} if settings.smtp_ssl else {}
    with smtp(settings.smtp_host, settings.smtp_port, timeout=settings.smtp_timeout_s, **kwargs) as s:
        if settings.smtp_starttls:
            s.starttls(context=ssl.create_default_context())
        if settings.smtp_user:
            s.login(settings.smtp_user, settings.smtp_password)
        s.send_message(msg)
    log.info("sent PT report to %s via %s:%s", report.to, settings.smtp_host, settings.smtp_port)


def send_report(patient: Patient, sess: Session) -> Report:
    report = build_report(patient, sess)
    send(report)
    return report
