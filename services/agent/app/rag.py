"""RAG layer: chunking, embedding, retrieval against the shared pgvector table
`literature_chunks` (defined in backend/app/models/literature.py).

Milestone 2 target: replace `embed()` with a real model and run `ingest.py`
over data/literature/*.md. Retrieval already uses cosine distance via pgvector."""

import hashlib
import os
import re
from dataclasses import dataclass

import numpy as np
from sqlalchemy import create_engine, text

EMBEDDING_DIM = 384
DATABASE_URL = os.getenv(
    "ARCTRAC_DATABASE_URL", "postgresql+psycopg://arctrac:arctrac@localhost:5432/arctrac"
)
_engine = None


def engine():
    global _engine
    if _engine is None:
        _engine = create_engine(DATABASE_URL, pool_pre_ping=True)
    return _engine


@dataclass
class Chunk:
    source_id: str
    title: str
    section: str | None
    text: str
    chunk_index: int
    protocol_phase: str | None = None
    intervention_type: str | None = None
    evidence_level: str | None = None
    year: int | None = None


def chunk_markdown(source_id: str, title: str, md: str, max_chars: int = 1200) -> list[Chunk]:
    """Split a markdown document by headings, then by paragraph windows."""
    chunks: list[Chunk] = []
    sections = re.split(r"\n(?=#{1,3} )", md)
    idx = 0
    for sec in sections:
        lines = sec.strip().splitlines()
        if not lines:
            continue
        heading = lines[0].lstrip("# ").strip() if lines[0].startswith("#") else None
        body = "\n".join(lines[1:] if heading else lines)
        buf = ""
        for para in body.split("\n\n"):
            if len(buf) + len(para) > max_chars and buf:
                chunks.append(Chunk(source_id, title, heading, buf.strip(), idx))
                idx += 1
                buf = ""
            buf += para + "\n\n"
        if buf.strip():
            chunks.append(Chunk(source_id, title, heading, buf.strip(), idx))
            idx += 1
    return chunks


def embed(texts: list[str]) -> list[list[float]]:
    """STUB embedding: hashed bag-of-words projected to EMBEDDING_DIM, L2-normalised.
    Good enough to prove the retrieval plumbing; replace with
    SentenceTransformer('all-MiniLM-L6-v2').encode(texts, normalize_embeddings=True)."""
    out = []
    for t in texts:
        v = np.zeros(EMBEDDING_DIM, dtype=np.float32)
        for tok in re.findall(r"[a-z]{3,}", t.lower()):
            h = int(hashlib.md5(tok.encode()).hexdigest(), 16)
            v[h % EMBEDDING_DIM] += 1.0 if (h >> 8) % 2 else -1.0
        n = np.linalg.norm(v)
        out.append((v / n if n else v).tolist())
    return out


def retrieve(query: str, k: int = 5, protocol_phase: str | None = None) -> list[dict]:
    qv = embed([query])[0]
    sql = """
        SELECT id, source_id, title, section, protocol_phase, evidence_level, year, text,
               1 - (embedding <=> CAST(:q AS vector)) AS score
        FROM literature_chunks
        {where}
        ORDER BY embedding <=> CAST(:q AS vector)
        LIMIT :k
    """
    where = "WHERE protocol_phase = :phase" if protocol_phase else ""
    params = {"q": str(qv), "k": k}
    if protocol_phase:
        params["phase"] = protocol_phase
    with engine().connect() as conn:
        rows = conn.execute(text(sql.format(where=where)), params).mappings().all()
    return [dict(r) for r in rows]
