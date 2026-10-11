# Literature knowledge base

Sources the agent retrieves and cites. `make ingest` chunks, embeds and loads
them into the `literature_chunks` pgvector table. Re-run it after adding,
removing or re-tagging a source.

## PDFs

Drop the PDF here and add one row to `sources.csv`. PDFs without a row are
skipped. Columns:

| Column | Example | Notes |
|---|---|---|
| `file` | `Early versus delayed mobilization.pdf` | exact file name |
| `source_id` | `bmc2023_early_vs_delayed` | unique, stable; re-ingest replaces chunks with the same id |
| `title` | `Early versus delayed ... (BMC Musculoskelet Disord)` | shown to the patient in citations |
| `year` | `2023` | optional |
| `evidence_level` | `cpg`, `consensus`, `meta_analysis`, `systematic_review`, `rct`, `cohort_study`, `narrative_review`, `reliability_study`, `protocol` | |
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
