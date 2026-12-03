"""The patient's conversation with the assistant.

The backend stores the messages and gives the agent service what an answer may
draw on: the patient's plan, recent sessions and check-ins, and the earlier turns.
The agent (services/agent, POST /chat) searches the rehabilitation literature and
writes the answer with its sources."""

import logging
from datetime import UTC, datetime

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session as DBSession

from app.api.deps import current_patient, utc
from app.core.db import get_db
from app.models import ChatMessage, HealthUpdate, Patient, Session, SessionMetrics, SessionStatus
from app.schemas import (
    AgentChatRequest,
    ChatMessageIn,
    ChatMessageOut,
    ChatReplyOut,
    ExercisePlanOut,
    HealthUpdateOut,
    PatientOut,
)
from app.services import clients
from app.services import patients as svc

log = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["chat"])

HISTORY_TURNS = 10  # earlier messages sent to the agent
RECENT_SESSIONS = 5
MAX_STORED = 200  # messages returned to the app


def recent_sessions(db: DBSession, patient_id: int, now: datetime) -> list[dict]:
    when = func.coalesce(Session.recorded_at, Session.created_at)
    rows = db.execute(
        select(Session, SessionMetrics)
        .join(SessionMetrics, SessionMetrics.session_id == Session.id)
        .where(Session.patient_id == patient_id, Session.status == SessionStatus.complete)
        .order_by(when.desc()).limit(RECENT_SESSIONS)
    ).all()
    return [
        {
            "exercise": s.exercise,
            "peak_angle_deg": round(m.peak_angle_deg, 1),
            "rep_count": m.rep_count,
            "recovery_score": m.recovery_score,
            "days_ago": max((now - utc(s.recorded_at or s.created_at)).days, 0),
        }
        for s, m in rows
    ]


@router.get("/messages", response_model=list[ChatMessageOut])
def list_messages(patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)):
    rows = db.scalars(
        select(ChatMessage).where(ChatMessage.patient_id == patient.id)
        .order_by(ChatMessage.id.desc()).limit(MAX_STORED)
    ).all()
    return rows[::-1]


@router.post("/messages", response_model=ChatReplyOut, status_code=201)
def send_message(body: ChatMessageIn, patient: Patient = Depends(current_patient),
                 db: DBSession = Depends(get_db)):
    text = body.content.strip()
    if not text:
        raise HTTPException(422, "content: write a question first")
    earlier = db.scalars(
        select(ChatMessage).where(ChatMessage.patient_id == patient.id)
        .order_by(ChatMessage.id.desc()).limit(HISTORY_TURNS)
    ).all()[::-1]
    updates = db.scalars(
        select(HealthUpdate).where(HealthUpdate.patient_id == patient.id)
        .order_by(HealthUpdate.recorded_at.desc(), HealthUpdate.id.desc()).limit(3)
    ).all()
    request = AgentChatRequest(
        patient=PatientOut.model_validate(patient),
        plan=[ExercisePlanOut.model_validate(p) for p in svc.plans(db, patient.id)],
        latest_sessions=recent_sessions(db, patient.id, datetime.now(UTC)),
        health_updates=[HealthUpdateOut.model_validate(u) for u in updates],
        history=[{"role": m.role, "content": m.content} for m in earlier],
        message=text,
    )
    try:
        answer = clients.chat(request)
    except (httpx.HTTPError, ValueError) as exc:
        # Nothing is stored, so the patient can send the same question again.
        log.warning("chat: agent unavailable: %s", type(exc).__name__)
        raise HTTPException(502, "The assistant is not available right now. "
                                 "Please try again in a moment.") from exc

    user_row = ChatMessage(patient_id=patient.id, role="user", content=text)
    reply_row = ChatMessage(
        patient_id=patient.id, role="assistant", content=answer.answer,
        citations=answer.citations, escalate=answer.escalate,
        meta={"model_version": answer.model_version, "service_issues": answer.service_issues},
    )
    db.add(user_row)
    db.flush()  # the question gets the lower id, so the order is stable
    db.add(reply_row)
    db.commit()
    db.refresh(user_row)
    db.refresh(reply_row)
    return ChatReplyOut(user=ChatMessageOut.model_validate(user_row),
                        assistant=ChatMessageOut.model_validate(reply_row))


@router.delete("/messages", status_code=204)
def clear_messages(patient: Patient = Depends(current_patient), db: DBSession = Depends(get_db)):
    db.execute(delete(ChatMessage).where(ChatMessage.patient_id == patient.id))
    db.commit()
    return Response(status_code=204)
