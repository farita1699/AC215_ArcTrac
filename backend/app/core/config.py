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
    # On Cloud Run the CV and agent services are private: every call carries an ID
    # token for the called service, fetched from the metadata server
    # (app/services/clients.py). Off locally, where docker compose has no such server.
    service_auth: bool = False

    # Where uploaded exercise videos are stored: a docker volume locally, a Cloud
    # Storage bucket folder mounted at the same path on Cloud Run.
    video_dir: str = "./data/videos"

    # Accounts (api/auth.py). Signing in sets an HttpOnly cookie valid this long.
    session_days: int = 14
    # False = no new accounts can be created through the API.
    registration_open: bool = True
    # Password for the seeded demo accounts (`demo`, a patient, and `demo-pt`, a
    # therapist). Empty = the seed creates no demo sign-in. See .env.example.
    demo_password: str = ""
    # True = the API runs the seed (app/seed.py) while starting, so the demo patient,
    # and the demo sign-ins when a password is set, come with the stack. docker
    # compose turns it on; on Cloud Run the seed is its own job (deploy/deploy.sh).
    seed_on_start: bool = False

    # Recovery technology news (services/news.py): recent articles from Europe PMC,
    # refreshed in the background when the stored ones are older than this.
    news_enabled: bool = True
    news_refresh_hours: int = 24
    news_timeout_s: float = 20.0

    # Quality gate: CV service returns quality_score in [0, 1].
    quality_threshold: float = 0.6

    # Sessions recorded within this many days of the current one count as
    # "recent": only they inform progression (trend wording, the decline red
    # flag). Older sessions are still sent to the agent as historical context.
    recency_window_days: int = 14

    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:3000"]

    # Outgoing mail for "Send report to my PT" (app/services/mailer.py). Empty
    # host = forwarding disabled (the API returns 503). docker compose sets the
    # host to the local `mailpit` catcher; see .env.example for real providers.
    smtp_host: str = ""
    smtp_port: int = 1025
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_starttls: bool = False
    smtp_ssl: bool = False
    smtp_from: str = "ArcTrac <no-reply@arctrac.local>"
    smtp_timeout_s: float = 15.0


settings = Settings()
