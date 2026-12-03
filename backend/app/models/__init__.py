"""ORM models. One module per aggregate; import everything here so
`Base.metadata` sees all tables."""

from app.models.account import AuthSession, User
from app.models.chat import ChatMessage
from app.models.literature import LiteratureChunk, LiteratureSource
from app.models.news import NewsItem
from app.models.patient import ExercisePlan, HealthUpdate, Patient
from app.models.session import Recommendation, Session, SessionMetrics, SessionStatus

__all__ = [
    "AuthSession",
    "ChatMessage",
    "ExercisePlan",
    "HealthUpdate",
    "LiteratureChunk",
    "LiteratureSource",
    "NewsItem",
    "Patient",
    "Recommendation",
    "Session",
    "SessionMetrics",
    "SessionStatus",
    "User",
]
