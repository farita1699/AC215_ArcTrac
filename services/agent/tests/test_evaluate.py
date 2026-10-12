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
