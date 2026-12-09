"""Pydantic request/response schemas. These are the API contract the frontend
types (frontend/src/api/types.ts) mirror — keep them in sync."""

from datetime import date, datetime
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


# --- Accounts ----------------------------------------------------------------

Role = Literal["patient", "therapist"]
Side = Literal["left", "right"]


class RegisterIn(BaseModel):
    username: str = Field(max_length=40)
    password: str = Field(max_length=128)
    display_name: str = Field(min_length=1, max_length=120)
    role: Role = "patient"
    # Patients only; all optional and editable later on the profile page.
    surgery_date: date | None = None
    affected_side: Side | None = None
    medical_history: str | None = Field(default=None, max_length=2000)
    therapist_code: str | None = Field(default=None, max_length=12)


class LoginIn(BaseModel):
    username: str = Field(max_length=40)
    password: str = Field(max_length=128)


class PasswordChangeIn(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(max_length=128)


class AccountOut(ORMModel):
    id: int
    username: str
    display_name: str
    role: str
    link_code: str | None = None  # therapists: the code patients link with


# --- Patient profile, plan, therapist link ------------------------------------


class PatientProfileOut(PatientOut):
    """PatientOut plus what only the app shows (PatientOut itself is the agent
    contract and stays as it is)."""

    surgery_date: date | None = None
    affected_side: str | None = None
    weekly_goal: int
    therapist_name: str | None = None


class PatientProfileIn(BaseModel):
    """Only the fields sent are changed."""

    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    medical_history: str | None = Field(default=None, max_length=2000)
    surgery_date: date | None = None
    affected_side: Side | None = None
    weekly_goal: int | None = Field(default=None, ge=1, le=7)


class TherapistLinkIn(BaseModel):
    code: str = Field(min_length=4, max_length=12)


PlanPhase = Literal["phase_1", "phase_2", "phase_3", "phase_4"]


class ExercisePlanIn(BaseModel):
    phase: PlanPhase
    target_rom_deg: int = Field(ge=5, le=180)
    target_reps: int = Field(ge=1, le=30)
    max_rom_deg: int | None = Field(default=None, ge=5, le=200)

    @field_validator("max_rom_deg")
    @classmethod
    def ceiling_not_below_target(cls, value: int | None, info) -> int | None:
        target = info.data.get("target_rom_deg")
        if value is not None and target is not None and value < target:
            raise ValueError("The limit cannot be below the target")
        return value


class PlanOut(ExercisePlanOut):
    source: str | None = None  # therapist | patient | None (seeded demo data)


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


MovementCheckCode = Literal["trunk_lean", "shoulder_hiking", "bent_elbow", "uneven_reps",
                            "fast_lowering"]


class LiveSummary(BaseModel):
    """What the app's live coaching counted in the browser while a recording was
    made (frontend/src/live/summary.ts). It travels with the upload and is stored
    as it is, to be shown next to the report as "live estimates". It is advisory:
    the score, the red flags and the recommendation come from the recording
    alone and never read it."""

    model_config = ConfigDict(extra="forbid")

    version: str = Field(min_length=1, max_length=20)
    # Why the set ended: the repetitions were done, a long pause, the Finish
    # button, or the "Stop, I feel pain" button.
    ended: Literal["target", "pause", "manual", "pain"]
    reps: int = Field(ge=0, le=200)
    target_reps: int = Field(ge=1, le=200)
    target_rom_deg: float = Field(ge=0, le=200)
    peaks_deg: list[float] = Field(max_length=200)  # the top of each repetition
    target_hits: int = Field(ge=0, le=200)  # repetitions that reached the target
    side: Literal["left", "right"] | None = None
    camera_view: Literal["front", "side", "oblique", "unknown"] = "unknown"
    # Coaching points: movement check -> the repetitions (from 1) it showed in.
    faults: dict[MovementCheckCode, list[int]] = Field(default_factory=dict)

    @field_validator("peaks_deg")
    @classmethod
    def _angles_in_range(cls, peaks: list[float]) -> list[float]:
        if any(not 0 <= p <= 200 for p in peaks):
            raise ValueError("a repetition peak must be between 0 and 200 degrees")
        return peaks

    @field_validator("faults")
    @classmethod
    def _repetition_numbers(cls, faults: dict[str, list[int]]) -> dict[str, list[int]]:
        for reps in faults.values():
            if len(reps) > 200 or any(not 1 <= n <= 200 for n in reps):
                raise ValueError("coaching points list repetition numbers from 1 to 200")
        return faults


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
    # What live coaching counted while it was recorded; None for any other recording.
    live_summary: LiveSummary | None = None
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
    escalated: bool = False  # the recommendation told the patient to contact their PT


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


# --- Guide, roadmap, adherence ------------------------------------------------


class AdherenceDay(BaseModel):
    date: date
    sessions: int


class AdherenceOut(BaseModel):
    weekly_goal: int  # practice days per week
    days_this_week: int
    streak_days: int  # consecutive practice days ending today or yesterday
    week_start: date
    days: list[AdherenceDay]  # every day of the last 12 weeks, oldest first


# --- Therapist portal ---------------------------------------------------------


class TherapistPatientSummary(BaseModel):
    id: int
    display_name: str
    surgery_date: date | None
    affected_side: str | None
    last_session_at: datetime | None
    latest_score: float | None
    sessions_7d: int
    open_flags: int  # recommendations in the last 14 days that said "contact your PT"
    latest_pain: int | None
    latest_pain_at: datetime | None


class TherapistPatientDetail(BaseModel):
    patient: PatientProfileOut
    plan: list[PlanOut]
    health_updates: list[HealthUpdateOut]
    sessions: list[SessionSummary]
    adherence: AdherenceOut


# --- Chat ---------------------------------------------------------------------


class ChatMessageIn(BaseModel):
    content: str = Field(min_length=1, max_length=2000)


class ChatMessageOut(ORMModel):
    id: int
    role: str
    content: str
    citations: list[dict[str, Any]]
    escalate: bool
    created_at: datetime
    meta: dict[str, Any] = Field(default_factory=dict)


class ChatReplyOut(BaseModel):
    user: ChatMessageOut
    assistant: ChatMessageOut


# --- News ---------------------------------------------------------------------


class NewsItemOut(ORMModel):
    id: int
    topic: str
    title: str
    journal: str | None
    authors: str | None
    published_on: date | None
    abstract: str | None
    url: str
    open_access: bool


class NewsOut(BaseModel):
    items: list[NewsItemOut]
    topics: list[dict[str, str]]  # {key, label}
    refreshed_at: datetime | None
    refreshing: bool  # a background refresh was started by this request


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


class AgentChatRequest(BaseModel):
    """POST /chat on the agent: one question, with what the answer may draw on."""

    patient: PatientOut
    plan: list[ExercisePlanOut]
    latest_sessions: list[dict[str, Any]]  # newest first: exercise, peak, reps, score, days_ago
    health_updates: list[HealthUpdateOut]
    history: list[dict[str, str]]  # earlier turns, oldest first: {role, content}
    message: str


class AgentChatResponse(BaseModel):
    answer: str
    citations: list[dict[str, Any]]
    escalate: bool = False
    model_version: str
    service_issues: list[dict[str, str]] = Field(default_factory=list)
