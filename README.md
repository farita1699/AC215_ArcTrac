# ArcTrac

A tele-recommendation solution for shoulder rehabilitation patients. Patients
record prescribed rotator-cuff exercises; computer vision measures range of
motion, a deterministic score tracks recovery, and an agentic LLM explains the
result against the prescribed plan and retrieved literature — escalating to the
physical therapist when clinical thresholds are crossed.

Authors: Jerry Wan, Junhan Yang, Eric Yao, Cora Guo · Harvard AC215

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the design.

## Milestone 3 deliverables

### Deployment (Cloud Run)

The whole stack runs on Google Cloud in the team project `arctrac-team`
(`us-central1`): frontend, backend, CV and agent as Cloud Run services, Postgres +
pgvector on Cloud SQL, uploaded videos and the RAG sources in Cloud Storage, Gemini and
embeddings on Vertex AI. Full guide: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

- **App**: <https://arctrac-frontend-143984321783.us-central1.run.app>. It asks for an
  access code (ask the team; teaching staff receive it with the submission).
- **Access**: only the frontend is public. It serves the React app, checks the access
  code and forwards `/api` to the backend with a Cloud Run ID token
  ([`frontend/gateway/app.py`](frontend/gateway/app.py)). The backend, CV and agent
  services are private and accept only authenticated calls.
- **Deploy / redeploy** (from the repo root, with `gcloud` logged in):
  `bash deploy/setup.sh` once (APIs, bucket, Cloud SQL, database secret), then
  `bash deploy/deploy.sh` (Cloud Build builds the four images, deploys the four
  services, runs the seed and RAG-index jobs). Configuration:
  [`deploy/config.sh`](deploy/config.sh), [`deploy/cloudbuild.yaml`](deploy/cloudbuild.yaml).

### API

Base URL: the app URL above; every call needs the header `X-Access-Code: <code>`.

```bash
APP=https://arctrac-frontend-143984321783.us-central1.run.app
curl -s $APP/gateway/health                                   # no code needed
curl -s -H "X-Access-Code: $CODE" $APP/api/v1/patients/me
curl -s -H "X-Access-Code: $CODE" -F exercise=flexion -F video=@clip.mp4 $APP/api/v1/sessions
curl -s -H "X-Access-Code: $CODE" $APP/api/v1/sessions/<id>  # poll until complete
```

The deployed service answering a request (access code blurred):

![curl to the deployed API](docs/m3/screenshots/deployed_api_curl.png)

Endpoints, inputs and outputs: [`docs/DEPLOYMENT.md#api`](docs/DEPLOYMENT.md#api).
Tests: `make test` (backend, agent, and the gateway's access code, proxy and ID-token
handling in [`frontend/gateway/tests`](frontend/gateway/tests)).

### Monitoring

Every service logs to Cloud Logging (per-request logs plus each analysis, each Gemini
call and its retries, every fallback); Cloud Run shows request counts, latency and
instances; Error Reporting groups tracebacks; an uptime check
([`deploy/monitoring.sh`](deploy/monitoring.sh)) calls the public `/gateway/health` every
5 minutes, without waking the backend, so idle services still scale to zero. Where to
look and example queries:
[`docs/DEPLOYMENT.md#monitoring-and-logs`](docs/DEPLOYMENT.md#monitoring-and-logs).

### Changes since Milestone 2

- Cloud Run deployment with scripts (`deploy/`), the access-code gateway in the
  frontend container (nginx replaced), service-to-service ID tokens in the backend.
- Movement checks calibrated on UCO's clean videos (`checks-0.2`,
  [`docs/cv/check_calibration.md`](docs/cv/check_calibration.md)).
- Fixed subject-level train/test splits for fine-tuning, stored in the DVC bucket: UCO
  flexion and REHAB24-6 abduction ([`docs/cv/uco_split.md`](docs/cv/uco_split.md),
  [`docs/cv/rehab24_split.md`](docs/cv/rehab24_split.md)).
- Agent: reranking (Vertex AI Ranking API), retries on 429, grouped citations, an error
  notice in the app when a GCP service is unavailable.

## Milestone 2 deliverables

Where each required deliverable lives in this repository.

### Virtual environment setup

Everything runs in Docker containers on a local machine (setup:
[Getting started](#getting-started-read-this-first)). Running instances —
`docker compose ps` ([text output](docs/m2/running_instances.txt)) shows all six
services up, and the app served by them:

| | |
|---|---|
| ![Frontend dashboard](docs/m2/screenshots/frontend_dashboard.jpg) | ![Backend Swagger UI](docs/m2/screenshots/backend_swagger.jpg) |
| Frontend (localhost:3000) | Backend API docs (localhost:8000/docs) |

### End-to-end containerized pipeline

- **Dockerfiles**: [`backend/`](backend/Dockerfile), [`frontend/`](frontend/Dockerfile),
  [`services/cv-pipeline/`](services/cv-pipeline/Dockerfile), [`services/agent/`](services/agent/Dockerfile);
  build + run instructions in [Getting started](#getting-started-read-this-first)
  (one command: `docker compose up --build`).
- **`pyproject.toml` (uv) per container**: [backend](backend/pyproject.toml),
  [cv-pipeline](services/cv-pipeline/pyproject.toml), [agent](services/agent/pyproject.toml)
  (frontend is Node: [`package.json`](frontend/package.json)).
- **Compose + scripts**: [`docker-compose.yml`](docker-compose.yml), [`Makefile`](Makefile).
- **Pipeline documentation**: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and this README.
- **End-to-end evidence**: [`docs/m2/e2e_run_2026-10-16.md`](docs/m2/e2e_run_2026-10-16.md) —
  7 team-recorded videos through upload → CV → scoring → agent, with logs,
  per-session outputs ([raw JSON](docs/m2/e2e_sessions_2026-10-16.json)) and the
  verified LLM recommendation.
- **Data versioning**: [`docs/DATA_VERSIONING.md`](docs/DATA_VERSIONING.md) —
  SHA-256 corpus manifest + DVC; every session stores its video hash, input
  snapshot and model/policy versions.

### RAG pipeline (LLM track)

- **Containerized scripts** in [`services/agent/app/`](services/agent/app):
  [`fetch_pmc.py`](services/agent/app/fetch_pmc.py) (data collection),
  [`ingest.py`](services/agent/app/ingest.py) (chunking),
  [`rag.py`](services/agent/app/rag.py) (Gemini embeddings + pgvector retrieval),
  [`sync.py`](services/agent/app/sync.py) (incremental DB integration).
- **Design and usage docs**: [Literature sync](#literature-sync),
  [`data/literature/README.md`](data/literature/README.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
- **Run logs with sample data**: sync summaries in the agent log and
  [`docs/m2/e2e_run_2026-10-16.md`](docs/m2/e2e_run_2026-10-16.md) (agent log excerpt).
- **End-to-end retrieval example**: [`docs/retrieval/eval_vertex.md`](docs/retrieval/eval_vertex.md) —
  hit@k/MRR on 28 labelled questions plus two full query → retrieved-context
  examples ([Retrieval evaluation](#retrieval-evaluation)).

### Vision pipeline (CV track)

- **Containerized ingestion/preprocessing + baseline model**:
  [`services/cv-pipeline/`](services/cv-pipeline) — frame sampling, MediaPipe
  Pose Landmarker baseline, angle extraction, rep counting, quality gate.
- **Datasets, hyperparameters, model versions**: [`docs/cv/README.md`](docs/cv/README.md).
- **Model evaluation pipeline** (no training): pretrained pose models run through
  the CV code and scored against UCO motion capture by the DVC stages
  `uco-poses` (MediaPipe), `uco-poses-yolo` and `uco-poses-movenet` (YOLO26-pose
  and MoveNet, for comparison), `uco-speed` (CPU benchmark) and `uco-eval`
  (`make eval-cv`, settings in `params.yaml`, optional W&B logging); report in
  [`docs/cv/eval_uco.md`](docs/cv/eval_uco.md). The same for **abduction** on
  REHAB24-6, with a full skeleton and a physiotherapist's correct/incorrect
  label per repetition (the first test of the movement checks on real faults):
  stages `rehab24-poses`, `rehab24-poses-yolo`, `rehab24-poses-movenet` and
  `rehab24-eval` (`make eval-rehab24`); report in
  [`docs/cv/eval_rehab24.md`](docs/cv/eval_rehab24.md), dataset notes in
  [`docs/DATA_VERSIONING.md`](docs/DATA_VERSIONING.md#rehab24-6-arm-abduction).
- **Experiment logs + next iteration**: reference-angle results on team
  recordings in [`docs/m2/e2e_run_2026-10-16.md`](docs/m2/e2e_run_2026-10-16.md);
  planned experiments in [`docs/cv/README.md`](docs/cv/README.md#experiments-pending-team-recordings).

### Application mock-up

- **Mock-up** from the Milestone 1 proposal: [`docs/mockup/m1_mock_design.png`](docs/mockup/m1_mock_design.png).
- **Working skeleton with UI ↔ backend interaction**: the React frontend
  ([`frontend/`](frontend)) drives the full flow against the real API — record →
  CV analysis → score → recommendation → PT report (dashboard screenshot above).

## Getting started (read this first)

Everything runs in Docker, so you only need two things installed:

| Tool | Version | Notes |
|---|---|---|
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | current, with Compose v2 (`docker compose version` works) | Must be **running** before any command below. On Windows, enable *Settings → Resources → WSL integration* for your distro. |
| Git | any | |

`make` is a convenience wrapper. It is preinstalled on macOS/Linux and inside
WSL. On plain Windows PowerShell it is **not** — either run the commands from a
WSL terminal (recommended), or copy the equivalent `docker compose` command
shown next to each `make` target below.

### 1. Clone and configure

```bash
git clone https://github.com/farita1699/ArcTrac.git
cd ArcTrac
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
```

`.env` is git-ignored and holds your local settings. The defaults in
`.env.example` are all you need for local development — no API keys are
required at this milestone. **Never commit `.env`.**

### 2. Build and start the stack

```bash
make up                     # = docker compose up --build -d
```

The first run downloads base images and builds four containers; expect
**3–6 minutes**. Later runs take seconds. Wait until `docker compose ps` shows
every service as `running` (the `db` service should be `healthy`).

### 3. Load demo data

Run this once, after the stack is up:

```bash
make seed                   # = docker compose exec backend uv run --no-sync python -m app.seed
```

`seed` creates the demo patient and exercise plan (idempotent).

The literature knowledge base needs no command: on every start the agent
**syncs** `literature_chunks` with `data/literature/` in the background (see
[Literature sync](#literature-sync)). The first start after cloning embeds all
sources (a few minutes with Gemini); later starts only embed what changed since
your last sync, usually nothing.

### 4. Check that it worked

| Service | URL | Expected |
|---|---|---|
| Frontend | http://localhost:3000 | Dashboard greets you with "Hi, Demo Patient" |
| Backend API docs | http://localhost:8000/docs | Swagger UI loads; `/api/v1/health` returns `{"status":"ok", ...}` |
| CV pipeline | http://localhost:8001/health | `{"status":"ok","service":"cv-pipeline", ...}` |
| Agent | http://localhost:8002/health | `{"status":"ok","service":"agent", ...}` |
| Postgres | `localhost:5432` | user/password/db: `arctrac` / `arctrac` / `arctrac` |

Then try the full flow: open the frontend → **Record** → pick flexion,
abduction or scaption → upload a short video of yourself doing a few reps
(whole upper body in frame) → watch the session go
`queued → processing → complete` and the recommendation appear. A video with
no person in it, or a very short one, goes to `needs_retake` with the reason.
Add a health check-in with pain ≥ 7 first to see the escalation path.

### CV pipeline (pose estimation)

`services/cv-pipeline` runs [MediaPipe Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker)
on every upload: frames sampled at ~15 fps → 33 body landmarks per frame →
shoulder elevation angle (shoulder → hip vs. shoulder → elbow) for the arm that
moves most → smoothed series, peak, mean and rep count → quality gate (length,
person visible, joints visible, enough movement). It also checks *how* the reps
were done — trunk lean, shoulder hiking, bent elbow, uneven reps, dropping the
arm — and the agent uses those checks in its prompt and literature search
(thresholds set so that at most 5% of UCO's clean videos are flagged; whether
real faults are caught is not yet tested; see the CV doc). External rotation is not
supported yet and returns a retake message. Design, parameters and model
versions: [`docs/cv/README.md`](docs/cv/README.md).

### Enabling Gemini (agent service)

Without GCP the agent uses a deterministic template, so steps 1–4 work as-is.
To switch on the Gemini agent (Vertex AI):

1. In the GCP console, enable the **Vertex AI API** (`aiplatform.googleapis.com`;
   may be listed as *Agent Platform API*) for your project.
2. Create a service account with the role **Agent Platform User**
   (`roles/aiplatform.user`, formerly *Vertex AI User*), create a JSON
   key, and save it as `secrets/gcp-service-account.json` (the `secrets/`
   folder is git-ignored — never commit the key).
3. In `.env`, set `GOOGLE_CLOUD_PROJECT=<your-project-id>`.
   For reranking, also enable the **Discovery Engine API**
   (`discoveryengine.googleapis.com`) and give the same service account
   **Discovery Engine Viewer** (`roles/discoveryengine.viewer`). Without it the
   agent still works: search keeps the vector order and the patient sees a
   "Source ranking unavailable" notice. `ARCTRAC_RERANK=0` turns reranking off.
4. Restart the agent. Its startup sync sees the embedder changed and re-embeds
   every source with Gemini (a few minutes; until then `/health` shows an
   `embedder_warning`, because offline-hash chunks can't be searched with
   Gemini query embeddings):

   ```bash
   docker compose up -d --build agent
   ```

5. `http://localhost:8002/health` should now show
   `"model_version": "agent-0.7:gemini-3.5-flash"`, `"embedder": "vertex"` and
   `"reranker": "vertex:semantic-ranker-default-005"`.

How a recommendation is produced (`services/agent/app/main.py`):

- **Hard thresholds first.** If pain is ≥ 7/10 or the backend raised a red
  flag, recommendations are withheld and the session escalates. No LLM call is
  made.
- **Retrieve.** For each movement check the CV pipeline flagged, fetch its
  movement card ([`data/literature/movement_cards/`](data/literature/README.md#movement-cards-movement_cards),
  exact lookup). Then pull guideline chunks for the exercise and phase (embedded with
  `gemini-embedding-001`, 384-d), plus a short search for each flagged check
  (most severe first, at most two). Cards never come from similarity search.
  Each search takes the 20 nearest chunks, reranks them with the Vertex AI
  Ranking API (`semantic-ranker-default-005`, a cross-encoder that reads the
  query and passage together; ~0.1 s), then keeps the top ones.
- **Movement.** The flagged checks go into the prompt as patient data. Gemini
  describes them as observations and gives each card's coaching cue, citing the
  card. It may not give cues that aren't on a card, mention unflagged problems,
  or escalate on them. The verifier requires the most important flag to be
  described and its card cited. Without GCP, the template states the flags and
  quotes the top card's cue.
- **Draft.** Gemini returns structured JSON: summary, body with `[id]` citations,
  escalate flag, and optional extra search queries. If it asks for more
  evidence, the agent retrieves again and Gemini redrafts.
- **Verify** (`app/verify.py`). Every number must match the patient's data or a
  source cited in the same sentence, and every citation must be a retrieved
  chunk. Problems go back to Gemini for up to 3 rounds.
- **Retry.** Transient Vertex errors (429 rate limits, 408, 5xx) are retried up
  to 3 times with exponential backoff (~1, 2, 4 s plus jitter): Gemini and
  embeddings through the SDK's built-in retry, the Ranking API in `app/llm.py`.
  Permanent errors (400/403/404) are not retried.
- **Fall back.** If no draft passes, or GCP is unavailable, the template is
  used. A recommendation is always returned and never contains unverified
  numbers.
- **Tell the patient.** When a cloud service fails during a recommendation
  (Gemini, literature search or reranking), the agent degrades as above and
  lists the failures in `service_issues`. The backend stores them with the
  session, and the session page pops up a dialog saying which service was
  unavailable and what that means for this recommendation; a banner on the
  recommendation keeps it visible afterwards. Offline mode (GCP not configured)
  is intended and shows nothing.

### Red flags and PT reports

The hard rules remain pain ≥ 7/10 on the latest check-in, ROM above the plan's
ceiling, and a decline ≥ 15° against the average of up to three prior sessions.
The LLM cannot override these. Prior sessions must be complete and pass the
quality gate; check-ins added after a recording are excluded from its analysis.

LLM symptom escalation requires a supported category and an exact quote from
the latest check-in. The prompt distinguishes active new symptoms from negated,
resolved or historical symptoms, stable mild soreness, and simply missing a
target. An unsupported escalation is sent back for correction. Grounded symptom
alerts use a fixed message withholding exercise advice, without requiring a
literature citation for the patient's own words. The template also states the
measured result without automatically declaring every session “on track.”

Save your **PT email address** on **Health** or **Session Detail**, then click
**Send report to my PT** on a completed session. The email contains the stored
measurements, recommendation, escalation reasons, cited sources and medical
history snapshot. Reports are sent only when you click the button.

With the default Compose configuration, open **http://localhost:8025** to inspect
the email in Mailpit. For an actual mailbox, configure `ARCTRAC_SMTP_*` in `.env`
as shown in `.env.example`, then recreate the backend. Use STARTTLS for port 587,
or `ARCTRAC_SMTP_SSL=true` for implicit TLS on port 465. The API records the
timestamp and recipient only after SMTP accepts the message; failures leave it
retryable. Concurrent clicks are serialized by a Postgres row lock. SMTP
acceptance does not confirm inbox delivery; a process crash between acceptance
and the database commit can still require checking for duplicate delivery.
Older timestamp-only forwarding markers are not counted as SMTP delivery;
those reports can be sent with the button after upgrading.

### Data versioning

`make data-version` updates the SHA-256 corpus manifest and DVC dependency lock;
`make data-check` verifies that the inventory matches the literature/evaluation inputs.
Large research datasets are tracked with DVC in a private GCS bucket: after
`gcloud auth application-default login`, `make data-pull` fetches them (currently
the UCO Physical Rehabilitation shoulder subset, 2.96 GB). Each new session also stores its video
hash, input snapshot, model/policy versions and retrieved evidence. Setup and
restore instructions: [`docs/DATA_VERSIONING.md`](docs/DATA_VERSIONING.md).

### Literature sync

`literature_chunks` is derived data: the sync makes it match the repo, so after
`git pull` + restart every teammate's database has the same chunks.

| You did | What the sync does | Embedding calls |
|---|---|---|
| nothing | skips every source | 0 |
| added a paper | chunks + embeds that paper only | that paper's chunks |
| edited a paper's text or **title** | rebuilds that paper (the title is embedded with every chunk) | that paper's chunks |
| edited only tags (phase, intervention type, evidence level, year) | updates the tags in place | 0 |
| changed a PDF's `evidence_level` to/from `protocol` | rebuilds it (protocols use smaller chunks) | that paper's chunks |
| deleted a paper | deletes its chunks | 0 |
| changed chunking code (`CHUNKER_VERSION` in `services/agent/app/ingest.py`) | **full rebuild** | all |
| switched embedder (GCP on/off, `ARCTRAC_EMBEDDING_MODEL`) | **full rebuild**; `/health` warns until it is done | all |

A source with a missing/invalid tag, or a PDF without a `sources.csv` row, is
skipped with a warning and keeps whatever chunks it already had. Progress and a
summary line (`added=… rebuilt=… metadata_updated=… deleted=… unchanged=…
skipped=… failed=…; embedding calls=…`) are in `docker compose logs agent` and
under `literature_sync` at http://localhost:8002/health.

By hand (also the way to sync with `ARCTRAC_LITERATURE_SYNC=0`):

```bash
make sync-literature                   # apply
make sync-literature ARGS=--dry-run    # show the plan, write nothing
make sync-literature ARGS=--force      # re-embed everything
```

On Windows without `make`: `docker compose exec -T agent uv run --no-sync python -m app.sync /data/literature --dry-run`.

**Adding a paper:** open-access → add a row to `data/literature/pmc_sources.csv`
and run `app.fetch_pmc`; other PDFs → drop the file in `data/literature/` and
add a `sources.csv` row. Commit, then restart the agent (or `make
sync-literature`). Details: [`data/literature/README.md`](data/literature/README.md).

### Retrieval evaluation

`make eval` scores the RAG search on 39 labelled questions
([`data/eval/`](data/eval/README.md)) and saves a report with two full
query → retrieved-context examples to `docs/retrieval/eval_<embedder>.md`.
Run it after the literature sync has finished, and again after switching embedders.

Results, top 5 ([`eval_vertex.md`](docs/retrieval/eval_vertex.md),
[`eval_hash.md`](docs/retrieval/eval_hash.md)):

| Knowledge base | Embedder | Questions | n | hit@1 | hit@5 | MRR |
|---|---|---|---|---|---|---|
| 13 sources, 564 chunks | hash (offline fallback) | clinical wording | 16 | 0.44 | 0.94 | 0.64 |
| 13 sources, 564 chunks | hash (offline fallback) | patient wording | 12 | 0.08 | 0.50 | 0.23 |
| 13 sources, 564 chunks | `gemini-embedding-001`, 384-d | clinical wording | 16 | 0.88 | 0.94 | 0.91 |
| 13 sources, 564 chunks | `gemini-embedding-001`, 384-d | patient wording | 12 | 0.75 | 0.83 | 0.77 |
| 32 sources, 1258 chunks | `gemini-embedding-001`, 384-d | clinical wording | 22 | 0.95 | 1.00 | 0.97 |
| 32 sources, 1258 chunks | `gemini-embedding-001`, 384-d | patient wording | 17 | 0.65 | 0.94 | 0.74 |
| 37 sources, 1263 chunks | `gemini-embedding-001` + reranker | clinical wording | 22 | **1.00** | 1.00 | **1.00** |
| 37 sources, 1263 chunks | `gemini-embedding-001` + reranker | patient wording | 17 | **0.88** | **1.00** | **0.94** |

- **Hash vs Gemini:** the hash fallback only matches shared words; Gemini
  embeddings match meaning (patient-wording hit@1 0.08 → 0.75).
- **13 → 32 sources** (19 open-access papers added via `fetch_pmc`, 11 new
  questions on their topics, protocol PDFs re-chunked at 500 chars):
  the fever/numbness questions (q10, p10) went from miss to rank 1 and all 11 new
  questions rank 1. Four older questions (q02, p01, p04, p06) were relabelled
  because a new paper was checked to answer them directly.
- **Strict comparison** (original 28 questions, original labels): hit@5 rises
  0.89 → 0.96 but hit@1 falls 0.82 → 0.61, because new papers often outrank the
  labelled source. Some of these are equally good answers; some are not:
  "how long do I wear the sling" (q08, p03) now ranks a sling-vs-brace pain
  result above the protocols that give the duration (rank 3), and
  "how many months until the tendon heals" (p12) is a miss. A reranking step is
  the likely fix. Retrieval keeps at most 2 chunks per source, so the agent sees
  several sources.
- **Reranking** (Vertex AI Ranking API on the 20 nearest chunks): overall hit@1
  0.82 → 0.95, hit@5 0.97 → 1.00, MRR 0.87 → 0.97. All seven questions that did
  not rank first moved up (q08, p02, p03, p05, p08 to rank 1; p11 5 → 2; p12
  miss → 1), and one moved down (p16 1 → 2, behind a review that also covers
  adherence). The 5 movement cards don't change these numbers: similarity
  search never returns them. With a reranker configured, `make eval` runs every
  question both ways and reports the change per question.

### Feedback evaluation

`make eval-feedback` checks the whole answer against the pose input on 24
labelled cases ([`data/eval/`](data/eval/README.md#feedback-evaluation-set)):
movement flags alone and combined, rising/falling/first-time ROM, front and side
views, check-in notes that must or must not escalate, and hard-rule escalations.
Each case runs through the real `draft()`. The answer is scored with rule checks:
escalation, flags described, movement cards cited, no unflagged problems, no
trend contradiction, no new load. Reports and every answer:
[`docs/eval/`](docs/eval/).

| Mode | Answers | All checks pass | First draft passed verifier | Median latency |
|---|---|---|---|---|
| Template only (GCP off) | 24 (1 run) | 22/24 | – | < 0.1 s |
| `agent-0.5`, `gemini-3.5-flash` | 72 (3 runs) | 72/72 | 56/62 | 13.5 s |
| `agent-0.6`, `gemini-3.5-flash` + reranker | 72 (3 runs) | 71/72 | 54/60 | 13.8 s |
| `agent-0.6` + reranker + retries | 72 (3 runs) | 72/72 | 53/63 | 13.7 s |
| `agent-0.7`: + grouped citations (current report) | 72 (3 runs) | 72/72 | **63/63** | **12.0 s** |

- The template misses only the two symptom escalations (new numbness, a fall):
  reading check-in notes needs the LLM.
- Template fallbacks after Vertex `429 RESOURCE_EXHAUSTED`: 1 (`agent-0.5`), 3
  (reranker, no retries), **0 with retries** (two runs). In the first run with
  retries one Gemini call hit 429 three times and succeeded on the fourth
  attempt (waits 1.1, 2.8, 4.3 s), giving a 58 s maximum latency.
- The one failure in the reranker run without retries was f02: nothing was
  flagged, yet the answer quoted ASSET's general advice to exercise "without
  shrugging or other compensations". The reranker puts that passage first for
  phase-2 queries; it is advice, not a false observation, but it can make a
  patient wonder whether they shrugged.
- First-draft rejections before `agent-0.7` (6 of 62, 6 of 60, 10 of 63) were
  all the same formatting slip: a grouped citation like `[4320, 3908]`, which
  the verifier read as two invented numbers. The verifier now reads `[a, b]` and
  `[a; b]` as two citations (an unknown id inside still fails), so every first
  draft passed and the median answer is ~1.7 s faster. 5 of 72 answers used a
  grouped citation, and each id in it reached the citation list.
- The trend check looks for comparisons with an earlier session ("lower than
  your session 5 days ago", "a 2° improvement"); bare words like "dropped" are
  ignored because uneven-reps feedback uses them. `--rescore` re-scores saved
  answers after a check changes, without calling the agent.
- The rule checks catch unsafe or contradictory answers, not clumsy ones (e.g.
  "your shoulder hiked up by 52%"). Reviewing the saved answers into reference
  answers is the next step toward measuring quality.

### Everyday commands

| Command | What it does |
|---|---|
| `make up` | Build (if needed) and start everything in the background |
| `make logs` | Tail logs from all containers (`Ctrl+C` to stop tailing; containers keep running) |
| `make down` | Stop the stack. Data in Postgres is kept. |
| `make clean` | Stop the stack **and delete the database volume** — full reset. Re-run `make seed` afterwards; the agent re-embeds the literature on its next start. |
| `make sync-literature` | Sync the literature knowledge base now (`ARGS=--dry-run` / `--force`); also runs on agent start |
| `make eval` | Score retrieval on the labelled questions |
| `make eval-feedback` | Score the agent's answers against the pose input on labelled cases (`RUNS=3`) |
| `make eval-cv` | Score MediaPipe lite/full/heavy, and for comparison YOLO26-pose n/s/m and MoveNet Lightning/Thunder, through the CV pipeline on UCO motion capture (`dvc repro --pull`: pushed landmarks are downloaded, not re-extracted; needs `make data-pull`) |
| `make eval-rehab24` | Score MediaPipe lite/full/heavy through the CV pipeline on REHAB24-6 arm abduction: peak angle and reps against the skeleton, movement checks against the physiotherapist's labels (`dvc repro --pull`; needs `make data-pull`) |
| `make test` | Backend + agent tests (no Docker or GCP needed; requires `uv`) |
| `make lint` | Ruff (backend) + oxlint (frontend) |

After pulling changes that touch a `Dockerfile`, `pyproject.toml`, `uv.lock` or
`package.json`, run `make up` again — it rebuilds only what changed.
