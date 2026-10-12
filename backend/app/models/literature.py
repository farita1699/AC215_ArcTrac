from datetime import datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import DateTime, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

# Must match the embedding dimension used by services/agent (rag.EMBEDDING_DIM).
EMBEDDING_DIM = 384


class LiteratureChunk(Base):
    """RAG knowledge base: chunked guideline/paper sections with metadata tags
    from the proposal (protocol phase, intervention type, evidence level, year).

    Written only by the agent's literature sync (services/agent/app/sync.py).
    (source_id, chunk_index) is unique, so a source can never be stored twice."""

    __tablename__ = "literature_chunks"
    __table_args__ = (
        UniqueConstraint("source_id", "chunk_index", name="uq_literature_chunks_source_chunk"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[str] = mapped_column(String(200), index=True)  # DOI / filename
    title: Mapped[str] = mapped_column(Text)
    section: Mapped[str | None] = mapped_column(String(200))
    protocol_phase: Mapped[str | None] = mapped_column(String(60), index=True)
    intervention_type: Mapped[str | None] = mapped_column(String(60))
    evidence_level: Mapped[str | None] = mapped_column(String(20))
    year: Mapped[int | None] = mapped_column(Integer)
    chunk_index: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    embedding: Mapped[Any] = mapped_column(Vector(EMBEDDING_DIM))


class LiteratureSource(Base):
    """Sync state per literature source: the fingerprints its stored chunks were
    built from. The sync compares these with the repo to decide whether a source
    is unchanged, needs new tags only, or must be re-chunked and re-embedded."""

    __tablename__ = "literature_sources"

    source_id: Mapped[str] = mapped_column(String(200), primary_key=True)
    path: Mapped[str] = mapped_column(String(500))  # relative to data/literature
    content_hash: Mapped[str] = mapped_column(String(64))  # text + title + chunk size
    metadata_hash: Mapped[str] = mapped_column(String(64))  # tags only
    chunker_version: Mapped[str] = mapped_column(String(40))
    embedder: Mapped[str] = mapped_column(String(100))  # e.g. vertex:gemini-embedding-001:384
    chunk_count: Mapped[int] = mapped_column(Integer)
    synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
