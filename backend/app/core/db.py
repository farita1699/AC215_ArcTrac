"""SQLAlchemy engine/session wiring.

Tables are created with `Base.metadata.create_all` on startup. There is no migration
tool: columns and indexes added since the first release are applied by the idempotent
`migrate_*` functions below, which are safe to run on every start."""

from collections.abc import Generator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    pass


engine = create_engine(settings.database_url, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def init_db() -> None:
    # Import models so they register on Base.metadata before create_all.
    from app import models  # noqa: F401

    with engine.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    Base.metadata.create_all(engine)
    migrate_literature_chunks()
    migrate_session_recorded_at()
    migrate_session_live_summary()
    migrate_accounts()


def migrate_literature_chunks() -> None:
    """create_all adds new tables but never alters existing ones. Databases created
    before the literature sync lack the (source_id, chunk_index) unique index that
    makes duplicate chunks impossible: drop any duplicates (keeping the oldest row)
    and add it. Idempotent; a no-op on new databases, where create_all already
    built the constraint under the same name."""
    with engine.begin() as conn:
        exists = conn.execute(
            text("SELECT 1 FROM pg_indexes WHERE indexname = 'uq_literature_chunks_source_chunk'")
        ).first()
        if exists:
            return
        conn.execute(
            text(
                """DELETE FROM literature_chunks a USING literature_chunks b
                   WHERE a.source_id = b.source_id AND a.chunk_index = b.chunk_index
                     AND a.id > b.id"""
            )
        )
        conn.execute(
            text(
                "CREATE UNIQUE INDEX uq_literature_chunks_source_chunk "
                "ON literature_chunks (source_id, chunk_index)"
            )
        )


def migrate_session_recorded_at() -> None:
    """Databases created before the video-timestamp feature lack the recording
    time columns on sessions (create_all never alters existing tables).
    Idempotent; existing rows keep NULL, which every reader treats as
    "fall back to created_at"."""
    with engine.begin() as conn:
        conn.execute(
            text("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ")
        )
        conn.execute(
            text("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS recorded_at_source VARCHAR(10)")
        )


def migrate_session_live_summary() -> None:
    """Databases created before live coaching lack the column for what it counted
    (create_all never alters existing tables). Idempotent; existing rows keep
    NULL, which means "not recorded with live coaching"."""
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS live_summary JSON"))


def migrate_accounts() -> None:
    """Databases created before accounts existed: add the account, profile and
    plan-source columns (create_all never alters existing tables; it has already
    created the new `users` table these columns point at). Also moves the id
    sequence past the demo patient, which the seed inserts with an explicit id 1:
    without that, the first registered patient would collide with it. Idempotent."""
    with engine.begin() as conn:
        for ddl in (
            "ALTER TABLE patients ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id)",
            "ALTER TABLE patients ADD COLUMN IF NOT EXISTS therapist_id INTEGER REFERENCES users(id)",
            "ALTER TABLE patients ADD COLUMN IF NOT EXISTS surgery_date DATE",
            "ALTER TABLE patients ADD COLUMN IF NOT EXISTS affected_side VARCHAR(10)",
            "ALTER TABLE patients ADD COLUMN IF NOT EXISTS weekly_goal INTEGER",
            "ALTER TABLE exercise_plans ADD COLUMN IF NOT EXISTS source VARCHAR(20)",
            "CREATE INDEX IF NOT EXISTS ix_patients_therapist_id ON patients (therapist_id)",
        ):
            conn.execute(text(ddl))
        # One account per patient. A new database already has this from create_all
        # (under the constraint's own name), so only add it where it is missing.
        unique = conn.execute(
            text(
                "SELECT 1 FROM pg_indexes WHERE tablename = 'patients' "
                "AND indexdef LIKE '%UNIQUE%(user_id)%'"
            )
        ).first()
        if not unique:
            conn.execute(text("CREATE UNIQUE INDEX uq_patients_user_id ON patients (user_id)"))
    sync_patient_sequence()


def sync_patient_sequence() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "SELECT setval(pg_get_serial_sequence('patients', 'id'), "
                "GREATEST((SELECT COALESCE(MAX(id), 0) FROM patients), 1))"
            )
        )


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency: one DB session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
