"""HTTP clients for the two ML services. Keeping them behind tiny functions
means the orchestrator can be unit-tested by monkeypatching these.

On Cloud Run (settings.service_auth) the CV and agent services accept only
authenticated calls, so each request carries an ID token whose audience is the
called service, minted by the metadata server for this service's own account
(docs/DEPLOYMENT.md). Tokens last an hour; each is reused for 50 minutes."""

import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from app.core.config import settings
from app.schemas import (
    AgentChatRequest,
    AgentChatResponse,
    AgentRecommendRequest,
    AgentRecommendResponse,
    CVAnalyzeResponse,
)

METADATA_IDENTITY_URL = ("http://metadata.google.internal/computeMetadata/v1/instance/"
                         "service-accounts/default/identity")
TOKEN_REUSE_S = 50 * 60
_tokens: dict[str, tuple[str, float]] = {}  # audience -> (token, fetched at)


def audience(url: str) -> str:
    """The called service's root URL (scheme and host), which Cloud Run checks."""
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"


def auth_headers(url: str) -> dict[str, str]:
    """{"Authorization": "Bearer <ID token>"} for `url` when service auth is on,
    else {} (local docker compose)."""
    if not settings.service_auth:
        return {}
    aud = audience(url)
    token, fetched = _tokens.get(aud, ("", 0.0))
    if not token or time.monotonic() - fetched > TOKEN_REUSE_S:
        resp = httpx.get(METADATA_IDENTITY_URL, params={"audience": aud},
                         headers={"Metadata-Flavor": "Google"}, timeout=10)
        resp.raise_for_status()
        token = resp.text.strip()
        _tokens[aud] = (token, time.monotonic())
    return {"Authorization": f"Bearer {token}"}


def analyze_video(video_path: Path, exercise: str) -> CVAnalyzeResponse:
    url = f"{settings.cv_service_url}/analyze"
    with video_path.open("rb") as f:
        resp = httpx.post(
            url,
            files={"video": (video_path.name, f, "video/mp4")},
            data={"exercise": exercise},
            headers=auth_headers(url),
            timeout=settings.service_timeout_s,
        )
    resp.raise_for_status()
    return CVAnalyzeResponse.model_validate(resp.json())


def recommend(payload: AgentRecommendRequest) -> AgentRecommendResponse:
    url = f"{settings.agent_service_url}/recommend"
    resp = httpx.post(
        url,
        json=payload.model_dump(mode="json"),
        headers=auth_headers(url),
        timeout=settings.service_timeout_s,
    )
    resp.raise_for_status()
    return AgentRecommendResponse.model_validate(resp.json())


def chat(payload: AgentChatRequest) -> AgentChatResponse:
    url = f"{settings.agent_service_url}/chat"
    resp = httpx.post(
        url,
        json=payload.model_dump(mode="json"),
        headers=auth_headers(url),
        timeout=settings.service_timeout_s,
    )
    resp.raise_for_status()
    return AgentChatResponse.model_validate(resp.json())
