"""Retrieval post-processing and reranking (no database or GCP needed)."""

import pytest

from app import llm, rag
from app.rag import diversify


def row(source, idx):
    return {"source_id": source, "chunk_index": idx}


def test_diversify_drops_neighbouring_chunks_of_same_source():
    rows = [row("asset", 10), row("asset", 11), row("asset", 9), row("norberg", 2),
            row("asset", 14), row("norberg", 3), row("rct", 5)]
    kept = diversify(rows, k=4)
    assert [(r["source_id"], r["chunk_index"]) for r in kept] == [
        ("asset", 10), ("norberg", 2), ("asset", 14), ("rct", 5)]


def test_diversify_returns_fewer_when_candidates_run_out():
    assert len(diversify([row("a", 1), row("a", 2)], k=3)) == 1


def test_diversify_caps_chunks_per_source():
    rows = [row("burns", 1), row("burns", 5), row("burns", 9), row("burns", 13), row("correia", 2)]
    assert [r["source_id"] for r in diversify(rows, k=5)] == ["burns", "burns", "correia"]


# ---- reranking (no database or GCP: engine, embedder and ranker are faked) ----------



class FakeResult:
    def __init__(self, rows):
        self.rows = rows

    def mappings(self):
        return self

    def all(self):
        return self.rows


class FakeEngine:
    """Records the LIMIT asked for and returns rows in vector order."""

    def __init__(self, rows):
        self.rows, self.limits = rows, []

    def connect(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, _sql, params):
        self.limits.append(params["k"])
        return FakeResult([dict(r) for r in self.rows[: params["k"]]])


def chunk(i, source):
    return {"id": i, "source_id": source, "title": f"T{i}", "section": "p. 1",
            "chunk_index": 0, "text": f"text {i}", "score": 1 - i / 100}


@pytest.fixture
def fake_db(monkeypatch):
    rows = [chunk(i, f"s{i}") for i in range(1, 26)]
    db = FakeEngine(rows)
    monkeypatch.setattr(rag, "engine", lambda: db)
    monkeypatch.setattr(rag, "embed", lambda texts, task="document": [[0.0] * rag.EMBEDDING_DIM])
    monkeypatch.setattr(rag, "check_embedder_consistency", lambda force=False: None)
    return db


def test_reranker_needs_gcp_and_can_be_switched_off(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    assert rag.reranker_id() is None
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "p")
    assert rag.reranker_id() == f"vertex:{llm.RERANK_MODEL}"
    monkeypatch.setenv("ARCTRAC_RERANK", "0")
    assert rag.reranker_id() is None


def test_rerank_rows_sorts_by_score_and_keeps_ties_in_vector_order(monkeypatch):
    monkeypatch.setattr(llm, "rank", lambda q, recs: {"1": 0.2, "2": 0.9, "3": 0.2})
    rows = rag.rerank_rows("q", [chunk(1, "a"), chunk(2, "b"), chunk(3, "c")])
    assert [r["id"] for r in rows] == [2, 1, 3]
    assert rows[0]["rerank_score"] == 0.9


def test_retrieve_reranks_a_wider_pool(fake_db, monkeypatch):
    seen = []

    def rank(query, records):
        seen.append(len(records))
        return {rec[0]: int(rec[0]) / 100 for rec in records}  # reverses the vector order

    monkeypatch.setattr(llm, "rank", rank)
    rows = rag.retrieve("q", k=3, rerank=True)
    assert fake_db.limits == [rag.RERANK_POOL] and seen == [rag.RERANK_POOL]
    assert [r["id"] for r in rows] == [20, 19, 18]
    assert rag.retrieve("q", k=3, rerank=False)[0]["id"] == 1
    assert fake_db.limits[-1] == 3 * rag.CANDIDATE_FACTOR


def test_retrieve_falls_back_to_vector_order_when_ranking_fails(fake_db, monkeypatch, caplog):
    def broken(query, records):
        raise RuntimeError("403 Discovery Engine API disabled")

    monkeypatch.setattr(llm, "rank", broken)
    rows = rag.retrieve("q", k=3, rerank=True)
    assert [r["id"] for r in rows] == [1, 2, 3]
    assert not any("rerank_score" in r for r in rows)
    assert "reranking unavailable" in caplog.text
