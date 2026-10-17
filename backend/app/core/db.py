"""SQLAlchemy engine/session wiring.

Milestone 2 creates tables with `Base.metadata.create_all` on startup, which is
enough while the schema is churning. Add Alembic migrations before the schema is
shared with real data (Milestone 3)."""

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


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency: one DB session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
