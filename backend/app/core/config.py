"""Central configuration. Every value can be overridden by an environment variable
(see .env.example at the repo root). The backend is stateless: all durable state
lives in Postgres and the video volume, so any number of API replicas can run."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ARCTRAC_", extra="ignore")

    app_name: str = "ArcTrac API"
    api_prefix: str = "/api/v1"

    # Postgres (pgvector image). SQLAlchemy URL using psycopg v3.
    database_url: str = "postgresql+psycopg://arctrac:arctrac@localhost:5432/arctrac"

    # Downstream ML services (each is its own container, see docker-compose.yml).
    cv_service_url: str = "http://localhost:8001"
    agent_service_url: str = "http://localhost:8002"
    service_timeout_s: float = 120.0

    # Where uploaded exercise videos are stored. Local volume for M2; swap for a
    # GCS bucket path + signed URLs in M4/M5.
    video_dir: str = "./data/videos"

    # Auth is stubbed at Milestone 2: every request acts as this patient.
    demo_patient_id: int = 1

    # Quality gate: CV service returns quality_score in [0, 1].
    quality_threshold: float = 0.6

    # Sessions recorded within this many days of the current one count as
    # "recent": only they inform progression (trend wording, the decline red
    # flag). Older sessions are still sent to the agent as historical context.
    recency_window_days: int = 14

    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:3000"]


settings = Settings()
