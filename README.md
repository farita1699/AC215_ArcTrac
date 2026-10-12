# ArcTrac

A tele-recommendation solution for shoulder rehabilitation patients. Patients
record prescribed rotator-cuff exercises; computer vision measures range of
motion, a deterministic score tracks recovery, and an agentic LLM explains the
result against the prescribed plan and retrieved literature — escalating to the
physical therapist when clinical thresholds are crossed.

Authors: Jerry Wan, Junhan Yang, Eric Yao, Cora Guo · Harvard AC215

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the design.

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

Run these once, after the stack is up:

```bash
make seed                   # = docker compose exec backend uv run --no-sync python -m app.seed
make ingest                 # = docker compose exec agent   uv run --no-sync python -m app.ingest /data/literature
```

`seed` creates the demo patient and exercise plan; `ingest` embeds
`data/literature/*.md` into pgvector. Both are idempotent — safe to re-run.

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
person visible, joints visible, enough movement). External rotation is not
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
4. Restart the agent and re-embed the literature. **The re-ingest is required**:
   chunks embedded with the offline fallback can't be searched with Gemini
   embeddings.

   ```bash
   docker compose up -d --build agent
   docker compose exec agent uv run --no-sync python -m app.ingest /data/literature
   ```

5. `http://localhost:8002/health` should now show
   `"model_version": "agent-0.2:gemini-3.5-flash"` and `"embedder": "vertex"`.

How a recommendation is produced (`services/agent/app/main.py`):

- **Hard thresholds first.** If pain is ≥ 7/10 or the backend raised a red
  flag, recommendations are withheld and the session escalates. No LLM call is
  made.
- **Retrieve.** Pull guideline chunks for the exercise and phase (embedded with
  `gemini-embedding-001`, 384-d).
- **Draft.** Gemini returns structured JSON: summary, body with `[id]` citations,
  escalate flag, and optional extra search queries. If it asks for more
  evidence, the agent retrieves again and Gemini redrafts.
- **Verify** (`app/verify.py`). Every number must match the patient's data or a
  source cited in the same sentence, and every citation must be a retrieved
  chunk. Problems go back to Gemini for up to 3 rounds.
- **Fall back.** If no draft passes, or GCP is unavailable, the template is
  used. A recommendation is always returned and never contains unverified
  numbers.

### Retrieval evaluation

`make eval` scores the RAG search on 28 labelled questions
([`data/eval/`](data/eval/README.md)) and saves a report with two full
query → retrieved-context examples to `docs/retrieval/eval_<embedder>.md`.
Run it after `make ingest`, and again after switching embedders.

Results on 564 chunks from 13 sources, top 5
([`eval_vertex.md`](docs/retrieval/eval_vertex.md),
[`eval_hash.md`](docs/retrieval/eval_hash.md)):

| Embedder | Questions | n | hit@1 | hit@5 | MRR |
|---|---|---|---|---|---|
| hash (offline fallback) | clinical wording | 16 | 0.44 | 0.94 | 0.64 |
| hash (offline fallback) | patient wording | 12 | 0.08 | 0.50 | 0.23 |
| `gemini-embedding-001`, 384-d | clinical wording | 16 | 0.88 | 0.94 | 0.91 |
| `gemini-embedding-001`, 384-d | patient wording | 12 | 0.75 | 0.83 | 0.77 |

The hash fallback only matches shared words, so it misses half of the questions
phrased the way a patient would. Gemini embeddings match meaning: patient-wording
hit@1 rises from 0.08 to 0.75. Remaining misses (q10, p10, p11): the MGH
"post-operative complications" sentence (fever, numbness/tingling, when to call
the physician) sits inside a long chunk about other topics, so its embedding does
not resemble a complications question; and "a machine that moves my arm" is not
matched to continuous passive motion.

### Everyday commands

| Command | What it does |
|---|---|
| `make up` | Build (if needed) and start everything in the background |
| `make logs` | Tail logs from all containers (`Ctrl+C` to stop tailing; containers keep running) |
| `make down` | Stop the stack. Data in Postgres is kept. |
| `make clean` | Stop the stack **and delete the database volume** — full reset. Re-run `make seed` / `make ingest` afterwards. |
| `make eval` | Score retrieval on the labelled questions (after `make ingest`) |
| `make test` | Backend + agent tests (no Docker or GCP needed; requires `uv`) |
| `make lint` | Ruff (backend) + oxlint (frontend) |

After pulling changes that touch a `Dockerfile`, `pyproject.toml`, `uv.lock` or
`package.json`, run `make up` again — it rebuilds only what changed.
