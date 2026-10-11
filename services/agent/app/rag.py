"""RAG layer: chunking, embedding, retrieval against the shared pgvector table
`literature_chunks` (defined in backend/app/models/literature.py).

Embeddings come from Vertex AI (gemini-embedding-001, truncated to 384-d to fit
the existing `vector(384)` column) when GCP is configured, otherwise from a
hashed bag-of-words fallback. Retrieval uses cosine distance via pgvector."""

import hashlib
import os
import re
from dataclasses import dataclass

import numpy as np
from sqlalchemy import create_engine, text

from app import llm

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


def embedder() -> str:
    """'vertex' (gemini-embedding-001) when GCP is configured, else 'hash'.
    Documents and queries MUST use the same embedder: re-run `make ingest`
    after switching, or retrieval silently returns unrelated chunks."""
    return os.getenv("ARCTRAC_EMBEDDER") or ("vertex" if llm.enabled() else "hash")


def embed(texts: list[str], task: str = "document") -> list[list[float]]:
    """`task` is 'document' when ingesting and 'query' when retrieving."""
    if embedder() == "vertex":
        task_type = "RETRIEVAL_QUERY" if task == "query" else "RETRIEVAL_DOCUMENT"
        return llm.embed(texts, task_type, EMBEDDING_DIM)
    return hash_embed(texts)


def hash_embed(texts: list[str]) -> list[list[float]]:
    """Offline fallback: hashed bag-of-words projected to EMBEDDING_DIM,
    L2-normalised. Only good enough to prove the retrieval plumbing."""
    out = []
    for t in texts:
        v = np.zeros(EMBEDDING_DIM, dtype=np.float32)
        for tok in re.findall(r"[a-z]{3,}", t.lower()):
            h = int(hashlib.md5(tok.encode()).hexdigest(), 16)
            v[h % EMBEDDING_DIM] += 1.0 if (h >> 8) % 2 else -1.0
        n = np.linalg.norm(v)
        out.append((v / n if n else v).tolist())
    return out


CANDIDATE_FACTOR = 3  # fetch k*3 nearest, then drop near-duplicates


def diversify(rows: list[dict], k: int) -> list[dict]:
    """Keep the k best rows, skipping a chunk that neighbours (chunk_index ±1) an
    already-kept chunk of the same source. Neighbours share ~150 chars of overlap
    and usually the same passage, so they would crowd out other sources."""
    kept: list[dict] = []
    for r in rows:  # rows are ordered best-first
        if any(
            r["source_id"] == s["source_id"] and abs(r["chunk_index"] - s["chunk_index"]) <= 1
            for s in kept
        ):
            continue
        kept.append(r)
        if len(kept) == k:
            break
    return kept


def retrieve(query: str, k: int = 5, protocol_phase: str | None = None) -> list[dict]:
    qv = embed([query], task="query")[0]
    sql = """
        SELECT id, source_id, title, section, chunk_index, protocol_phase, evidence_level,
               year, text, 1 - (embedding <=> CAST(:q AS vector)) AS score
        FROM literature_chunks
        {where}
        ORDER BY embedding <=> CAST(:q AS vector)
        LIMIT :k
    """
    # 'all' = documents that span every phase (full protocols, reviews). Without a
    # phase, still never return 'nonsurgical' material (it is not post-op advice).
    if protocol_phase:
        where = "WHERE protocol_phase IN (:phase, 'all')"
    else:
        where = "WHERE protocol_phase IS DISTINCT FROM 'nonsurgical'"
    params = {"q": str(qv), "k": k * CANDIDATE_FACTOR}
    if protocol_phase:
        params["phase"] = protocol_phase
    with engine().connect() as conn:
        rows = conn.execute(text(sql.format(where=where)), params).mappings().all()
    return diversify([dict(r) for r in rows], k)
