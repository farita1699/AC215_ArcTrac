"""Retry policy for transient Vertex errors (no GCP or network needed)."""

import threading
import time

import pytest
import requests

from app import llm


class FakeResponse:
    def __init__(self, status: int, body: dict | None = None):
        self.status_code, self._body = status, body or {}

    def json(self):
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"{self.status_code} error", response=self)


@pytest.fixture
def ranking(monkeypatch):
    """Fake credentials, scripted HTTP responses and a recorded sleep."""
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "test-project")
    monkeypatch.setattr(llm, "_credentials",
                        lambda: type("C", (), {"valid": True, "token": "t"})())
    calls, sleeps, script = [], [], []
    monkeypatch.setattr(llm.time, "sleep", sleeps.append)

    def post(url, **kwargs):
        calls.append(url)
        return script.pop(0)

    monkeypatch.setattr(requests, "post", post)
    return calls, sleeps, script


OK = FakeResponse(200, {"records": [{"id": "b", "score": 0.9}, {"id": "a", "score": 0.1}]})


def test_rank_retries_rate_limits_then_succeeds(ranking):
    calls, sleeps, script = ranking
    script += [FakeResponse(429), FakeResponse(503), OK]
    assert llm.rank("q", [("a", "", "x"), ("b", "", "y")]) == {"b": 0.9, "a": 0.1}
    assert len(calls) == 3
    assert len(sleeps) == 2 and 1.0 <= sleeps[0] < 2.0 and 2.0 <= sleeps[1] < 3.0  # backoff + jitter


def test_rank_gives_up_after_the_last_attempt(ranking):
    calls, sleeps, script = ranking
    script += [FakeResponse(429)] * llm.RETRY_ATTEMPTS
    with pytest.raises(requests.HTTPError):
        llm.rank("q", [("a", "", "x")])
    assert len(calls) == llm.RETRY_ATTEMPTS and len(sleeps) == llm.RETRY_ATTEMPTS - 1
    assert all(s <= llm.RETRY_MAX_S + 1 for s in sleeps)


@pytest.mark.parametrize("status", [400, 403, 404])
def test_rank_does_not_retry_permanent_errors(ranking, status):
    calls, sleeps, script = ranking
    script.append(FakeResponse(status))
    with pytest.raises(requests.HTTPError):
        llm.rank("q", [("a", "", "x")])
    assert len(calls) == 1 and sleeps == []


def test_concurrent_first_calls_share_one_client(monkeypatch):
    """Two requests on a cold instance must not each build a client: the one that
    is not cached would be garbage-collected and close its connection mid-call."""
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "test-project")
    built = []

    class SlowClient:
        def __init__(self, **kwargs):
            time.sleep(0.1)  # like loading credentials: both threads are inside at once
            built.append(self)

    monkeypatch.setattr(llm.genai, "Client", SlowClient)
    llm._new_client.cache_clear()
    try:
        got = []
        threads = [threading.Thread(target=lambda: got.append(llm._client("global")))
                   for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert len(built) == 1 and all(c is built[0] for c in got)
        assert llm._client("us-central1") is not built[0]  # one per location
    finally:
        llm._new_client.cache_clear()


def test_gemini_client_uses_the_same_retry_policy():
    opts = llm.retry_options()
    assert opts.attempts == llm.RETRY_ATTEMPTS
    assert opts.initial_delay == llm.RETRY_INITIAL_S and opts.max_delay == llm.RETRY_MAX_S
    assert set(opts.http_status_codes) == set(llm.RETRY_STATUS)
    assert 429 in llm.RETRY_STATUS and 403 not in llm.RETRY_STATUS
