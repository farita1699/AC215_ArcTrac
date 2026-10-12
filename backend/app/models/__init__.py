"""ORM models. One module per aggregate; import everything here so
`Base.metadata` sees all tables."""

from app.models.literature import LiteratureChunk, LiteratureSource
from app.models.patient import ExercisePlan, HealthUpdate, Patient
from app.models.session import Recommendation, Session, SessionMetrics, SessionStatus

__all__ = [
    "ExercisePlan",
    "HealthUpdate",
    "LiteratureChunk",
    "LiteratureSource",
    "Patient",
    "Recommendation",
    "Session",
    "SessionMetrics",
    "SessionStatus",
]
