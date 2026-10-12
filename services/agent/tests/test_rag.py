"""Retrieval post-processing (no database needed)."""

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
