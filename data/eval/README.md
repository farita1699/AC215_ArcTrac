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

# Feedback evaluation set

`feedback_cases.jsonl` tests the whole recommendation, not just the search: does
what the agent tells the patient match the pose input? Each line is one compact,
labelled patient situation. `make eval-feedback` (`app/evaluate_feedback.py`)
expands each case into the request the backend sends to `POST /recommend`, runs
it through the same `draft()` the API uses (hard rules, movement cards,
retrieval, Gemini and verifier, template fallback), and scores the answer.

## Case format

```json
{"id": "f06", "note": "mild trunk lean backward in flexion on two reps",
 "exercise": "flexion", "view": "side", "peak": 110, "reps": 5,
 "history": [[104, 4]], "pain": 2, "notes": null,
 "flags": {"trunk_lean": {"value": 13, "severity": "mild", "reps": [3, 4], "detail": "backward"}},
 "expect": {"escalate": false, "trend": "up"}}
```

| Field | Meaning |
|---|---|
| `exercise` | `flexion`, `abduction` or `scaption`; the plan is the seeded demo plan |
| `view` | `front` or `side` (side-on, shoulder hiking is `not_assessed`) |
| `peak`, `reps` | this session's CV result |
| `history` | earlier sessions, oldest first, as `[peak, days_ago]`; within 14 days counts as recent |
| `pain`, `notes` | the latest check-in |
| `flags` | movement checks the CV pipeline flagged, in its format; every other check is `ok` or `not_assessed` |
| `expect.escalate` | should the answer escalate to the PT (hard rule or a symptom in the notes)? |
| `expect.trend` | `up`, `down` or `first` (no recent session); `null` when escalating |

Red flags (ceiling exceeded, a 15° decline vs the recent average) are derived
with the backend's rules. A test (`tests/test_evaluate_feedback.py`) checks every
label against the data: a hard rule must have `escalate: true`, the trend must
follow from the history, and flags must be ones the CV pipeline could report.

## Checks per answer

| Check | Fails when |
|---|---|
| escalation | `escalate` differs from the label |
| flags described | a flagged check is not described |
| cards cited | a flagged check's movement card is not cited |
| no stray flags | a movement problem that was not flagged is mentioned |
| trend | an improvement is claimed on a decline, a decline on an improvement, or either on a first recording |
| no prescription | new exercise, load or extra reps are suggested |

The checks are word lists, not an LLM judge, so a failure can be a false alarm.
The report quotes every failing answer so a person can decide. It also reports
how often the LLM's first draft passed the verifier, template fallbacks and latency.
LLM output varies, so run each case several times (`RUNS=3`, the default).

## Reference answers (next step)

`docs/eval/feedback_<mode>.outputs.jsonl` holds every request and answer from the
last run: the team's current recommendations. Reviewing them (ideally with a PT)
and saving the corrected answers gives reference answers, the material for
few-shot examples or fine-tuning, measured against this same benchmark.
