from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

# Must match the embedding model used by services/agent. 384 = all-MiniLM-L6-v2.
EMBEDDING_DIM = 384


class LiteratureChunk(Base):
    """RAG knowledge base: chunked guideline/paper sections with metadata tags
    from the proposal (protocol phase, intervention type, evidence level, year)."""

    __tablename__ = "literature_chunks"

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
