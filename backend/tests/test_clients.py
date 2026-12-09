"""Service-to-service auth for the CV and agent clients (no network: httpx is faked)."""

import httpx
import pytest

from app.core.config import settings
from app.services import clients


class FakeResponse:
    def __init__(self, text="", payload=None):
        self.text = text
        self._payload = payload or {}

    def raise_for_status(self):
        pass

    def json(self):
        return self._payload


@pytest.fixture(autouse=True)
def fresh_tokens(monkeypatch):
    monkeypatch.setattr(clients, "_tokens", {})


def test_audience_is_the_service_root():
    assert clients.audience("https://arctrac-cv-1.us-central1.run.app/analyze") == \
        "https://arctrac-cv-1.us-central1.run.app"


def test_no_auth_header_locally(monkeypatch):
    monkeypatch.setattr(settings, "service_auth", False)
    monkeypatch.setattr(httpx, "get", lambda *a, **k: pytest.fail("metadata server called"))
    assert clients.auth_headers("http://cv:8001/analyze") == {}


def test_id_token_from_metadata_server_is_reused(monkeypatch):
    monkeypatch.setattr(settings, "service_auth", True)
    calls = []

    def fake_get(url, params, headers, timeout):
        calls.append((url, params, headers))
        return FakeResponse(text=f"token-{len(calls)}\n")

    monkeypatch.setattr(httpx, "get", fake_get)
    cv = "https://arctrac-cv-1.us-central1.run.app/analyze"
    assert clients.auth_headers(cv) == {"Authorization": "Bearer token-1"}
    assert clients.auth_headers(cv) == {"Authorization": "Bearer token-1"}  # cached
    assert len(calls) == 1
    url, params, headers = calls[0]
    assert url == clients.METADATA_IDENTITY_URL
    assert params == {"audience": "https://arctrac-cv-1.us-central1.run.app"}
    assert headers == {"Metadata-Flavor": "Google"}
    # Another service gets its own token.
    agent = "https://arctrac-agent-1.us-central1.run.app/recommend"
    assert clients.auth_headers(agent) == {"Authorization": "Bearer token-2"}


def test_expired_token_is_fetched_again(monkeypatch):
    monkeypatch.setattr(settings, "service_auth", True)
    now = [1000.0]
    monkeypatch.setattr(clients.time, "monotonic", lambda: now[0])
    tokens = iter(["old", "new"])
    monkeypatch.setattr(httpx, "get", lambda *a, **k: FakeResponse(text=next(tokens)))
    url = "https://arctrac-agent-1.us-central1.run.app/recommend"
    assert clients.auth_headers(url)["Authorization"] == "Bearer old"
    now[0] += clients.TOKEN_REUSE_S + 1
    assert clients.auth_headers(url)["Authorization"] == "Bearer new"


def test_recommend_sends_the_token(monkeypatch):
    monkeypatch.setattr(settings, "service_auth", True)
    monkeypatch.setattr(settings, "agent_service_url", "https://arctrac-agent-1.us-central1.run.app")
    monkeypatch.setattr(httpx, "get", lambda *a, **k: FakeResponse(text="tok"))
    sent = {}

    def fake_post(url, json, headers, timeout):
        sent.update(url=url, headers=headers)
        return FakeResponse(payload={"__invalid__": True})

    monkeypatch.setattr(httpx, "post", fake_post)
    monkeypatch.setattr(clients.AgentRecommendResponse, "model_validate",
                        classmethod(lambda cls, data: data))
    payload = type("P", (), {"model_dump": lambda self, mode: {}})()
    clients.recommend(payload)
    assert sent["url"] == "https://arctrac-agent-1.us-central1.run.app/recommend"
    assert sent["headers"] == {"Authorization": "Bearer tok"}


def test_analyze_video_sends_the_plans_target_when_there_is_one(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "service_auth", False)
    monkeypatch.setattr(settings, "cv_service_url", "http://cv:8001")
    sent = []

    def fake_post(url, files, data, headers, timeout):
        sent.append((url, data))
        return FakeResponse(payload={})

    monkeypatch.setattr(httpx, "post", fake_post)
    monkeypatch.setattr(clients.CVAnalyzeResponse, "model_validate",
                        classmethod(lambda cls, data: data))
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"x")
    clients.analyze_video(clip, "abduction", 90)
    clients.analyze_video(clip, "abduction")
    assert sent == [
        ("http://cv:8001/analyze", {"exercise": "abduction", "target_rom_deg": 90}),
        ("http://cv:8001/analyze", {"exercise": "abduction"}),  # no plan: the service's default
    ]
