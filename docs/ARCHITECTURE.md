# ArcTrac — Architecture (Milestone 2 skeleton)

ArcTrac is a tele-rehabilitation app for rotator cuff tear patients: a patient
records a prescribed shoulder exercise, computer vision measures range of motion,
a deterministic score tracks recovery, and an agentic LLM explains the result
against the prescribed plan and retrieved literature — escalating to the PT when
clinical thresholds are crossed.

This document describes the framework laid down for Milestone 2 and the seams
where Milestones 3–7 plug in.

## 1. Services

```
 ┌──────────────┐  /api/v1  ┌──────────────┐   POST /analyze   ┌──────────────┐
 │  frontend    │──────────▶│  backend     │──────────────────▶│  cv-pipeline │
 │  React+Vite  │  (nginx   │  FastAPI     │                   │  FastAPI     │
 │  :3000       │   proxy)  │  :8000       │   POST /recommend ┌──────────────┐
 └──────────────┘           │  stateless   │──────────────────▶│  agent       │
                            └──────┬───────┘                   │  FastAPI+RAG │
                                   │ SQLAlchemy                └──────┬───────┘
                                   ▼                                  │ pgvector
                            ┌──────────────┐                          │
                            │  db          │◀─────────────────────────┘
                            │  Postgres16  │   literature_chunks
                            │  + pgvector  │
                            └──────────────┘
```

Each box is its own container with its own `pyproject.toml` (uv) or
`package.json`, built by `docker compose up --build`. This matches proposal
interfaces 1–4 and the M2 "containerize each component" requirement.

| Service | Owns | Milestone 2 state |
|---|---|---|
| `frontend/` | Patient UI: dashboard, record, sessions, health check-ins | Working, talks to the real API |
| `backend/` | API, persistence, orchestration, deterministic scoring, hard escalation rules | Working; 9 tests pass |
| `services/cv-pipeline/` | Pose estimation, angle extraction, rep counting, quality gate | MediaPipe Pose Landmarker baseline (flexion, abduction, scaption); external rotation pending. See `docs/cv/README.md` |
| `services/agent/` | RAG retrieval, recommendation drafting, LLM-side escalation | Gemini (Vertex AI) agent loop with verifier + `gemini-embedding-001` retrieval; template fallback when GCP is not configured |
| `db` | Relational data + vector store | pgvector image, schema created on backend startup |

Why separate CV and agent containers instead of modules inside the backend:
the CV service needs a GPU base image and heavy deps (mediapipe / RTMPose);
the agent needs an LLM SDK and embedding model. Keeping the backend thin means it
starts in seconds, scales horizontally, and the ML teams can iterate on their
containers without touching the API. The backend is stateless (proposal
objective 3): all state is in Postgres and the video volume.

## 2. Request flow for one session

1. `POST /api/v1/sessions` (multipart: `exercise`, `video`) → video written to
   the `videos` volume, `sessions` row created with `status=queued`, **202**
   returned immediately.
2. A FastAPI `BackgroundTask` runs `services/pipeline.process_session(id)`:
   1. `status=processing`
   2. `POST cv:8001/analyze` → peak/mean angle, rep count, quality score, and
      movement checks (trunk lean, shoulder hiking, …) stored in
      `session_metrics.raw.movement` and passed on to the agent
   3. **Quality gate** (`quality_score >= 0.6`) → if fail, `status=needs_retake`, stop
   4. `scoring.compute_recovery_score()` → 0–100 score + deterministic red flags
      (ROM over protocol ceiling, ≥15° decline vs. last 3 sessions)
   5. `POST agent:8002/recommend` with patient, plan, current metrics, history,
      last 5 health updates. The answer lists any cloud service that failed
      while it was made (`service_issues`: Gemini, literature search,
      reranking); they are stored in `session_metrics.raw` and returned as
      `SessionOut.service_issues`, and the session page shows them in a dialog
   6. `escalate = agent.escalate OR red_flags` — **deterministic flags always
      win**, so the LLM can never suppress an escalation (proposal success
      criterion: 100% of injected red flags caught)
   7. `status=complete`
3. The frontend polls `GET /sessions/{id}` every 2 s until terminal.
4. `POST /sessions/{id}/forward` emails the stored report via SMTP, then records
   `forwarded_to_pt_at` and the recipient after acceptance. Mailpit provides a
   local inbox; `.env` configures a real provider. A Postgres row lock serializes
   concurrent clicks. `PATCH /patients/me/pt-contact` saves the destination.

`process_session` takes only an id so it can move to a Celery / Cloud Tasks
worker later (proposal "task queue design") without changing the API.

## 3. Data model (`backend/app/models/`)

| Table | Purpose |
|---|---|
| `patients` | Demo patient; `medical_history` free text the agent may use; `pt_email` |
| `exercise_plans` | Per-exercise prescription: phase, target ROM, target reps, **max ROM ceiling** |
| `health_updates` | Patient check-ins: pain 0–10 + notes (proposal objective 4) |
| `sessions` | One upload; `status` enum `queued → processing → needs_retake / complete / failed` |
| `session_metrics` | CV output + recovery score; `raw` JSON keeps angle series, quality issues, red flags |
| `recommendations` | Agent output: summary, body, citations JSON, `escalate`, `forwarded_to_pt_at` |
| `literature_chunks` | RAG store: chunk text + `vector(384)` + proposal tags (phase, intervention type, evidence level, year); unique per (source_id, chunk_index). Includes the team's movement cards (`card_<check>`, `movement_feedback`), fetched only by exact lookup |
| `literature_sources` | Sync state per source: content/metadata hashes, chunker version, embedder (written by `services/agent/app/sync.py`) |

Schema is created with `create_all` on startup. Add Alembic before Milestone 3
once real data is in the DB.

## 4. API contract (`backend/app/schemas.py` ↔ `frontend/src/api/types.ts`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/health` | liveness |
| GET | `/api/v1/patients/me` | current (demo) patient |
| PATCH | `/api/v1/patients/me/pt-contact` | save or clear the PT email |
| GET | `/api/v1/patients/me/plan` | prescribed exercises |
| GET / POST | `/api/v1/health-updates` | check-ins |
| POST | `/api/v1/sessions` | upload video → 202 |
| GET | `/api/v1/sessions` | list with status + score |
| GET | `/api/v1/sessions/{id}` | full detail incl. metrics + recommendation |
| POST | `/api/v1/sessions/{id}/forward` | send report to PT |
| GET | `/api/v1/progress?exercise=` | time series for the chart |

Downstream contracts (`CVAnalyzeResponse`, `AgentRecommendRequest/Response`)
are Pydantic models in the backend and mirrored in each service. OpenAPI is at
`http://localhost:8000/docs`.

**Auth seam:** `backend/app/api/deps.py::current_patient` returns the demo
patient. Replace its body with JWT/OAuth decoding at Milestone 3; no other code
changes. A `pt` role will be needed for the PT report view.

## 5. Frontend (`frontend/src/`)

- `api/client.ts` — typed fetch wrapper; `api/types.ts` mirrors the schemas.
- `pages/Dashboard` — recovery score chart per exercise + latest stats.
- `pages/Record` — exercise picker (shows plan target) + video upload.
  In-browser capture (`MediaRecorder`) is a Milestone 3 item.
- `pages/Sessions`, `pages/SessionDetail` — list, polling detail, measurements,
  recommendation card (red when escalated), citations, "Send to my PT".
- `pages/Health` — pain slider + notes check-in.
- TanStack Query for server state; React Router; Tailwind v4; Recharts.
- Dev: Vite proxies `/api` → `localhost:8000`. Prod image: nginx does the same.

## 6. Repo layout

```
ArcTrac/
├── docker-compose.yml        one-command run
├── Makefile                  up / seed / sync-literature / eval / test / dev-*
├── .env.example
├── backend/                  FastAPI  (uv, pyproject.toml, Dockerfile, tests/)
│   └── app/{api,core,models,services}/ schemas.py main.py seed.py
├── frontend/                 Vite + React + TS + Tailwind (Dockerfile, nginx.conf)
├── services/
│   ├── cv-pipeline/          pose estimation service (uv, Dockerfile)
│   └── agent/                RAG + LLM service (uv, Dockerfile, ingest.py chunking, sync.py)
├── data/
│   └── literature/           markdown sources for the knowledge base (git)
│       (videos/, raw/        DVC-tracked, git-ignored)
└── docs/ARCHITECTURE.md
```

## 7. Mapping to Milestone 2 deliverables

| M2 requirement | Where |
|---|---|
| Dockerfiles + `pyproject.toml` (uv) per container | `backend/`, `services/*/` |
| One-command pipeline | `make up` / `docker compose up --build` |
| Data/version tracking | DVC corpus stage + lock, SHA-256 inventory, large dataset pointers and per-session input/model/evidence snapshots; see `docs/DATA_VERSIONING.md` |
| RAG: collection, chunking, vector DB | `ingest.py` (chunking), `sync.py` (incremental sync), `rag.py` (embed + retrieve), `literature_chunks` table |
| One documented retrieval flow | literature sync (on agent start) then `POST /recommend` → citations in the response (document with sample input/output in the README) |
| Vision: ingestion/preprocessing + baseline model | `services/cv-pipeline`: frame sampling + MediaPipe Pose baseline; `docs/cv/README.md` |
| App skeleton with UI ↔ backend interaction | `frontend/` against `backend/` end-to-end |

## 8. Roadmap by milestone

- **M2 (10/20)** — replace CV stub with a real pose model + angle extraction on
  UI-PRMD/KIMORE/team recordings; replace `embed()` with a sentence-transformer
  and ingest real guideline chunks; wire one LLM call into `draft()`. Keep the
  template as a fallback.
- **M3 (11/01)** — auth (JWT) + PT role; Alembic; in-browser recording; PT
  report page; Postgres on Cloud SQL or a VM.
- **M4 (11/14)** — agent loop with verifier pass (every number must match
  metrics; every claim cites a chunk); CV quality gate trained on bad recordings;
  recovery score calibration.
- **M5 (11/21)** — GCS for videos + signed URLs; task queue (Celery/Redis or
  Cloud Tasks) replacing `BackgroundTask`; GPU VM for CV.
- **M6 (12/01)** — GitHub Actions: ruff + pytest + frontend build + image builds;
  integration test that runs the compose stack.
- **M7 (12/10)** — deploy (Cloud Run for frontend/backend/agent, GPU VM or
  Vertex endpoint for CV), monitoring, final evaluation.

## 9. Design decisions recorded

- **pgvector over a separate vector DB** — one container, one backup story, and
  the agent can join chunks to structured metadata filters (phase, evidence
  level) in SQL. Swap to Chroma/Vertex Vector Search later only if scale demands.
- **Deterministic score + hard rules outside the LLM** — the proposal's success
  criteria require every number to match metrics and 100% red-flag catch rate;
  that is only guaranteed if the numbers and flags are computed in code and the
  LLM only explains them.
- **Background task, not a queue, for M2** — fewer moving parts for the demo;
  the orchestrator signature is already queue-ready.
- **Stub ML services ship with the skeleton** — so the app runs end-to-end on
  any laptop without a GPU or API key, and the frontend/backend can be developed
  in parallel with the models.
