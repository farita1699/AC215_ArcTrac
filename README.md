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

Then try the full flow: open the frontend → **Record** → pick an exercise →
upload any video file larger than 1 KB → watch the session go
`queued → processing → complete` and the recommendation appear. Add a health
check-in with pain ≥ 7 first to see the escalation path.

### Everyday commands

| Command | What it does |
|---|---|
| `make up` | Build (if needed) and start everything in the background |
| `make logs` | Tail logs from all containers (`Ctrl+C` to stop tailing; containers keep running) |
| `make down` | Stop the stack. Data in Postgres is kept. |
| `make clean` | Stop the stack **and delete the database volume** — full reset. Re-run `make seed` / `make ingest` afterwards. |
| `make test` | Backend unit + API tests (SQLite, no Docker needed; requires `uv`) |
| `make lint` | Ruff (backend) + oxlint (frontend) |

After pulling changes that touch a `Dockerfile`, `pyproject.toml`, `uv.lock` or
`package.json`, run `make up` again — it rebuilds only what changed.
