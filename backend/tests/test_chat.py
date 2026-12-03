"""The patient's chat: what reaches the agent, what is stored, and failure."""

import httpx
import pytest
from sqlalchemy import select

from app.models import ChatMessage, Session, SessionMetrics, SessionStatus
from app.schemas import AgentChatResponse
from app.services import clients
from tests.conftest import patient_id_of

API = "/api/v1"
PLAN = {"phase": "phase_2", "target_rom_deg": 120, "target_reps": 10, "max_rom_deg": 140}


@pytest.fixture
def agent(monkeypatch):
    """A stand-in for the agent service that records what it was asked."""
    seen = []

    def chat(request):
        seen.append(request)
        return AgentChatResponse(
            answer=f"About: {request.message} [7]",
            citations=[{"id": 7, "source_id": "thigpen2016_asset", "title": "Consensus", "section": None}],
            escalate="numb" in request.message, model_version="test-agent")

    monkeypatch.setattr(clients, "chat", chat)
    return seen


def test_a_question_is_answered_and_both_messages_are_stored(patient, agent):
    client, _ = patient
    resp = client.post(f"{API}/chat/messages", json={"content": "  When can I lift my arm?  "})
    assert resp.status_code == 201
    body = resp.json()
    assert body["user"]["content"] == "When can I lift my arm?" and body["user"]["role"] == "user"
    assert body["assistant"]["citations"][0]["source_id"] == "thigpen2016_asset"
    assert body["assistant"]["meta"]["model_version"] == "test-agent"
    stored = client.get(f"{API}/chat/messages").json()
    assert [m["role"] for m in stored] == ["user", "assistant"]
    assert stored[1]["content"].startswith("About: When can I lift my arm?")


def test_the_agent_gets_the_plan_recent_sessions_and_earlier_turns(patient, agent, db):
    client, _ = patient
    pid = patient_id_of(client)
    client.put(f"{API}/patients/me/plan/flexion", json=PLAN)
    client.post(f"{API}/health-updates", json={"pain_score": 3, "notes": "stiff in the morning"})
    sess = Session(patient_id=pid, exercise="flexion", video_path="none",
                   status=SessionStatus.complete)
    sess.metrics = SessionMetrics(peak_angle_deg=101.26, mean_angle_deg=80, rep_count=9,
                                  quality_score=0.9, quality_passed=True, recovery_score=86.0)
    db.add(sess)
    db.commit()

    client.post(f"{API}/chat/messages", json={"content": "first question"})
    client.post(f"{API}/chat/messages", json={"content": "second question"})
    request = agent[-1]
    assert request.message == "second question"
    assert [(h["role"], h["content"][:14]) for h in request.history] == [
        ("user", "first question"), ("assistant", "About: first q")]
    assert request.plan[0].target_rom_deg == 120
    assert request.latest_sessions == [{"exercise": "flexion", "peak_angle_deg": 101.3,
                                        "rep_count": 9, "recovery_score": 86.0, "days_ago": 0}]
    assert request.health_updates[0].notes == "stiff in the morning"


def test_an_escalating_answer_is_marked(patient, agent):
    client, _ = patient
    body = client.post(f"{API}/chat/messages", json={"content": "my hand is numb"}).json()
    assert body["assistant"]["escalate"] is True


def test_nothing_is_stored_when_the_agent_cannot_be_reached(patient, monkeypatch, db):
    client, _ = patient

    def down(_request):
        raise httpx.ConnectError("agent is down")

    monkeypatch.setattr(clients, "chat", down)
    resp = client.post(f"{API}/chat/messages", json={"content": "anyone there?"})
    assert resp.status_code == 502 and "try again" in resp.json()["detail"]
    assert client.get(f"{API}/chat/messages").json() == []
    assert db.scalars(select(ChatMessage).where(
        ChatMessage.patient_id == patient_id_of(client))).all() == []


@pytest.mark.parametrize("content", ["", "   ", "x" * 2001])
def test_empty_or_oversized_questions_are_rejected(patient, agent, content):
    client, _ = patient
    assert client.post(f"{API}/chat/messages", json={"content": content}).status_code == 422
    assert agent == []


def test_conversations_are_private_and_can_be_cleared(new_client, register, agent):
    alice, bob = new_client(), new_client()
    register(alice)
    register(bob)
    alice.post(f"{API}/chat/messages", json={"content": "alice asks"})
    assert bob.get(f"{API}/chat/messages").json() == []
    assert bob.delete(f"{API}/chat/messages").status_code == 204  # clears only bob's
    assert len(alice.get(f"{API}/chat/messages").json()) == 2
    assert alice.delete(f"{API}/chat/messages").status_code == 204
    assert alice.get(f"{API}/chat/messages").json() == []
