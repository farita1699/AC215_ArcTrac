# Literature knowledge base

Drop one markdown file per source here. `make ingest` chunks, embeds and loads
them into the `literature_chunks` pgvector table.

Optional header block (first paragraph, `key: value` lines) supplies the metadata
tags from the proposal:

```
source_id: thigpen2016
title: ASSET consensus statement on rehabilitation following arthroscopic rotator cuff repair
protocol_phase: phase_2
intervention_type: active_assisted_rom
evidence_level: consensus
year: 2016

# Phase II (weeks 6-12)
...
```

Large raw PDFs belong in `data/raw/` and should be tracked with DVC, not git.
