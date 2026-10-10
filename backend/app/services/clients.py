"""HTTP clients for the two ML services. Keeping them behind tiny functions
means the orchestrator can be unit-tested by monkeypatching these."""

from pathlib import Path

import httpx

from app.core.config import settings
from app.schemas import AgentRecommendRequest, AgentRecommendResponse, CVAnalyzeResponse


def analyze_video(video_path: Path, exercise: str) -> CVAnalyzeResponse:
    with video_path.open("rb") as f:
        resp = httpx.post(
            f"{settings.cv_service_url}/analyze",
            files={"video": (video_path.name, f, "video/mp4")},
            data={"exercise": exercise},
            timeout=settings.service_timeout_s,
        )
    resp.raise_for_status()
    return CVAnalyzeResponse.model_validate(resp.json())


def recommend(payload: AgentRecommendRequest) -> AgentRecommendResponse:
    resp = httpx.post(
        f"{settings.agent_service_url}/recommend",
        json=payload.model_dump(mode="json"),
        timeout=settings.service_timeout_s,
    )
    resp.raise_for_status()
    return AgentRecommendResponse.model_validate(resp.json())
