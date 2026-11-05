"""Pydantic request/response schemas. These are the API contract the frontend
types (frontend/src/api/types.ts) mirror — keep them in sync."""

from datetime import datetime
from email.headerregistry import Address
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator

Exercise = Literal["flexion", "abduction", "scaption", "external_rotation"]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --- Patient -----------------------------------------------------------------


class PatientOut(ORMModel):
    id: int
    display_name: str
    medical_history: str | None
    pt_email: str | None


class PTContactIn(BaseModel):
    pt_email: str | None = Field(max_length=254)

    @field_validator("pt_email")
    @classmethod
    def validate_email(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        value = value.strip()
        try:
            address = Address(addr_spec=value)
        except (ValueError, IndexError) as exc:
            raise ValueError("Enter a valid email address") from exc
        if (not address.username or not address.domain or "." not in address.domain
                or not value.isascii() or any(c.isspace() for c in value)):
            raise ValueError("Enter a valid email address")
        return address.addr_spec


class HealthUpdateIn(BaseModel):
    pain_score: int = Field(ge=0, le=10)
    notes: str | None = None


class HealthUpdateOut(ORMModel):
    id: int
    pain_score: int
    notes: str | None
    recorded_at: datetime


class ExercisePlanOut(ORMModel):
    id: int
    exercise: str
    phase: str
    target_rom_deg: int
    target_reps: int
    max_rom_deg: int | None


# --- Sessions ----------------------------------------------------------------


class SessionMetricsOut(ORMModel):
    peak_angle_deg: float
    mean_angle_deg: float
    rep_count: int
    quality_score: float
    quality_passed: bool
    recovery_score: float | None
    raw: dict[str, Any]


class RecommendationOut(ORMModel):
    summary: str
    body: str
    citations: list[dict[str, Any]]
    escalate: bool
    escalation_reason: str | None
    forwarded_to_pt_at: datetime | None
    created_at: datetime


class SessionOut(ORMModel):
    id: int
    exercise: str
    status: str
    error_message: str | None
    created_at: datetime
    # When the exercise was recorded: video metadata when plausible, else the
    # upload time. recorded_at_source says which ("metadata" | "upload").
    recorded_at: datetime | None = None
    recorded_at_source: str | None = None
    metrics: SessionMetricsOut | None = None
    recommendation: RecommendationOut | None = None

    @computed_field
    @property
    def service_issues(self) -> list[dict[str, str]]:
        """Cloud services that failed while this session's recommendation was
        made (stored in metrics.raw); the app shows them to the patient."""
        return list((self.metrics.raw if self.metrics else {}).get("service_issues") or [])


class SessionSummary(ORMModel):
    id: int
    exercise: str
    status: str
    created_at: datetime
    recorded_at: datetime | None = None
    recorded_at_source: str | None = None
    recovery_score: float | None = None


class ProgressPoint(BaseModel):
    session_id: int
    exercise: str
    recorded_at: datetime
    peak_angle_deg: float
    recovery_score: float | None
    # Recency relative to the session being processed; populated only on the
    # agent payload (None on the public /progress API). The LLM may repeat
    # days_ago verbatim, so it must be a plain number, never a date string.
    days_ago: int | None = None
    is_recent: bool | None = None


class ProgressOut(BaseModel):
    points: list[ProgressPoint]


# --- Contracts with downstream services ---------------------------------------
# Mirrored in services/cv-pipeline and services/agent.


class CVAnalyzeResponse(BaseModel):
    peak_angle_deg: float
    mean_angle_deg: float
    rep_count: int
    quality_score: float
    quality_issues: list[str] = []
    angle_series: list[float] = []
    model_version: str
    # How the exercise was performed (services/cv-pipeline/app/movement.py).
    # Defaults keep older CV services working.
    side: str | None = None
    camera_view: str | None = None
    movement_checks: list[dict[str, Any]] = []


class SessionTiming(BaseModel):
    """Provenance and recency of the session under review. Lives beside (not
    inside) the CV metrics: the agent strips `current.raw`, and timing is
    session provenance, not a CV output. All recency math happens backend-side
    so the LLM only sees day counts it is allowed to repeat."""

    recorded_at: datetime
    recorded_at_source: str  # "metadata" (from the video file) | "upload"
    recency_window_days: int
    days_since_previous: int | None  # vs the latest in-window history point


class AgentRecommendRequest(BaseModel):
    patient: PatientOut
    plan: ExercisePlanOut | None
    current: SessionMetricsOut
    history: list[ProgressPoint]
    health_updates: list[HealthUpdateOut]
    timing: SessionTiming | None = None


class AgentRecommendResponse(BaseModel):
    summary: str
    body: str
    citations: list[dict[str, Any]]
    escalate: bool
    escalation_reason: str | None = None
    model_version: str
    provenance: dict[str, Any] = Field(default_factory=dict)
    # Cloud services (Gemini, literature search, reranking) that failed while the
    # agent made this answer; it degraded instead. Empty in offline mode.
    service_issues: list[dict[str, str]] = Field(default_factory=list)
