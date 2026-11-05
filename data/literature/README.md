# Literature knowledge base

Sources the agent retrieves and cites. The agent **syncs** them into the
`literature_chunks` table on every start (and `make sync-literature` does it on
demand): new and changed sources are chunked and embedded, sources removed
from this folder are deleted, unchanged ones are skipped. See "Literature sync"
in the top-level README for what triggers a rebuild.

Every source needs these tags, or it is skipped with a warning:

| Tag | Allowed values |
|---|---|
| `source_id` | unique, stable id, e.g. `longo2021_retear_rates` (renaming it = delete + add) |
| `title` | shown in citations; part of what is embedded, so editing it re-embeds the paper |
| `protocol_phase` | `phase_1` … `phase_4`, `all`, `nonsurgical` |
| `evidence_level` | see the PDF table below |
| `intervention_type` | lowercase_slug, e.g. `complications` |
| `year` | optional, four digits |

Editing only `protocol_phase`, `evidence_level`, `intervention_type` or `year`
updates the stored chunks in place, without re-embedding.

## Open-access papers (Europe PMC) — preferred

For papers in PubMed Central's open-access subset, add a row to
`pmc_sources.csv` (`pmcid,source_id,evidence_level,intervention_type,protocol_phase`)
and run, from `services/agent`:

```
uv run python -m app.fetch_pmc ../../data/literature/pmc_sources.csv ../../data/literature/pmc
```

It downloads the full text (JATS XML) from Europe PMC and writes
`pmc/<source_id>.md` with title, journal, year, license and URL filled in from
the article. Sections are kept (citations read "Results > Age"); references,
back matter and review methodology (search strategy, risk of bias, statistics)
are dropped. Papers without a Creative Commons license are skipped. This gives
cleaner chunks than PDFs and needs no manual download. Commit the new file and
restart the agent (or `make sync-literature`): only the new paper is embedded.

## PDFs

Drop the PDF here and add one row to `sources.csv`. PDFs without a row are
skipped. Columns:

| Column | Example | Notes |
|---|---|---|
| `file` | `Early versus delayed mobilization.pdf` | exact file name |
| `source_id` | `bmc2023_early_vs_delayed` | unique, stable; re-ingest replaces chunks with the same id |
| `title` | `Early versus delayed ... (BMC Musculoskelet Disord)` | shown to the patient in citations |
| `year` | `2023` | optional |
| `evidence_level` | `cpg`, `consensus`, `meta_analysis`, `systematic_review`, `scoping_review`, `rct`, `cohort_study`, `narrative_review`, `reliability_study`, `lab_study`, `protocol` | `protocol` PDFs are chunked at 500 chars (bullet-list rules) |
| `intervention_type` | `postop_protocol`, `mobilization_timing`, `complications`, `rom_measurement`, `home_rehabilitation`, `nonsurgical_rehabilitation` | |
| `protocol_phase` | `phase_1`…`phase_4`, `all`, `nonsurgical` | retrieval returns the patient's phase **plus `all`**; use `nonsurgical` for material that must not reach post-op patients |
| `license` | `cc-by-4.0`, `cc-by-nc-nd-4.0`, `copyrighted`, `check` | decides whether the file may live in the public repo |

Text is extracted page by page (scanned PDFs without a text layer are skipped),
the reference list is dropped, and each chunk's section is its page number, so a
citation reads e.g. "ASSET consensus statement, p. 6".

## Markdown

One file per source, with an optional header block (first paragraph,
`key: value` lines) using the same keys as above:

```
source_id: thigpen2016_phase2_summary
title: ASSET consensus statement - phase 2 summary
protocol_phase: phase_2
intervention_type: postop_protocol
evidence_level: consensus
year: 2016

# Phase II (weeks 6-12)
...
```

## Movement cards (`movement_cards/`)

One short markdown card per CV movement check (`trunk_lean`, `shoulder_hiking`,
`bent_elbow`, `uneven_reps`, `fast_lowering`; see `docs/cv/README.md`), written
by the team, so the agent's feedback on *how* an exercise was done has a source
beyond the papers. Each card says what the camera saw, why it matters after
rotator cuff repair (citing the papers above by `source_id` and page), one
coaching cue, and when to tell the PT.

- Header: `source_id: card_<check>` (the agent looks cards up by this id),
  `intervention_type: movement_feedback`, `evidence_level: team_guidance`,
  `check: <check>`, `review_status: ...`.
- Keep a card to one section under ~1100 characters, so it stays a single chunk.
- The cue line must start `Coaching cue (ArcTrac team):`. The no-GCP template
  quotes that sentence.
- Cards are never returned by similarity search. The agent fetches a card only
  when the CV pipeline flagged its check, so a card about a problem the patient
  does not have cannot reach the prompt.
- **Status: drafts.** The cues and "tell your PT" lines are team guidance, not
  findings from the cited papers, and need review by a physical therapist before
  real patients use them. Update `review_status` when that happens.
