"""RAG layer: chunking, embedding, retrieval against the shared pgvector table
`literature_chunks` (defined in backend/app/models/literature.py).

Embeddings come from Vertex AI (gemini-embedding-001, truncated to 384-d to fit
the existing `vector(384)` column) when GCP is configured, otherwise from a
hashed bag-of-words fallback. Retrieval uses cosine distance via pgvector."""

import hashlib
import logging
import os
import re
from dataclasses import dataclass

import numpy as np
from sqlalchemy import create_engine, text

from app import llm

EMBEDDING_DIM = 384
log = logging.getLogger(__name__)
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


def embedder() -> str:
    """'vertex' (gemini-embedding-001) when GCP is configured, else 'hash'.
    Documents and queries MUST use the same embedder; the literature sync
    rebuilds every source when embedder_id() changes."""
    return os.getenv("ARCTRAC_EMBEDDER") or ("vertex" if llm.enabled() else "hash")


def embedder_id() -> str:
    """Exact identity of the document embedder, stored with every synced source,
    e.g. 'vertex:gemini-embedding-001:384' or 'hash:384'. Any change (provider,
    model, dimension) makes the sync rebuild."""
    if embedder() == "vertex":
        return f"vertex:{llm.EMBEDDING_MODEL}:{EMBEDDING_DIM}"
    return f"hash:{EMBEDDING_DIM}"


def stored_embedders() -> set[str]:
    """Embedders the stored chunks were built with (from the sync state table)."""
    with engine().connect() as conn:
        exists = conn.execute(text("SELECT to_regclass('public.literature_sources')")).scalar()
        if not exists:
            return set()
        return set(conn.execute(text("SELECT DISTINCT embedder FROM literature_sources")).scalars())


def embedder_mismatch() -> str | None:
    """Message if queries would be embedded with a different model than the stored
    chunks (retrieval would then return unrelated chunks without any error)."""
    try:
        stored = stored_embedders()
    except Exception as exc:  # DB unavailable: retrieval reports its own error
        log.debug("embedder check skipped: %s", exc)
        return None
    current = embedder_id()
    if stored and stored != {current}:
        return (
            f"query embedder {current} differs from stored chunks {sorted(stored)}; "
            "retrieval is unreliable until the literature sync rebuilds them"
        )
    return None


_embedder_checked = False


def check_embedder_consistency(force: bool = False) -> None:
    """Log the mismatch warning once per process (again after each sync)."""
    global _embedder_checked
    if _embedder_checked and not force:
        return
    _embedder_checked = True
    if msg := embedder_mismatch():
        log.warning(msg)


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


CANDIDATE_FACTOR = 4  # fetch k*4 nearest, then drop near-duplicates
MAX_PER_SOURCE = 2  # so one long paper cannot fill every slot


def diversify(rows: list[dict], k: int, max_per_source: int = MAX_PER_SOURCE) -> list[dict]:
    """Keep the k best rows, skipping a chunk that neighbours (chunk_index ±1) an
    already-kept chunk of the same source (neighbours share ~150 chars of overlap
    and usually the same passage), and keeping at most `max_per_source` chunks
    per source, so the agent sees several sources rather than one paper."""
    kept: list[dict] = []
    for r in rows:  # rows are ordered best-first
        same = [s for s in kept if s["source_id"] == r["source_id"]]
        if len(same) >= max_per_source or any(
            abs(r["chunk_index"] - s["chunk_index"]) <= 1 for s in same
        ):
            continue
        kept.append(r)
        if len(kept) == k:
            break
    return kept


# Movement cards (data/literature/movement_cards): one team-written card per CV
# movement check, source_id "card_<check>". They are fetched by exact lookup for
# the checks the CV pipeline flagged, never by similarity search, so a card about
# a problem the patient does not have can never reach the prompt.
CARD_TYPE = "movement_feedback"
COLUMNS = "id, source_id, title, section, chunk_index, protocol_phase, evidence_level, year, text"


def card_id(check: str) -> str:
    return f"card_{check}"


def search_filter(protocol_phase: str | None) -> tuple[str, dict]:
    """WHERE clause + params for similarity search. 'all' = documents that span
    every phase (full protocols, reviews). Without a phase, still never return
    'nonsurgical' material (it is not post-op advice). Movement cards are excluded."""
    conds = ["intervention_type IS DISTINCT FROM :card_type"]
    params: dict = {"card_type": CARD_TYPE}
    if protocol_phase:
        conds.append("protocol_phase IN (:phase, 'all')")
        params["phase"] = protocol_phase
    else:
        conds.append("protocol_phase IS DISTINCT FROM 'nonsurgical'")
    return "WHERE " + " AND ".join(conds), params


RERANK_POOL = 20  # vector candidates the reranker sees, at least


def reranker_id() -> str | None:
    """'vertex:<model>' when search results are reranked, else None. Needs GCP;
    ARCTRAC_RERANK=0 turns it off (e.g. to compare in app.evaluate)."""
    if os.getenv("ARCTRAC_RERANK", "1") == "0" or not llm.enabled():
        return None
    return f"vertex:{llm.RERANK_MODEL}"


def rerank_rows(query: str, rows: list[dict]) -> list[dict]:
    """Rows reordered by the Vertex AI Ranking API, best first, each with its
    `rerank_score`. Equal scores keep the vector order."""
    scores = llm.rank(query, [(str(r["id"]), f"{r['title']} - {r.get('section') or ''}", r["text"])
                              for r in rows])
    for r in rows:
        r["rerank_score"] = scores.get(str(r["id"]), 0.0)
    return sorted(rows, key=lambda r: r["rerank_score"], reverse=True)


def retrieve(query: str, k: int = 5, protocol_phase: str | None = None,
             rerank: bool | None = None) -> list[dict]:
    """Top-k chunks: nearest by embedding, then (when a reranker is configured,
    or rerank=True) reordered by the Ranking API, then diversified. A reranker
    error falls back to the vector order, so search never fails because of it."""
    check_embedder_consistency()
    use_reranker = reranker_id() is not None if rerank is None else rerank
    qv = embed([query], task="query")[0]
    where, params = search_filter(protocol_phase)
    sql = f"""
        SELECT {COLUMNS}, 1 - (embedding <=> CAST(:q AS vector)) AS score
        FROM literature_chunks
        {where}
        ORDER BY embedding <=> CAST(:q AS vector)
        LIMIT :k
    """
    pool = max(k * CANDIDATE_FACTOR, RERANK_POOL) if use_reranker else k * CANDIDATE_FACTOR
    params |= {"q": str(qv), "k": pool}
    with engine().connect() as conn:
        rows = [dict(r) for r in conn.execute(text(sql), params).mappings().all()]
    if use_reranker and rows:
        try:
            rows = rerank_rows(query, rows)
        except Exception as exc:  # API off, quota, network: keep the vector order
            log.warning("reranking unavailable, using vector order: %s", exc)
    return diversify(rows, k)


def order_cards(rows: list[dict], checks: list[str]) -> list[dict]:
    """Card chunks in the order of `checks` (most severe first), then chunk order."""
    rank = {card_id(c): i for i, c in enumerate(checks)}
    return sorted(rows, key=lambda r: (rank.get(r["source_id"], len(rank)), r["chunk_index"]))


def cards(checks: list[str]) -> list[dict]:
    """The movement card for each check, by exact source_id: no embedding call."""
    if not checks:
        return []
    sql = f"""
        SELECT {COLUMNS}, 1.0 AS score FROM literature_chunks
        WHERE source_id = ANY(:ids) AND intervention_type = :card_type
    """
    params = {"ids": [card_id(c) for c in checks], "card_type": CARD_TYPE}
    with engine().connect() as conn:
        rows = conn.execute(text(sql), params).mappings().all()
    return order_cards([dict(r) for r in rows], checks)
