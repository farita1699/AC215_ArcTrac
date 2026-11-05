"""Retrieval evaluation metrics (no database needed)."""

import pytest

from app.evaluate import first_hit_rank, load_questions, summarize


def test_first_hit_rank_is_one_based_and_none_on_miss():
    assert first_hit_rank(["a", "b", "c"], {"b", "c"}) == 2
    assert first_hit_rank(["a", "b"], {"z"}) is None


def test_summarize_hit_rates_and_mrr():
    s = summarize([1, 2, None, 4], k=5)
    assert s["hit@1"] == 0.25
    assert s["hit@5"] == 0.75
    assert s["mrr"] == pytest.approx((1 + 1 / 2 + 0 + 1 / 4) / 4)


def test_load_questions_splits_expected_sources(tmp_path):
    f = tmp_path / "q.csv"
    f.write_text(
        "id,query,phase,expected_sources,notes\n"
        'q1,"stiff shoulder, what now?",phase_2,cho2022_stiffness; aoj2023_stiffness ,\n'
    )
    [q] = load_questions(f)
    assert q["query"] == "stiff shoulder, what now?"
    assert q["expected"] == {"cho2022_stiffness", "aoj2023_stiffness"}


def test_report_compares_vector_and_reranked_search(monkeypatch):
    from app import evaluate, rag

    class Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, sql):
            return self

        def scalar(self):
            return 10

        def scalars(self):
            return ["right", "wrong"]

    def retrieve(query, k, protocol_phase=None, rerank=None):
        rows = [{"source_id": "wrong", "section": None, "text": "w", "score": 0.9},
                {"source_id": "right", "section": None, "text": "r", "score": 0.8}]
        if rerank:
            rows = [dict(rows[1], rerank_score=0.95), dict(rows[0], rerank_score=0.1)]
        return rows

    monkeypatch.setattr(rag, "engine", lambda: type("E", (), {"connect": lambda self: Conn()})())
    monkeypatch.setattr(rag, "reranker_id", lambda: "vertex:test-ranker")
    monkeypatch.setattr(rag, "retrieve", retrieve)
    questions = [{"id": "q01", "query": "a?", "phase": "", "expected": {"right"}},
                 {"id": "p01", "query": "b?", "phase": "", "expected": {"right"}}]
    text = evaluate.report(questions, 5, {"q01"})
    assert "- Reranker: `vertex:test-ranker`" in text
    assert "- Reranked: 2/2 questions" in text
    assert "| all | 2 | vector | 0.00 | 1.00 | 0.50 |" in text
    assert "| all | 2 | reranked | 1.00 | 1.00 | 1.00 |" in text
    assert "up for 2 question(s) (q01, p01) and down for 0 (none)" in text
    assert "| q01 | a? | 2 → 1 |" in text
    assert "rerank 0.950 ✓" in text
