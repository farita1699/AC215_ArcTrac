"""Agentic LLM service.

Contract (mirrors backend/app/schemas.py::AgentRecommendRequest/Response):

    POST /recommend {patient, plan, current, history, health_updates} -> {
        summary, body, citations[], escalate, escalation_reason, model_version
    }

Planned agent loop (Milestone 2 target, replace `draft()`):
    1. build query from exercise + phase + metrics + latest health update
    2. retrieve k chunks from pgvector (rag.retrieve)
    3. LLM drafts recommendation, must cite chunk ids for every claim
    4. verifier pass: every number in the draft must appear in `current`/`history`
       (proposal success criterion) and clinical thresholds are checked -> escalate
    5. return structured response

Milestone 2 ships a deterministic template so the UI works end-to-end and the
escalation path can be demoed. Note the backend ALSO applies hard red-flag
rules, so a bad LLM answer can never suppress an escalation."""

import logging
from typing import Any

from fastapi import FastAPI
from pydantic import BaseModel

from app import rag

MODEL_VERSION = "template-0.1"
PAIN_ESCALATION_THRESHOLD = 7  # NRS >= 7 after exercise -> withhold recommendations

log = logging.getLogger(__name__)
app = FastAPI(title="ArcTrac Agent", version="0.1.0")


class RecommendRequest(BaseModel):
    patient: dict[str, Any]
    plan: dict[str, Any] | None
    current: dict[str, Any]
    history: list[dict[str, Any]]
    health_updates: list[dict[str, Any]]


class RecommendResponse(BaseModel):
    summary: str
    body: str
    citations: list[dict[str, Any]]
    escalate: bool
    escalation_reason: str | None = None
    model_version: str


def safe_retrieve(query: str, phase: str | None) -> list[dict]:
    try:
        return rag.retrieve(query, k=3, protocol_phase=phase)
    except Exception as exc:  # DB empty / unreachable should not break the demo
        log.warning("retrieval unavailable: %s", exc)
        return []


def draft(req: RecommendRequest) -> RecommendResponse:
    cur = req.current
    plan = req.plan or {}
    peak = cur["peak_angle_deg"]
    target = plan.get("target_rom_deg")
    score = cur.get("recovery_score")
    latest_pain = req.health_updates[0]["pain_score"] if req.health_updates else None

    # --- escalation check (clinical thresholds) ---
    reasons = []
    if latest_pain is not None and latest_pain >= PAIN_ESCALATION_THRESHOLD:
        reasons.append(f"reported pain {latest_pain}/10 is at or above {PAIN_ESCALATION_THRESHOLD}/10")
    for flag in cur.get("raw", {}).get("red_flags", []):
        reasons.append(flag)

    query = f"{plan.get('exercise', '')} {plan.get('phase', '')} range of motion progression pain"
    chunks = safe_retrieve(query, plan.get("phase"))
    citations = [
        {"id": c["id"], "source_id": c["source_id"], "title": c["title"], "section": c["section"]}
        for c in chunks
    ]

    if reasons:
        return RecommendResponse(
            summary="Please contact your physical therapist before continuing.",
            body=(
                "This session was flagged for clinician review: " + "; ".join(reasons) + ". "
                "No further exercise recommendation is given until your PT has reviewed it."
            ),
            citations=citations,
            escalate=True,
            escalation_reason="; ".join(reasons),
            model_version=MODEL_VERSION,
        )

    trend = ""
    if req.history:
        prev = req.history[-1]["peak_angle_deg"]
        delta = peak - prev
        trend = f" That is {abs(delta):.0f}° {'more' if delta >= 0 else 'less'} than your last session ({prev:.0f}°)."
    target_txt = f" against a target of {target}°" if target else ""
    body = (
        f"Your peak {plan.get('exercise', 'shoulder')} range of motion this session was {peak:.0f}°"
        f"{target_txt}.{trend} You completed {cur['rep_count']} repetitions"
        + (f" with a recovery score of {score:.0f}/100." if score is not None else ".")
        + " Continue the prescribed exercise at the current phase; stop if pain exceeds 4/10."
    )
    return RecommendResponse(
        summary=f"Peak ROM {peak:.0f}°, score {score:.0f}/100 — on track." if score is not None
        else f"Peak ROM {peak:.0f}° — on track.",
        body=body,
        citations=citations,
        escalate=False,
        model_version=MODEL_VERSION,
    )


@app.get("/health")
def health():
    return {"status": "ok", "service": "agent", "model_version": MODEL_VERSION}


@app.post("/recommend", response_model=RecommendResponse)
def recommend(req: RecommendRequest):
    return draft(req)
