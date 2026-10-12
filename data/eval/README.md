# Retrieval evaluation set

`retrieval_questions.csv` is a small labelled test set for the RAG search: each
row is a question plus the source(s) in `data/literature/sources.csv` that should
answer it. `make eval` runs every question through the same `rag.retrieve` call
the agent uses and writes a report to `docs/retrieval/eval_<embedder>.md`.

## Columns

| Column | Example | Notes |
|---|---|---|
| `id` | `q03`, `p01` | prefix sets the group: `q` = clinical wording, `p` = patient wording |
| `query` | `When can I start using weights or resistance bands?` | quote it if it contains a comma |
| `phase` | `phase_2` | protocol-phase filter, as the agent passes it (the demo patient is `phase_2`) |
| `expected_sources` | `cho2022_stiffness;aoj2023_stiffness` | `source_id`s separated by `;`; any one of them counts as correct |
| `notes` | `patient wording: stiffness` | why these sources |

## Metrics

- **hit@1**: share of questions whose first result comes from an expected source.
- **hit@5**: share with an expected source anywhere in the top 5 (the agent reads all 5).
- **MRR** (mean reciprocal rank): 1 if the first correct result is at rank 1, 1/2 at
  rank 2, ..., 0 if not found, averaged over questions.

## Why two groups

The `q` questions were written after reading the sources and reuse their
vocabulary ("goniometer", "continuous passive motion"), so a keyword-like search
scores well on them. The `p` questions ask the same things the way a patient
would ("my shoulder feels tight and stuck") and test whether search matches
meaning rather than words. Compare embedders on both groups.

## Adding questions

Add a row, keep ids unique, and check every `expected_sources` id exists in
`sources.csv` (the report warns about unknown ids). Expected sources were drafted
from titles, abstracts and protocol text; review them when adding sources.
