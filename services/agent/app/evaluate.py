"""Retrieval evaluation: how often does search find the right source?

    uv run python -m app.evaluate /data/eval/retrieval_questions.csv [--examples q01,q15]

Each CSV row is a question plus the source_id(s) a good answer should come from
(see data/eval/README.md). Every question goes through the same `rag.retrieve`
the agent uses, and we record the rank of the first chunk from an expected
source. Prints a markdown report (`make eval` saves it under docs/retrieval/):

- hit@1 / hit@k: share of questions whose first / any top-k chunk is from an
  expected source
- MRR (mean reciprocal rank): mean of 1/rank, 0 when not found; 1.0 = always first

`--examples` adds the retrieved passages for the listed questions: the
documented query -> context example required for Milestone 2.

When a reranker is configured (GCP on and ARCTRAC_RERANK not 0, see
rag.reranker_id) every question runs twice, in vector order and reranked by
the Vertex AI Ranking API, and the report compares the two per question."""

import argparse
import csv
import re
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import text

from app import rag

K = 5  # matches RETRIEVE_K in app/main.py
GROUPS = {"q": "clinical wording", "p": "patient wording"}  # by question-id prefix


def load_questions(path: Path) -> list[dict]:
    with path.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r["expected"] = {s.strip() for s in r["expected_sources"].split(";") if s.strip()}
    return rows


def first_hit_rank(retrieved: list[str], expected: set[str]) -> int | None:
    """1-based rank of the first retrieved source_id that is expected, else None."""
    for rank, source_id in enumerate(retrieved, start=1):
        if source_id in expected:
            return rank
    return None


def summarize(ranks: list[int | None], k: int) -> dict[str, float]:
    n = len(ranks) or 1
    return {
        "hit@1": sum(r == 1 for r in ranks) / n,
        f"hit@{k}": sum(r is not None and r <= k for r in ranks) / n,
        "mrr": sum(1 / r for r in ranks if r) / n,
    }


def snippet(s: str, n: int = 350) -> str:
    s = " ".join(s.split())
    return s if len(s) <= n else s[:n].rsplit(" ", 1)[0] + " …"


def run(questions: list[dict], k: int, rerank: bool) -> list[tuple[dict, list[dict], int | None]]:
    """(question, retrieved rows, first correct rank) for every question."""
    results = []
    for q in questions:
        rows = rag.retrieve(q["query"], k=k, protocol_phase=q.get("phase") or None, rerank=rerank)
        results.append((q, rows, first_hit_rank([r["source_id"] for r in rows], q["expected"])))
    return results


def group_ranks(results: list[tuple[dict, list[dict], int | None]]) -> dict[str, list[int | None]]:
    ranks: dict[str, list[int | None]] = {"all": []}
    for q, _, rank in results:
        prefix = re.match(r"[a-z]*", q["id"]).group()
        ranks["all"].append(rank)
        ranks.setdefault(GROUPS.get(prefix, prefix), []).append(rank)
    return ranks


def _fmt(rank: int | None) -> str:
    return str(rank) if rank else "miss"


def report(questions: list[dict], k: int, examples: set[str]) -> str:
    """With a reranker configured (GCP on, ARCTRAC_RERANK not 0) every question
    runs twice, vector order and reranked, and the report compares them."""
    with rag.engine().connect() as conn:
        n_chunks = conn.execute(text("SELECT count(*) FROM literature_chunks")).scalar()
        known = set(conn.execute(text("SELECT DISTINCT source_id FROM literature_chunks")).scalars())

    reranker = rag.reranker_id()
    modes = {"vector": run(questions, k, rerank=False)}
    if reranker:
        modes["reranked"] = run(questions, k, rerank=True)
    final = modes.get("reranked", modes["vector"])
    ranks = {m: group_ranks(res) for m, res in modes.items()}

    out = [
        "# Retrieval evaluation",
        "",
        f"- Date: {datetime.now(UTC):%Y-%m-%d %H:%M} UTC",
        f"- Embedder: `{rag.embedder()}`",
        f"- Reranker: `{reranker or 'off'}`",
        f"- Knowledge base: {n_chunks} chunks from {len(known)} sources",
        f"- Questions: {len(questions)}, top-k = {k}",
    ]
    if reranker:
        # A ranking error falls back to vector order silently in retrieve(): say so.
        ok = sum(any("rerank_score" in r for r in rows) for _, rows, _ in modes["reranked"])
        out.append(f"- Reranked: {ok}/{len(questions)} questions"
                   + ("" if ok == len(questions) else " (the rest fell back to vector order)"))
    out += [
        "",
        f"| Questions | n | Search | hit@1 | hit@{k} | MRR |",
        "|---|---|---|---|---|---|",
    ]
    for g in ranks["vector"]:
        for m in modes:
            s = summarize(ranks[m][g], k)
            out.append(f"| {g} | {len(ranks[m][g])} | {m} | {s['hit@1']:.2f} "
                       f"| {s[f'hit@{k}']:.2f} | {s['mrr']:.2f} |")
    before = {q["id"]: rank for q, _, rank in modes["vector"]}
    if reranker:
        better = [q["id"] for q, _, r in final if (r or 99) < (before[q["id"]] or 99)]
        worse = [q["id"] for q, _, r in final if (r or 99) > (before[q["id"]] or 99)]
        out += ["", (f"Reranking moved the first correct source up for {len(better)} question(s)"
                     f" ({', '.join(better) or 'none'}) and down for {len(worse)}"
                     f" ({', '.join(worse) or 'none'}).")]
    out += [
        "",
        "## Per question",
        "",
        "| id | question | first correct rank" + (" (vector → reranked)" if reranker else "")
        + " | retrieved sources (best first) |",
        "|---|---|---|---|",
    ]
    for q, rows, rank in final:
        sources = ", ".join(
            f"**{r['source_id']}**" if r["source_id"] in q["expected"] else r["source_id"]
            for r in rows
        )
        cell = f"{_fmt(before[q['id']])} → {_fmt(rank)}" if reranker else _fmt(rank)
        out.append(f"| {q['id']} | {q['query']} | {cell} | {sources} |")
    results = final

    unknown = sorted({s for q in questions for s in q["expected"]} - known)
    if unknown:
        out += ["", f"**Warning:** expected sources not in the database: {', '.join(unknown)}"]

    for q, rows, rank in results:
        if q["id"] not in examples:
            continue
        out += [
            "",
            f"## Example {q['id']}: query -> retrieved context",
            "",
            f"**Query:** {q['query']}  ",
            f"**Phase filter:** {q.get('phase') or 'none'}  ",
            f"**Expected:** {', '.join(sorted(q['expected']))}",
            "",
        ]
        for i, r in enumerate(rows, start=1):
            mark = " ✓" if r["source_id"] in q["expected"] else ""
            rr = f", rerank {r['rerank_score']:.3f}" if "rerank_score" in r else ""
            out += [
                f"{i}. `{r['source_id']}` {r['section'] or ''}, score {r['score']:.3f}{rr}{mark}",
                f"   > {snippet(r['text'])}",
            ]
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("questions", type=Path)
    p.add_argument("--k", type=int, default=K)
    p.add_argument("--examples", default="", help="comma-separated question ids")
    args = p.parse_args()
    examples = {e.strip() for e in args.examples.split(",") if e.strip()}
    print(report(load_questions(args.questions), args.k, examples), end="")
