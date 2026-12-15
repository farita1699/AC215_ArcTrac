# ArcTrac architecture

ArcTrac is a web application for shoulder rehabilitation after a rotator cuff injury or repair.
This document describes what the system does, which components run on Google Cloud Platform (GCP), and how they connect.
It is written for a reader who has not seen the code.
Each statement was checked against the code and scripts in this repository. The files are linked so that the check can be repeated.

> **Deployment status (15 December 2026).** The code described here is the code on `main`.
> It runs on the GKE cluster of Milestone 5. The cluster was first deployed by hand from commit `bd52929`; since then the Deploy workflow rolls out each commit that passes CI on `main` ([KUBERNETES.md](KUBERNETES.md#deploying-from-github)). The cluster serves the app at <https://34.117.203.25.sslip.io>, behind the access code, for about five days from 15 December 2026. Its objects, and how it differs from Cloud Run, are in [KUBERNETES.md](KUBERNETES.md).
> Sections 3 and 4 describe the Cloud Run deployment of Milestones 3 and 4 in detail. Its four services and two jobs were taken down on 15 December 2026. The description is kept because the cluster uses the same images, database, bucket, secrets and Vertex AI models, and because `bash deploy/deploy.sh` brings Cloud Run back as described.
> [Section 7](#7-known-limits-and-what-is-not-deployed-yet) lists what is not deployed.

Contents:

1. [Overview](#1-overview)
2. [Solution architecture](#2-solution-architecture)
3. [Technical architecture on Google Cloud](#3-technical-architecture-on-google-cloud)
4. [Build and release](#4-build-and-release)
5. [Local development versus cloud](#5-local-development-versus-cloud)
6. [Code organisation](#6-code-organisation)
7. [Known limits and what is not deployed yet](#7-known-limits-and-what-is-not-deployed-yet)

Related documents: [DEPLOYMENT.md](DEPLOYMENT.md) (how to deploy and operate), [DATA_VERSIONING.md](DATA_VERSIONING.md) (datasets and provenance), [cv/README.md](cv/README.md) (computer vision design and evaluation), [../README.md](../README.md) (getting started and milestone deliverables).

## 1. Overview

A patient records a prescribed shoulder exercise with the device camera, or uploads a video of it.
Computer vision measures the range of motion and checks how the movement was performed.
A fixed formula turns the measurements into a recovery score.
A language model then explains the result against the prescribed targets and cites rehabilitation literature.
Fixed rules, not the language model, decide when the patient is told to contact the physical therapist before continuing.

The patient can also practise with live coaching: the browser tracks the pose on the device, draws the target and limit lines over the camera picture, counts repetitions and gives short cues on screen and by voice.
The set is recorded while it is coached, and afterwards the patient chooses whether to send the recording for the scored report described above.

There are two kinds of user. Each signs in with their own account.

| User | Account role | What they do in ArcTrac |
|---|---|---|
| Patient | `patient` | Records or uploads exercises. Reads the measurements, the recovery score and the recommendation. Adds pain check-ins. Asks the chat assistant. Follows adherence (weekly goal, streak, calendar). Reads the exercise guide, the recovery roadmap, the handbooks and the research feed. Can e-mail a session report to the therapist. |
| Physical therapist (PT) | `therapist` | Receives a link code at registration. Sees the patients who entered that code. Reads their sessions, check-ins and adherence. Sets or removes their exercise targets. |

Four exercises can be prescribed: flexion, abduction, scaption and external rotation.
The computer vision service measures the first three. A recording of external rotation is answered with a request to retake.

The system has four application containers and three kinds of managed storage or model service:

| Part | Role |
|---|---|
| Frontend | A React single-page app, served by a small Python gateway that also checks the access code and forwards API calls. |
| Backend | A FastAPI service. It owns the API, the accounts, the database schema, the scoring rules and the orchestration of one analysis. |
| CV service | A FastAPI service that runs MediaPipe pose estimation on one video and returns angles, repetitions, a quality score and movement checks. |
| Agent service | A FastAPI service that retrieves literature and writes the recommendation and the chat answers with Gemini. |
| Postgres with pgvector | All relational data and the literature index. |
| Object storage | The uploaded videos and a copy of the literature sources. |
| Vertex AI | Gemini, the embedding model and the ranking model. |

### Overview diagrams

Two one-page diagrams for presentations. Sections 2 and 3 give the detailed versions.
The files are in [m4/diagrams/](m4/diagrams) and [m5/diagrams/](m5/diagrams), as SVG and as PNG for slides.

Solution architecture: who does what (process), what runs (execution) and where data is kept (state).

![ArcTrac solution architecture: process, execution and state](m4/diagrams/solution-architecture.svg)

Technical architecture: the same parts as they are deployed on Google Cloud, on the GKE cluster.

![ArcTrac technical architecture on Google Cloud: the GKE cluster and the services it uses](m5/diagrams/technical-architecture.svg)

The Milestone 4 version of this diagram, with Cloud Run only, is [m4/diagrams/technical-architecture.svg](m4/diagrams/technical-architecture.svg).

## 2. Solution architecture

### 2.1 Processes and their data

The table names the database tables each process reads and writes. Table definitions are in [backend/app/models/](../backend/app/models).

| Process | Started by | What happens | Reads | Writes |
|---|---|---|---|---|
| Sign in or register | Patient or PT | The username and password are checked against a scrypt hash. A random token is stored in the `arctrac_session` cookie. Registering as a patient creates the patient record. Registering as a PT creates a link code. | `users` | `users`, `patients`, `auth_sessions` |
| Record or upload an exercise | Patient | The Record page captures a clip with the browser's MediaRecorder API, or takes a video file. `POST /sessions` stores the video, creates a session with status `queued` and answers 202 at once. The call is refused (409) when the exercise has no targets. | `exercise_plans` | video file, `sessions` |
| Practise with live coaching | Patient, in the browser | The Live coaching tab of the Record page runs MediaPipe Pose (the same "full" model as the CV service) in the browser at about 15 tracked frames per second. No picture leaves the device while it runs. Code in [frontend/src/live/](../frontend/src/live) checks the set-up, measures the shoulder angle against the plan's target and limit, counts repetitions, and gives one cue at a time (limit first, then form, then progress), on screen and with the browser's speech synthesis. The set ends by itself when the repetitions are done or after a long pause, with the Finish button, or with "Stop, I feel pain". The set is recorded with MediaRecorder on the device (120 seconds at most). Repetitions are counted with the CV service's rule (a swing of the arm up and down again, sized by the plan's target), applied to the frames so far on every frame, so the counter, the summary and the later report count alike; a repetition the arm is still in when the set is stopped is counted in the summary, which says so. The summary shows live estimates. If the patient chooses "Analyse this recording", the clip goes through `POST /sessions` like any other, with the live summary attached as the form field `live_summary`. Discarding it sends nothing. | `exercise_plans`, the exercise guide (cue wording) | nothing, unless the patient sends the recording: then video file, `sessions` (with `live_summary`) |
| Analysis | Backend, in a background task | The backend sends the video to the CV service. MediaPipe gives 33 landmarks per sampled frame (about 15 frames per second). Code derives the shoulder elevation angle, its peak and mean, the repetitions, a quality score and five movement checks. The backend applies the quality gate (score at least 0.6), computes the recovery score and looks for red flags. | video file, `exercise_plans`, earlier `sessions` and `session_metrics` | `session_metrics`, `sessions.status` |
| Recommendation | Same background task, when the quality gate passed | The agent first applies hard rules: pain of 7 or more out of 10, or a red flag from the backend, gives a fixed "contact your PT" text with no model call. Otherwise it fetches movement cards and literature passages, asks Gemini for a draft, and verifies it. If no draft passes, a template states the numbers. The backend forces an escalation whenever it found a red flag. | `patients`, `exercise_plans`, `health_updates`, session history, `literature_chunks` | `recommendations`, `session_metrics.raw`, `sessions.status` |
| Chat with the assistant | Patient | The backend collects the patient's targets, recent sessions, recent check-ins and the earlier turns. The agent searches the literature, asks Gemini for an answer with citations and checks it. If Gemini is unavailable, the answer is the best matching passages, quoted with their sources. | `chat_messages`, `exercise_plans`, `sessions`, `session_metrics`, `health_updates`, `literature_chunks` | `chat_messages` |
| Therapist review | PT | The PT portal lists the linked patients with their last session, latest score, sessions in the last 7 days, escalations in the last 14 days and latest pain. The PT opens a patient or a session, and sets or removes targets. | `patients`, `sessions`, `session_metrics`, `recommendations`, `health_updates`, `exercise_plans` | `exercise_plans` |
| Report by e-mail | Patient | "Send report to my PT" builds an e-mail from the stored numbers and text and sends it by SMTP. | `sessions`, `session_metrics`, `recommendations`, `patients` | `recommendations.forwarded_to_pt_at`, `session_metrics.raw.pt_delivery` |
| Check-ins, profile, targets | Patient | A pain score from 0 to 10 with notes. Profile fields, the PT's e-mail address, the therapist link. A patient without a linked therapist enters the targets the PT gave them. | `users` (link code) | `health_updates`, `patients`, `exercise_plans` |
| Research feed | Any signed-in user who opens the page | Articles are served from the database. When the stored ones are older than 24 hours, a refresh from Europe PMC starts after the response. | `news_items` | `news_items` |
| Guide, roadmap, handbooks, adherence | Any signed-in user | Fixed content from [backend/app/content.py](../backend/app/content.py). The roadmap marks the patient's stage from the surgery date. The source library lists what the agent reads. Adherence is counted from completed sessions. | `patients`, `literature_chunks`, `sessions` | nothing |
| Literature sync | A Cloud Run job at deploy time (cloud), or the agent at start (local) | Sources are split into chunks and embedded. Only new or changed sources are embedded again. | files under `data/literature` | `literature_chunks`, `literature_sources` |

### 2.2 Diagram

Solid arrows: a person starts a process, a process starts the next one, or a process writes data. Dotted arrows: a process reads data.

```mermaid
flowchart LR
    patient(["Patient"])
    therapist(["Physical therapist"])
    europepmc["Europe PMC"]

    subgraph processes["Processes"]
        signin["Sign in or register"]
        record["Record or upload<br/>an exercise"]
        analysis["Analysis<br/>pose, angles, repetitions,<br/>quality gate, recovery score"]
        recommend["Recommendation<br/>hard rules, retrieval,<br/>Gemini draft, verifier"]
        chat["Chat with<br/>the assistant"]
        review["Therapist review<br/>patients, sessions, targets"]
        feed["Research feed<br/>refresh"]
    end

    subgraph stores["Data"]
        accounts[("Accounts<br/>users, auth_sessions")]
        profile[("Profile, targets, check-ins<br/>patients, exercise_plans,<br/>health_updates")]
        videos[("Recordings<br/>video files")]
        results[("Results<br/>sessions, session_metrics,<br/>recommendations")]
        literature[("Literature index<br/>literature_chunks")]
        chatlog[("Conversation<br/>chat_messages")]
        news[("Articles<br/>news_items")]
    end

    patient --> signin
    patient --> record
    patient --> chat
    therapist --> signin
    therapist --> review

    signin --> accounts
    record --> videos
    record --> results
    record --> analysis
    videos -.-> analysis
    profile -.-> analysis
    analysis --> results
    analysis --> recommend
    profile -.-> recommend
    literature -.-> recommend
    recommend --> results
    profile -.-> chat
    results -.-> chat
    literature -.-> chat
    chat --> chatlog
    results -.-> review
    profile -.-> review
    review --> profile
    europepmc -.-> feed
    feed --> news
```

### 2.3 Rules that hold across processes

- **Numbers come from code.** Angles, repetitions and movement checks are computed in the CV service. The recovery score is computed in [backend/app/services/scoring.py](../backend/app/services/scoring.py): 70% range of motion against the target, 30% repetitions against the target. The language model only explains these numbers. A verifier ([services/agent/app/verify.py](../services/agent/app/verify.py)) rejects a draft that contains a number found neither in the patient's data nor in a source cited in the same sentence.
- **Live numbers are estimates and stay outside the report.** What live coaching counts in the browser is stored in `sessions.live_summary` when its recording is sent, and shown on the session page in its own card, labelled as live estimates. The analysis, the score, the red flags and the agent's request are built from the recording alone and never read that column (it is deliberately not part of `session_metrics.raw`, which the agent receives). There is no language model in the live loop: its cues are fixed sentences, and the wording of the form cues comes from the exercise guide (`live_cue` in [backend/app/content.py](../backend/app/content.py)).
- **Red flags cannot be suppressed by the model.** The backend raises a red flag when the peak angle is above the ceiling set in the plan, or when it dropped by 15 degrees or more against the average of up to three recent sessions. The agent adds pain of 7 or more. The stored result uses `escalate = agent.escalate OR red_flags` ([backend/app/services/pipeline.py](../backend/app/services/pipeline.py)).
- **Each account sees only its own data.** Every data endpoint depends on the signed-in account ([backend/app/api/deps.py](../backend/app/api/deps.py)). A patient reads their own records. A PT reads only patients linked to them. Any other patient id answers 404.
- **The system degrades instead of failing.** If Gemini, the literature search or the ranking service fails, the agent falls back (template, vector order) and lists the failure in `service_issues`. The session page shows it to the patient.

## 3. Technical architecture on Google Cloud

Everything runs in one GCP project, `arctrac-team`, in the region `us-central1`.
Project, region and resource names are set in [deploy/config.sh](../deploy/config.sh).
The organisation allows resources in US locations only, so the secrets are stored in `us-central1` and Cloud Build runs in `us-central1`.

### 3.1 Component diagram

Solid arrows are calls on the request path or data access. Dotted arrows are configuration, images, logs and optional connections. The number on each arrow is its row in [section 3.3](#33-connections-and-authentication).

```mermaid
flowchart TB
    user["Browser<br/>patient or physical therapist"]
    dev["Developer laptop<br/>gcloud and the deploy scripts"]
    epmc["Europe PMC<br/>public REST API"]
    smtp["SMTP server<br/>not configured in the cloud"]
    wb["Weights and Biases<br/>training metrics only"]

    subgraph gcp["Google Cloud project arctrac-team, region us-central1"]
        subgraph svc["Cloud Run services"]
            fe["arctrac-frontend, PUBLIC<br/>Starlette gateway + React build"]
            be["arctrac-backend, private<br/>FastAPI /api/v1"]
            cv["arctrac-cv, private<br/>MediaPipe pose analysis"]
            ag["arctrac-agent, private<br/>retrieval, recommendation, chat"]
        end
        subgraph jobs["Cloud Run jobs"]
            seed["arctrac-seed<br/>tables and demo data"]
            lit["arctrac-literature-sync<br/>chunk and embed the sources"]
        end
        sql[("Cloud SQL arctrac-db<br/>Postgres 16 + pgvector")]
        gcs[("Cloud Storage arctrac-team-app<br/>videos/ and literature/")]
        sm["Secret Manager<br/>database URL, access code,<br/>optional demo password"]
        subgraph vx["Vertex AI"]
            gem["Gemini<br/>global endpoint"]
            emb["gemini-embedding-001<br/>us-central1"]
            rank["Ranking API<br/>semantic-ranker-default-005"]
        end
        ar["Artifact Registry<br/>repository arctrac"]
        cb["Cloud Build<br/>deploy/cloudbuild.yaml"]
        obs["Cloud Logging, Cloud Monitoring,<br/>Error Reporting"]
        uptime["Uptime check<br/>arctrac-app-health"]
        subgraph train["Offline training, not on the request path"]
            vjob["Vertex AI custom job<br/>YOLO26n-pose fine-tune, 1 T4 GPU"]
            trainstore[("Buckets arctrac-team-dvc<br/>and arctrac-team-vertex")]
        end
    end

    user -->|"1 HTTPS"| fe
    fe -->|"2 HTTPS + ID token"| be
    be -->|"3 HTTPS + ID token"| cv
    be -->|"4 HTTPS + ID token"| ag
    be -->|"5 SQL"| sql
    ag -->|"5 SQL"| sql
    seed -->|"5 SQL"| sql
    lit -->|"5 SQL"| sql
    be -->|"6 volume mount"| gcs
    lit -->|"7 read-only mount"| gcs
    ag -->|"8 generate"| gem
    ag -->|"8 embed"| emb
    lit -->|"8 embed"| emb
    ag -->|"9 rank"| rank
    sm -.->|"10 secrets"| fe
    sm -.->|"10 secrets"| be
    sm -.->|"10 secrets"| ag
    sm -.->|"10 secrets"| jobs
    be -->|"11 HTTPS"| epmc
    be -.->|"12 SMTP"| smtp
    uptime -->|"13 GET /gateway/health"| fe
    dev -->|"14 builds submit"| cb
    cb -->|"15 push images"| ar
    ar -.->|"16 image pull"| svc
    ar -.->|"16 image pull"| jobs
    dev -->|"17 run deploy"| svc
    dev -->|"17 deploy and execute"| jobs
    dev -->|"18 storage rsync"| gcs
    svc -.->|"19 logs and metrics"| obs
    jobs -.->|"19 logs"| obs
    ar -.->|"20 training image"| vjob
    vjob -->|"20 data in, weights out"| trainstore
    sm -.->|"20 tracking key"| vjob
    vjob -->|"20 metrics"| wb
```

### 3.2 Components

Images are stored in Artifact Registry as `us-central1-docker.pkg.dev/arctrac-team/arctrac/<name>:<tag>`. The tag is the short git commit, with `-dirty` when there were uncommitted changes.
All settings in this table come from [deploy/deploy.sh](../deploy/deploy.sh), [deploy/setup.sh](../deploy/setup.sh) and [deploy/monitoring.sh](../deploy/monitoring.sh).
No service sets a minimum instance count, so each one scales to zero when idle. The configuration column gives names only.

| Component | What it runs | Image or product | Access | CPU, memory, scaling | Configuration |
|---|---|---|---|---|---|
| `arctrac-frontend` (Cloud Run service) | The gateway [frontend/gateway/app.py](../frontend/gateway/app.py) under uvicorn on port 80. It serves the built React app from `/app/dist`, shows the access-code page and forwards `/api/*` to the backend. | `frontend:<tag>`, built in two stages: `node:22-alpine` builds the app, `python:3.12-slim` runs the gateway ([frontend/Dockerfile](../frontend/Dockerfile)) | Public (`--allow-unauthenticated`), behind the access code | 1 vCPU, 512 MiB, 0 to 3 instances, request timeout 300 s | Variables `BACKEND_URL`, `SERVICE_AUTH=true`, and `STATIC_DIR` from the image. Secret `ACCESS_CODE` from `arctrac-access-code`. |
| `arctrac-backend` (Cloud Run service) | FastAPI under uvicorn on port 8000 ([backend/app/main.py](../backend/app/main.py)): the `/api/v1` API, accounts, scoring, and the analysis of each upload in a background task. | `backend:<tag>` ([backend/Dockerfile](../backend/Dockerfile)) | Private (`--no-allow-unauthenticated`) | 1 vCPU, 1 GiB, 0 to 3 instances, request timeout 300 s, second-generation execution environment, CPU always allocated (`--no-cpu-throttling`) | Variables `ARCTRAC_CV_SERVICE_URL`, `ARCTRAC_AGENT_SERVICE_URL`, `ARCTRAC_SERVICE_AUTH=true`, `ARCTRAC_VIDEO_DIR=/data/videos`. Secret `ARCTRAC_DATABASE_URL` from `arctrac-database-url`. Cloud SQL instance attached. Cloud Storage volume `videos` (bucket folder `videos/`) mounted at `/data/videos`. Not set by the script, so at their defaults: `ARCTRAC_REGISTRATION_OPEN` (open), `ARCTRAC_NEWS_ENABLED` (on), `ARCTRAC_SMTP_*` (empty), `ARCTRAC_SEED_ON_START` (off) ([backend/app/core/config.py](../backend/app/core/config.py)). |
| `arctrac-cv` (Cloud Run service) | FastAPI under uvicorn on port 8001 ([services/cv-pipeline/app/main.py](../services/cv-pipeline/app/main.py)): `POST /analyze`. Stateless. Runs on CPU. | `cv:<tag>`, `python:3.12-slim` with the MediaPipe Pose Landmarker "full" model file baked in ([services/cv-pipeline/Dockerfile](../services/cv-pipeline/Dockerfile)) | Private | 2 vCPU, 2 GiB, 2 concurrent requests per instance, 0 to 3 instances, request timeout 300 s | Nothing set at deploy. `ARCTRAC_POSE_MODEL` comes from the image. |
| `arctrac-agent` (Cloud Run service) | FastAPI under uvicorn on port 8002 ([services/agent/app/main.py](../services/agent/app/main.py)): `POST /recommend` and `POST /chat`. | `agent:<tag>` ([services/agent/Dockerfile](../services/agent/Dockerfile)) | Private | 1 vCPU, 1 GiB, 0 to 3 instances, request timeout 300 s | Variables `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION=global`, `ARCTRAC_GEMINI_MODEL`, `ARCTRAC_RERANK=1`, `ARCTRAC_LITERATURE_SYNC=0`. Secret `ARCTRAC_DATABASE_URL`. Cloud SQL instance attached. No key file. |
| `arctrac-seed` (Cloud Run job) | `python -m app.seed` ([backend/app/seed.py](../backend/app/seed.py)): enables pgvector, creates the tables, the demo patient and plan, and the demo sign-ins when a password is supplied. Safe to rerun. | `backend:<tag>` | Not reachable. Run by the deploy script. | Default job resources, no retries, task timeout 300 s | Secret `ARCTRAC_DATABASE_URL`. Optional secret `ARCTRAC_DEMO_PASSWORD`, from the secret named by `DEMO_SECRET`. Cloud SQL instance attached. |
| `arctrac-literature-sync` (Cloud Run job) | `python -m app.sync /data/literature` ([services/agent/app/sync.py](../services/agent/app/sync.py)): makes the literature index match the sources. | `agent:<tag>` | Not reachable. Run by the deploy script. | 1 GiB, no retries, task timeout 1800 s | Same variables as `arctrac-agent`. Secret `ARCTRAC_DATABASE_URL`. Cloud SQL instance attached. Cloud Storage volume `literature` (bucket folder `literature/`) mounted read-only at `/data/literature`. |
| `arctrac-db` (Cloud SQL) | Database `arctrac`, user `arctrac`. The application enables the `vector` extension. | PostgreSQL 16, Enterprise edition, tier `db-f1-micro` | Reached only through the Cloud SQL connection that Cloud Run mounts. The scripts configure no authorised networks. | Shared-core tier, 10 GB SSD, one zone, no backups | Connection name `arctrac-team:us-central1:arctrac-db`. The password is generated by `setup.sh` and exists only inside the secret `arctrac-database-url`. |
| `arctrac-team-app` (Cloud Storage bucket) | `videos/`: the uploaded recordings. `literature/`: a copy of [data/literature](../data/literature). | Cloud Storage, region `us-central1` | Private: uniform bucket-level access, public access prevention | Managed | Bucket name in `deploy/config.sh` (`BUCKET`). |
| Secret Manager | `arctrac-database-url` (the SQLAlchemy URL with the database password), `arctrac-access-code` (the shared code, chosen by a person), an optional demo password secret, and `wandb-api-key` for training. | Secret Manager. The application's secrets are replicated in `us-central1` only. | Read by the runtime service account. The training key is read by the training job only. | Managed | Secret names in `deploy/config.sh` (`DB_SECRET`, `ACCESS_SECRET`, `DEMO_SECRET`) and in `params.yaml` (`vertex.secret`). |
| Vertex AI | Gemini writes the recommendation and chat drafts. `gemini-embedding-001` embeds chunks and queries (truncated to 384 dimensions). The Ranking API reorders search results. | Gemini model `gemini-3.5-flash` at location `global`. Embeddings at `us-central1`. Ranking model `semantic-ranker-default-005` through the Discovery Engine API. | Called as the runtime service account | Managed, pay per call | Model names: `GEMINI_MODEL` in `deploy/config.sh`, defaults in [services/agent/app/llm.py](../services/agent/app/llm.py). |
| Artifact Registry | Docker repository `arctrac`: the images `backend`, `cv`, `agent`, `frontend`, and the training image `uco-finetune`. | Artifact Registry, `us-central1` | Private | Managed | `REPO` in `deploy/config.sh`. |
| Cloud Build | Builds the four images in parallel and pushes them ([deploy/cloudbuild.yaml](../deploy/cloudbuild.yaml)). Also builds the training image. | Cloud Build, regional (`us-central1`) | Started by a developer | Machine type `E2_HIGHCPU_8`, timeout 1800 s | Substitutions `_REGISTRY` and `_TAG`. |
| Cloud Logging, Cloud Monitoring, Error Reporting | Container output and request logs of every service and job, Cloud Run metrics, grouped Python tracebacks. | Google Cloud Observability | Project members | Managed | None. |
| `arctrac-app-health` (uptime check) | Calls `GET /gateway/health` on the frontend over HTTPS every 5 minutes, with a 10 s timeout. | Cloud Monitoring uptime check | Calls the public URL | Managed | Created by [deploy/monitoring.sh](../deploy/monitoring.sh). An alert on failures is added by hand in the console. |
| Offline training | A Vertex AI custom job fine-tunes YOLO26n-pose on one T4 GPU (`n1-standard-8`). It is not part of serving. | Image `uco-finetune:<source hash>`. Buckets `arctrac-team-dvc` (datasets and model files, tracked with DVC) and `arctrac-team-vertex` (job outputs). | Private | One machine with one GPU per job, timeout 6 hours | Block `vertex` in [params.yaml](../params.yaml). Details in the [README](../README.md) and [services/cv-pipeline/vertex/README.md](../services/cv-pipeline/vertex/README.md). |

### 3.3 Connections and authentication

Three checks protect a request on its way in:

1. **The access code** at the gateway. It is one shared code. It only decides who may load the app at all.
2. **The session cookie** `arctrac_session` at the backend. It identifies the signed-in account.
3. **Cloud Run ID tokens** between services. Only the gateway can call the backend, and only the backend can call the CV and agent services.

| # | From, to | Protocol | How the caller is authenticated |
|---|---|---|---|
| 1 | Browser to `arctrac-frontend` | HTTPS on the service's `run.app` URL. Static files, `/access`, `/api/*`. | The access code. A browser posts it once on the code page and receives the cookie `arctrac_access`: an HMAC-SHA256 derived from the code, never the code itself, HttpOnly, SameSite=Lax, Secure over HTTPS, valid 30 days. A script sends the code in the header `X-Access-Code`. Without either, a page request gets the code page and an API call gets 401. API calls also carry the session cookie (row 2). |
| 2 | `arctrac-frontend` to `arctrac-backend` | HTTPS. The gateway streams the request body and the response (video uploads pass through). Client timeout 300 s. | Cloud Run IAM. The gateway adds `Authorization: Bearer <ID token>`. It fetches the token from the metadata server for its own service account, with the backend's root URL as audience, and reuses it for 50 minutes. Cloud Run rejects calls without a valid token from an account allowed to invoke the backend. The gateway removes the access cookie, the `X-Access-Code` header and any incoming `Authorization` header. Of the browser's cookies it forwards only `arctrac_session`. The backend hashes that token with SHA-256 and looks it up in `auth_sessions`. |
| 3 | `arctrac-backend` to `arctrac-cv` | HTTPS, `POST /analyze`, multipart (video, exercise, and `target_rom_deg` when the patient has a plan for the exercise: it sizes the movement that counts as a repetition). Client timeout 120 s. | Cloud Run IAM ID token with the CV service's URL as audience, fetched the same way ([backend/app/services/clients.py](../backend/app/services/clients.py), enabled by `ARCTRAC_SERVICE_AUTH=true`). |
| 4 | `arctrac-backend` to `arctrac-agent` | HTTPS, `POST /recommend` and `POST /chat`, JSON. Client timeout 120 s. | Cloud Run IAM ID token with the agent's URL as audience. |
| 5 | Backend, agent and both jobs to Cloud SQL | PostgreSQL protocol over the Unix socket `/cloudsql/arctrac-team:us-central1:arctrac-db`, which Cloud Run mounts for `--add-cloudsql-instances`. SQLAlchemy with psycopg 3. | Two layers. The connection itself is authorised by IAM for the runtime service account. Inside it, the database user and password from `ARCTRAC_DATABASE_URL`. |
| 6 | `arctrac-backend` to the bucket folder `videos/` | Cloud Storage volume mount. The code writes and deletes ordinary files under `/data/videos`. | The runtime service account. |
| 7 | `arctrac-literature-sync` to the bucket folder `literature/` | Cloud Storage volume mount, read-only, at `/data/literature`. | The runtime service account. |
| 8 | Agent and literature job to Gemini and the embedding model | HTTPS through the `google-genai` SDK in Vertex AI mode. Transient errors (408, 429, 5xx) are retried up to 3 times with backoff. | Application Default Credentials: the runtime service account, through the metadata server. No key file. |
| 9 | Agent to the Ranking API | HTTPS REST call to `discoveryengine.googleapis.com`. Timeout 15 s, same retry policy. | An OAuth access token for the runtime service account (Application Default Credentials, scope `cloud-platform`). |
| 10 | Secret Manager to the services and jobs | Cloud Run reads the `latest` version of each secret when an instance starts and passes it as an environment variable (`--set-secrets`). | The runtime service account needs `roles/secretmanager.secretAccessor`. A project owner grants it once. |
| 11 | `arctrac-backend` to Europe PMC | HTTPS `GET` on `www.ebi.ac.uk/europepmc/webservices/rest/search`. Timeout 20 s. One search per topic. | None. The API is public. No patient data is sent: the queries are fixed topic terms ([backend/app/services/news.py](../backend/app/services/news.py)). |
| 12 | `arctrac-backend` to an SMTP server | SMTP with optional STARTTLS or implicit TLS. Timeout 15 s. | Optional user name and password (`ARCTRAC_SMTP_USER`, `ARCTRAC_SMTP_PASSWORD`). No SMTP server is configured in the cloud, so "Send report to my PT" answers 503 there. |
| 13 | Uptime check to `arctrac-frontend` | HTTPS `GET /gateway/health`. | None. This one path needs no access code. It answers from the gateway without calling the backend, so the check does not keep the backend running. |
| 14 | Developer to Cloud Build | `gcloud builds submit` uploads the build contexts. [.gcloudignore](../.gcloudignore) keeps data, docs and secrets out of the upload. | The developer's Google account, with the Editor role on the project. |
| 15 | Cloud Build to Artifact Registry | Docker push of the four images. | The build's service account. The script passes none, so the project's default is used. |
| 16 | Cloud Run to Artifact Registry | Cloud Run pulls the image named in each service revision and each job. | Handled by Cloud Run inside the project. |
| 17 | Developer to Cloud Run | `gcloud run deploy`, `gcloud run jobs deploy`, `gcloud run jobs execute`. | The developer's Google account. Making the frontend public also needs `roles/run.admin`. |
| 18 | Developer to the bucket folder `literature/` | `gcloud storage rsync` from `data/literature`, deleting objects that are no longer in the repository. | The developer's Google account. |
| 19 | Services and jobs to Cloud Logging and Monitoring | Cloud Run collects stdout, stderr, one request log entry per request, and resource metrics. | Handled by Cloud Run. |
| 20 | Training path | A developer runs `make finetune-yolo`. Cloud Build builds the training image. The Vertex AI job pulls the training data and base weights from the DVC bucket, reads the tracking key from Secret Manager, sends numbers and tables (no video frames) to Weights & Biases, and writes weights and metrics to `arctrac-team-vertex`. | Two dedicated service accounts named in `params.yaml`: `arctrac-vertex-train` for the job and `arctrac-build` for the image build. |

### 3.4 Identities and permissions

| Identity | Used by | What it is allowed to do |
|---|---|---|
| The project's default compute service account (`runtime_sa` in `deploy/config.sh`) | All four services and both jobs (`--service-account`) | According to `deploy/config.sh` it holds the Editor role on the project. That covers the Cloud SQL connection, the bucket, Vertex AI and invoking the private services. `roles/secretmanager.secretAccessor` is granted on top, because Editor cannot read secret values. |
| `allUsers` with `roles/run.invoker` | `arctrac-frontend` only | Anyone can reach the gateway. The access code is checked there. |
| A deployer's Google account | `deploy/setup.sh`, `deploy/deploy.sh`, `deploy/monitoring.sh` | Editor on the project, plus `roles/run.admin` to make the frontend public. |
| `arctrac-vertex-train`, `arctrac-build` | The training job and its image build | Named in `params.yaml`. Used only for training. |
| A signed-in account (row in `users`) | A patient or a PT in the browser | Decided in the backend: `current_patient`, `current_therapist` and `linked_patient` in [backend/app/api/deps.py](../backend/app/api/deps.py) and [backend/app/api/therapist.py](../backend/app/api/therapist.py). |

Account security in the backend ([backend/app/core/security.py](../backend/app/core/security.py), [backend/app/api/auth.py](../backend/app/api/auth.py)):

- Passwords are stored as scrypt hashes with a random salt per password.
- A sign-in creates a random token. The browser holds it in the cookie `arctrac_session` (HttpOnly, SameSite=Lax, Secure over HTTPS, 14 days). The database stores only the SHA-256 of the token and an expiry time.
- Signing out deletes the row. Changing the password deletes every other sign-in of that account.
- A sign-in with an unknown username takes as long as one with a wrong password, and both give the same answer.

### 3.5 API behind the gateway

All routes are under `/api/v1` ([backend/app/api/](../backend/app/api)). The React app calls them through [frontend/src/api/client.ts](../frontend/src/api/client.ts) with same-origin `fetch`, so the browser sends the cookies itself.

| Routes | Who may call | Purpose |
|---|---|---|
| `GET /health` | Anyone past the gateway | Liveness of the backend |
| `POST /auth/register`, `POST /auth/login`, `POST /auth/logout` | Anyone past the gateway | Create an account, sign in, sign out |
| `GET /auth/me`, `POST /auth/password` | Any signed-in account | The current account, change password |
| `GET` and `PATCH /patients/me`, `PATCH /patients/me/pt-contact`, `POST` and `DELETE /patients/me/therapist` | Patient | Profile, the PT's e-mail address, link or unlink a therapist |
| `GET /patients/me/plan`, `PUT` and `DELETE /patients/me/plan/{exercise}` | Patient | Exercise targets. Changes are refused (403) once a therapist is linked. |
| `GET` and `POST /health-updates`, `GET /adherence` | Patient | Pain check-ins, adherence |
| `POST /sessions`, `GET /sessions`, `GET` and `DELETE /sessions/{id}`, `GET /progress`, `POST /sessions/{id}/forward` | Patient | Upload, list, read, delete, progress series, e-mail the report |
| `GET`, `POST` and `DELETE /chat/messages` | Patient | The conversation with the assistant |
| `GET /guide/exercises`, `GET /guide/roadmap`, `GET /resources/handbooks`, `GET /resources/library`, `GET /news` | Any signed-in account | Guide, roadmap, handbooks, source library, research feed |
| `GET /therapist/patients`, `GET /therapist/patients/{id}`, `.../progress`, `.../sessions/{sid}`, `PUT` and `DELETE .../plan/{exercise}` | Therapist, linked patients only | The PT portal |

The private services expose `GET /health` and `POST /analyze` (CV), and `GET /health`, `POST /recommend` and `POST /chat` (agent).
The gateway itself answers `GET /gateway/health`, `/access` and `/access/logout`.

### 3.6 Request flows

In every flow the gateway step is the same: it checks the access cookie, adds the ID token, forwards the `arctrac_session` cookie and streams the answer back.

#### Sign-in

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant GW as Frontend gateway
    participant MD as Metadata server
    participant BE as Backend
    participant DB as Cloud SQL

    B->>GW: GET / (no access cookie yet)
    GW-->>B: 401 with the access-code page
    B->>GW: POST /access (form field code)
    GW-->>B: 303 redirect, Set-Cookie arctrac_access (HMAC of the code)
    B->>GW: GET /
    GW-->>B: index.html and the React bundle
    B->>GW: GET /api/v1/auth/me
    GW->>MD: GET identity token (audience is the backend URL)
    MD-->>GW: ID token (reused for 50 minutes)
    GW->>BE: GET /api/v1/auth/me with Authorization Bearer ID token
    BE-->>GW: 401 Sign in to continue
    GW-->>B: 401 (the app shows the sign-in page)
    B->>GW: POST /api/v1/auth/login {username, password}
    GW->>BE: same request, ID token added, access cookie removed
    BE->>DB: SELECT the user by username
    BE->>BE: verify the scrypt hash
    BE->>DB: INSERT auth_sessions (SHA-256 of a new random token, expiry)
    BE-->>GW: 200 account, Set-Cookie arctrac_session
    GW-->>B: 200 account, Set-Cookie passed through unchanged
    Note over B,BE: Later API calls carry both cookies. The gateway forwards only arctrac_session.
```

#### Upload, pose analysis, scoring and recommendation

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant GW as Frontend gateway
    participant BE as Backend
    participant GCS as Cloud Storage
    participant DB as Cloud SQL
    participant CV as CV service
    participant AG as Agent
    participant VX as Vertex AI

    B->>GW: POST /api/v1/sessions (multipart with exercise and video)
    GW->>BE: streamed body, ID token, arctrac_session cookie
    BE->>DB: resolve the session cookie, check that targets exist
    BE->>GCS: write videos/{patient id}/{uuid}.mp4 through the mounted volume
    BE->>DB: INSERT sessions (status queued)
    BE-->>GW: 202 with the session
    GW-->>B: 202 with the session
    Note over BE: Background task process_session. The CPU stays allocated after the response.
    BE->>DB: status = processing
    BE->>CV: POST /analyze (video, exercise, plan target) with ID token
    CV->>CV: MediaPipe pose, angles, repetitions, quality score, movement checks
    CV-->>BE: metrics
    BE->>DB: read the targets and the earlier sessions
    BE->>BE: quality gate, recovery score, red flags
    BE->>DB: INSERT session_metrics
    alt quality score below 0.6
        BE->>DB: status = needs_retake
    else quality gate passed
        BE->>AG: POST /recommend (patient, plan, metrics, history, check-ins) with ID token
        alt pain of 7 or more, or a red flag from the backend
            AG->>AG: fixed text telling the patient to contact the PT, no model call
        else no hard rule applies
            AG->>DB: movement cards for the flagged checks (exact lookup)
            AG->>VX: embed the search query
            AG->>DB: nearest chunks by cosine distance, filtered by phase
            AG->>VX: rerank the candidates
            AG->>VX: Gemini draft as JSON
            AG->>AG: verifier, up to 3 rounds, then the template
        end
        AG-->>BE: summary, body, citations, escalate, provenance, service_issues
        BE->>BE: escalate = agent.escalate OR red flags
        BE->>DB: INSERT recommendations, status = complete
    end
    loop every 2 s while the status is queued or processing
        B->>GW: GET /api/v1/sessions/{id}
        GW->>BE: forwarded
        BE-->>GW: session, metrics, recommendation
        GW-->>B: session, metrics, recommendation
    end
```

If any step raises an error, the session is stored with status `failed` and the error text.

#### A chat question

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant GW as Frontend gateway
    participant BE as Backend
    participant DB as Cloud SQL
    participant AG as Agent
    participant VX as Vertex AI

    B->>GW: POST /api/v1/chat/messages {content}
    GW->>BE: forwarded with ID token and arctrac_session cookie
    BE->>DB: read the last 10 messages, the targets, 5 recent sessions, 3 recent check-ins
    BE->>AG: POST /chat with ID token
    AG->>VX: embed the question
    AG->>DB: nearest literature chunks, filtered by phase
    AG->>VX: rerank the candidates
    AG->>VX: Gemini draft as JSON
    AG->>AG: check citations, numbers and any escalation quote, at most 2 rounds
    alt a draft passes the checks
        AG-->>BE: answer with citations
    else Gemini is unavailable or no draft passes
        AG-->>BE: the best passages quoted with their sources, after a keyword screen for red flags
    end
    BE->>DB: INSERT chat_messages (the question and the answer)
    BE-->>GW: 201 with both messages
    GW-->>B: 201 with both messages
    Note over BE,AG: If the agent cannot be reached, the backend answers 502 and stores nothing.
```

#### The news refresh

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant GW as Frontend gateway
    participant BE as Backend
    participant DB as Cloud SQL
    participant EP as Europe PMC

    B->>GW: GET /api/v1/news
    GW->>BE: forwarded with ID token and arctrac_session cookie
    BE->>DB: SELECT news_items, newest first, and the last fetch time
    BE-->>GW: 200 with the stored items and refreshing true or false
    GW-->>B: 200 with the stored items
    opt stored items older than 24 hours and no attempt in the last 15 minutes
        Note over BE: Background task after the response, one refresh at a time per instance
        loop one search per topic, 5 topics in parallel threads
            BE->>EP: GET /europepmc/webservices/rest/search
            EP-->>BE: up to 12 recent articles
        end
        BE->>DB: insert or update news_items by (source, external_id)
    end
    loop every 4 s, at most 30 times, while a refresh is running
        B->>GW: GET /api/v1/news
        GW-->>B: items, until the fetch time changes
    end
```

The page never waits for Europe PMC. If Europe PMC cannot be reached, the stored articles are still shown.

#### Therapist review

A PT signs in the same way (flow 1). The PT portal then makes plain reads through the gateway: `GET /therapist/patients`, a patient's detail, progress and sessions. Setting targets is one `PUT /therapist/patients/{id}/plan/{exercise}`. No other service is called.

### 3.7 Where data lives

#### Database tables

One Cloud SQL database holds every table. The backend owns the schema ([backend/app/core/db.py](../backend/app/core/db.py)): on start, and in the seed job, it enables the `vector` extension, creates missing tables and adds missing columns with idempotent statements. There is no migration tool.

| Table | Model file | Holds | Written by |
|---|---|---|---|
| `users` | [account.py](../backend/app/models/account.py) | Username (unique, lowercase), scrypt password hash, role (`patient` or `therapist`), display name, link code (therapists only) | Backend (register, seed) |
| `auth_sessions` | [account.py](../backend/app/models/account.py) | One row per sign-in: user, SHA-256 of the cookie token, expiry | Backend (sign in, sign out) |
| `patients` | [patient.py](../backend/app/models/patient.py) | Display name, free-text medical history, the PT's e-mail address, the owning account (`user_id`), the linked therapist (`therapist_id`), surgery date, affected side, weekly goal | Backend |
| `exercise_plans` | [patient.py](../backend/app/models/patient.py) | Per patient and exercise: phase, target angle, target repetitions, ceiling angle, and who entered them (`therapist`, `patient`, or empty for seeded data) | Backend (patient or PT) |
| `health_updates` | [patient.py](../backend/app/models/patient.py) | Check-ins: pain score from 0 to 10, notes, time | Backend |
| `sessions` | [session.py](../backend/app/models/session.py) | One recording: exercise, path of the video file, status (`queued`, `processing`, `needs_retake`, `complete`, `failed`), error text, upload time, recording time and its source, and `live_summary` (JSON, null unless the recording was made with live coaching: what the browser counted, validated against `LiveSummary` in [schemas.py](../backend/app/schemas.py) on upload) | Backend |
| `session_metrics` | [session.py](../backend/app/models/session.py) | Peak and mean angle, repetitions, quality score, recovery score, and a JSON column `raw`: angle series, quality issues, movement checks, red flags, model versions, service issues, provenance of the analysis, e-mail receipt | Backend (analysis) |
| `recommendations` | [session.py](../backend/app/models/session.py) | Summary, body, citations (JSON), escalation flag and reason, time the report was e-mailed | Backend (analysis) |
| `chat_messages` | [chat.py](../backend/app/models/chat.py) | Per patient: role (`user` or `assistant`), text, citations, escalation flag, model version and service issues | Backend (chat) |
| `news_items` | [news.py](../backend/app/models/news.py) | Articles from Europe PMC: topic, title, journal, authors, date, abstract, link, open-access flag. Unique per source and external id. | Backend (news refresh) |
| `literature_chunks` | [literature.py](../backend/app/models/literature.py) | The literature index: chunk text, a `vector(384)` embedding, source id, title, section, and tags (protocol phase, intervention type, evidence level, year). Unique per source and chunk index. | Agent (literature sync) only |
| `literature_sources` | [literature.py](../backend/app/models/literature.py) | Sync state per source: content hash, tag hash, chunker version, embedder, chunk count | Agent (literature sync) only |

Deleting a session deletes its metrics, its recommendation and its video file.

#### The literature index

- **Sources** are files in git under [data/literature](../data/literature): guideline and protocol PDFs with their tags in `sources.csv`, 19 open-access papers as markdown under `pmc/` (collected from Europe PMC with [services/agent/app/fetch_pmc.py](../services/agent/app/fetch_pmc.py)), and five movement cards written by the team.
- **In the cloud**, `deploy/deploy.sh` copies the folder to `gs://arctrac-team-app/literature`. The job `arctrac-literature-sync` mounts it, chunks each source ([services/agent/app/ingest.py](../services/agent/app/ingest.py)), embeds each chunk with `gemini-embedding-001` and writes `literature_chunks`. Fingerprints in `literature_sources` let it skip unchanged sources. A Postgres advisory lock stops two syncs from running at once.
- **Search** ([services/agent/app/rag.py](../services/agent/app/rag.py)) embeds the query, takes the nearest chunks by cosine distance in pgvector, reorders at least 20 candidates with the Ranking API, and keeps at most two chunks per source. It is an exact scan with no approximate index. The README reports 37 sources and 1,263 chunks at the last retrieval evaluation.
- **Movement cards** are never returned by similarity search. The agent fetches them by exact id for the movement checks the CV service flagged.

#### Uploaded videos

- The backend writes each upload to `<ARCTRAC_VIDEO_DIR>/<patient id>/<random uuid><extension>`. In the cloud this is `gs://arctrac-team-app/videos/...` through the volume mount, so the backend needs no storage client. The path is stored in `sessions.video_path`.
- For analysis the backend sends the file to the CV service over HTTPS. The CV service keeps it in a temporary file for the duration of the call and deletes it.
- No endpoint serves a stored video back to a browser. A PT sees the measurements, not the recording.
- Each analysis stores the SHA-256 and size of the video, the exact request sent to the agent and the retrieved passages in `session_metrics.raw.provenance` ([DATA_VERSIONING.md](DATA_VERSIONING.md#per-session-provenance)).

#### Model weights

| Model | Where the weights are | Used by |
|---|---|---|
| MediaPipe Pose Landmarker "full" (release 1, float16) | Downloaded from Google's public model bucket when the CV image is built, and stored inside the image under `/models/` | `arctrac-cv`, every analysis |
| Gemini, `gemini-embedding-001`, `semantic-ranker-default-005` | Hosted by Vertex AI. ArcTrac stores only the model names. | `arctrac-agent`, `arctrac-literature-sync` |
| YOLO26n-pose fine-tuned on UCO shoulder flexion | Written by the Vertex AI job to `gs://arctrac-team-vertex/runs/<run>/`, downloaded to `models/finetuned/` and tracked with DVC in `gs://arctrac-team-dvc/dvc` | Evaluation only. It is not deployed (see the [README](../README.md), section "Reproduce the training run"). |
| Pretrained pose models used for comparison | DVC pointers under [models/](../models), bytes in the DVC bucket | Offline evaluation only |

### 3.8 Logs and monitoring

- Every container writes to stdout and stderr, which Cloud Run sends to Cloud Logging, together with one request log entry per request.
- The backend logs each failed analysis with its traceback. The CV service logs one line per analysis. The agent logs retrieval failures, requests for more evidence, verifier rejections, ranking retries and fallbacks.
- Cloud Run metrics show request counts, latency, instance counts, CPU and memory. Error Reporting groups Python tracebacks.
- The uptime check calls `/gateway/health` every 5 minutes. `GET /gateway/health?deep=1` also checks that the backend answers. The uptime check does not use it. It is for manual checks and for the frontend health check in the local docker compose stack.

Queries and commands are in [DEPLOYMENT.md](DEPLOYMENT.md#monitoring-and-logs).

### 3.9 Design decisions

- **One public service.** Only the gateway is reachable from the internet. It replaced nginx in the frontend container because checking the access code and attaching an ID token need code.
- **CV and agent as separate services.** The CV image carries MediaPipe and OpenCV and needs more CPU and memory. The agent carries the Google Gen AI SDK and PDF parsing. The backend stays small, starts fast, and each service scales on its own.
- **pgvector instead of a separate vector database.** One database, one connection path, and the search can filter on tags (protocol phase) in SQL.
- **Scores and red flags outside the language model.** Numbers and escalation rules are computed in code, so they are testable and the model cannot change them.
- **Live coaching runs in the browser.** Feedback during a movement has to arrive within a fraction of a second, which a round trip to the CV service cannot give, and tracking on the device means no video is streamed. The cost is a second implementation of the angle, repetition and form rules ([frontend/src/live/](../frontend/src/live), mirroring `services/cv-pipeline`), so its numbers are treated as estimates: the recording is measured again on the server before anything is scored.
- **The pose model is fetched at build time and cached by content.** `npm run build` copies the MediaPipe runtime from `node_modules` and downloads the model (9 MB, SHA-256 checked) into the static files ([frontend/scripts/pose-assets.mjs](../frontend/scripts/pose-assets.mjs)), so the app loads them from its own origin. The gateway serves them with `Cache-Control: no-cache` and an ETag made from the file's content: a browser downloads the 24 MB once and gets a 304 afterwards, also after a release that did not change them. Files under `/assets/` have a content hash in their name and are cached for a year.
- **A background task, not a queue.** `POST /sessions` answers 202 and the analysis runs in the same backend instance. This is why the backend keeps its CPU allocated. The function takes only a session id, so it can move to a queue worker later without changing the API.
- **The uptime check stops at the gateway.** A check that reached the backend every 5 minutes would keep an always-allocated instance running and billed.
- **Videos through a volume mount.** The backend writes ordinary files, so the same code runs on a Docker volume and on Cloud Storage.
- **Offline fallbacks.** Without GCP the agent uses a template and a local hash embedder, so the whole stack runs on a laptop with no credentials.

## 4. Build and release

### 4.1 One-time setup

[deploy/setup.sh](../deploy/setup.sh) is safe to rerun. It enables the APIs (Cloud Run, Cloud SQL Admin, Artifact Registry, Cloud Build, Secret Manager, Vertex AI, Discovery Engine, Logging, Monitoring), creates the Artifact Registry repository, the bucket, the Cloud SQL instance, the database and its user, and stores the database URL in Secret Manager.
A person creates the access-code secret by hand, and a project owner makes the two IAM grants the script prints.
[deploy/monitoring.sh](../deploy/monitoring.sh) creates the uptime check once.

### 4.2 Release

A release is one command, `bash deploy/deploy.sh`, run from a developer's machine. It does the following, in this order:

1. **Build.** `gcloud builds submit` runs [deploy/cloudbuild.yaml](../deploy/cloudbuild.yaml) in `us-central1`. Four `docker build` steps run in parallel, one per build context: `backend`, `services/cv-pipeline`, `services/agent`, `frontend`. A fifth step starts the frontend image, imports the gateway and checks that the built `index.html` is there, so a broken image fails the build and not the deploy. Cloud Build pushes the four images to Artifact Registry.
2. **Literature sources.** `gcloud storage rsync` copies `data/literature` to the bucket.
3. **CV and agent services** are deployed first, because the backend needs their URLs.
4. **Backend** is deployed with those URLs. The Cloud Storage volume is added on the first deploy only.
5. **Jobs.** `arctrac-seed` and `arctrac-literature-sync` are deployed with the new images and executed, each with `--wait`.
6. **Frontend** is deployed last with the backend's URL, so the public entry point opens on a seeded database and a filled index.

`SKIP_BUILD=1 TAG=<tag> bash deploy/deploy.sh` redeploys images that are already built.
Each deploy creates a new Cloud Run revision. A service is rolled back by sending traffic to an earlier revision ([DEPLOYMENT.md](DEPLOYMENT.md#redeploying)).

The training image follows a separate path: `make finetune-yolo` runs [services/cv-pipeline/eval/vertex_finetune.py](../services/cv-pipeline/eval/vertex_finetune.py), which has Cloud Build build `uco-finetune` and then submits the Vertex AI job.

### 4.3 Continuous integration

A GitHub Actions workflow, [.github/workflows/ci.yml](../.github/workflows/ci.yml), runs on every push and every pull request.
It lints and tests the four Python components (backend, agent, gateway, CV pipeline) with coverage, and it lints, type-checks, unit-tests and builds the React app.
A third job starts the whole stack with `docker compose up --build --wait` and runs the end-to-end tests in [e2e/](../e2e) in a real browser with Playwright.

The workflow needs no secrets and does not deploy. The workflow file is the reference for its jobs and settings.
The same checks have local commands in the [Makefile](../Makefile): `make test` (unit and integration tests of the four Python components and the frontend), `make coverage` (the same with coverage), `make lint` (ruff, oxlint and the TypeScript check) and `make e2e` (the Playwright tests against a stack started with `make up`). Two more keep live coaching and the CV service together: `make live-parity` rewrites the fixture both test suites read, and `make eval-live` writes [cv/live_agreement.md](cv/live_agreement.md) (it needs the cached REHAB24-6 poses and Node, and is not run in CI).
Releasing to Google Cloud is the manual `deploy/deploy.sh` run described above.

## 5. Local development versus cloud

`docker compose up --build --wait` (or `make up`) starts the same four images, built from the same Dockerfiles, plus a Postgres container and a mail catcher ([docker-compose.yml](../docker-compose.yml)). Only configuration differs.
Every setting in the compose file has a default, so no `.env` file is needed. The database and the four application containers have health checks, so the command returns once the whole stack answers.

| Aspect | Local (`docker compose`) | Google Cloud |
|---|---|---|
| Entry point | `http://localhost:3000` (the frontend container's port 80) | The HTTPS URL of `arctrac-frontend` |
| Access code | Off. The gate is on only when `ARCTRAC_ACCESS_CODE` is set, for example in `.env`. | On. `ACCESS_CODE` comes from Secret Manager. |
| Calls between services | Plain HTTP on the compose network (`http://backend:8000`, `http://cv:8001`, `http://agent:8002`). No tokens: `SERVICE_AUTH` and `ARCTRAC_SERVICE_AUTH` are unset. | HTTPS with Cloud Run ID tokens |
| Which services are reachable | All of them, on `localhost` ports 3000, 8000, 8001, 8002 and 5432 | Only the frontend |
| Database | Container `pgvector/pgvector:pg16` with the volume `pgdata`. The URL is built from `POSTGRES_*`. | Cloud SQL through the mounted socket. The URL comes from Secret Manager. |
| Videos | Docker volume `videos` at `/data/videos` | Bucket folder `videos/` mounted at `/data/videos` |
| Literature index | `./data/literature` is mounted into the agent, which syncs the index in a background thread at start (`ARCTRAC_LITERATURE_SYNC=1`) | Bucket folder `literature/`, synced by the job. The agent's own sync is off (`ARCTRAC_LITERATURE_SYNC=0`). |
| Gemini, embeddings, ranking | Optional. With `GOOGLE_CLOUD_PROJECT` empty the agent writes template answers, uses a local hash embedder and skips ranking. With it set, a service-account key file is mounted from `./secrets`. | Always on, as the runtime service account, with no key file |
| E-mail to the PT | A Mailpit container catches the mail (`http://localhost:8025`) | Not configured, so the call answers 503 |
| Seed data | The backend runs the seed each time it starts (`ARCTRAC_SEED_ON_START`, which the compose file sets to `true`). `make seed` runs the same code by hand. | The job `arctrac-seed`. `ARCTRAC_SEED_ON_START` is not set, so the backend only creates missing tables and columns when it starts. |
| Demo sign-ins | Created by the seed when `ARCTRAC_DEMO_PASSWORD` is set | Created by the seed job when `DEMO_SECRET` names a secret at deploy time |
| Health checks | Compose health checks on the database, backend, CV, agent and frontend containers. The frontend check calls `/gateway/health?deep=1`, so it passes only when the backend answers too. | The uptime check on `/gateway/health` |
| Session cookie | Sent over HTTP, so without the Secure flag | Secure |
| Logs | `docker compose logs` | Cloud Logging |

For work on one service with hot reload, the Makefile has `dev-backend`, `dev-cv`, `dev-agent` and `dev-frontend`. The Vite dev server (port 5173) forwards `/api` to `localhost:8000` ([frontend/vite.config.ts](../frontend/vite.config.ts)).
The optional variables for local runs are listed in [.env.example](../.env.example).

## 6. Code organisation

| Path | What belongs there |
|---|---|
| [frontend/src/pages/](../frontend/src/pages) | One file per screen: `Login`, `Register`, `Dashboard`, `Record`, `Sessions`, `SessionDetail`, `Health`, `Chat`, `Guide`, `News`, `Handbook`, `Profile`. The PT portal is in `pages/pt/`: `Patients`, `PatientDetail`, `PatientSession`. |
| [frontend/src/live/](../frontend/src/live) | Live coaching without React: `pose.ts` (loads MediaPipe Pose in the browser), `frames.ts` (one callback per camera frame), `geometry.ts` (angles from landmarks), `tracker.ts` (set-up check, repetitions, the end of a set, which cue is due), `form.ts` (trunk lean, shoulder hiking, elbow, lowering speed, uneven repetitions; thresholds mirror `services/cv-pipeline`), `overlay.ts` (the drawing over the picture), `messages.ts` (cue wording), `announcer.ts` and `speech.ts` (voice), `reps.ts` (the CV service's repetition rule, applied to the frames of the set so far), `summary.ts` (the summary sent with a recording), `replay.ts` (runs stored landmarks through the tracker, for the agreement report). `parity.test.ts` holds the tracker to the CV service with [src/test/live-parity.json](../frontend/src/test/live-parity.json), which `make live-parity` writes from the service's code. |
| [frontend/scripts/live-replay.mjs](../frontend/scripts/live-replay.mjs) | Used by `make eval-live`: builds `replay.ts` for Node and replays a folder of landmark files through the live tracker. |
| [frontend/scripts/pose-assets.mjs](../frontend/scripts/pose-assets.mjs) | Run before `npm run dev` and `npm run build`: puts the MediaPipe runtime and the pose model under `public/`, which is not in Git. |
| [frontend/src/components/](../frontend/src/components) | Shared interface parts: `Layout` (navigation), `CameraRecorder` (camera capture), `LiveCoach` (live coaching: camera, overlay, cues, set summary), `camera.ts` (camera access and recording, shared by both), `ProgressChart`, `AngleTrace`, `AdherenceCard`, `PlanEditor`, `SessionReport`, `ServiceIssues`, basic controls in `ui.tsx`. |
| [frontend/src/api/](../frontend/src/api) | `client.ts`: the one place that calls the backend. `types.ts`: TypeScript types that mirror `backend/app/schemas.py`. |
| [frontend/src/auth/](../frontend/src/auth) | `AuthProvider` and its context: who is signed in. [App.tsx](../frontend/src/App.tsx) chooses the patient or therapist routes from the account's role. |
| [frontend/src/test/](../frontend/src/test), `*.test.ts` and `*.test.tsx` files | Unit and component tests of the React app, next to the code they test. They run with Vitest and Testing Library in jsdom ([frontend/vitest.config.ts](../frontend/vitest.config.ts)). `src/test/` holds the shared setup and fixtures. |
| [frontend/gateway/](../frontend/gateway) | `app.py`: the Starlette gateway. Its own `pyproject.toml` and tests. |
| [frontend/Dockerfile](../frontend/Dockerfile) | Builds the React app and packages it with the gateway. |
| [backend/app/api/](../backend/app/api) | One router per area: `auth`, `patients`, `sessions`, `chat`, `news`, `guide`, `therapist`. `deps.py` resolves who is making the request. |
| [backend/app/models/](../backend/app/models) | SQLAlchemy tables: `account`, `patient`, `session`, `chat`, `news`, `literature`. |
| [backend/app/services/](../backend/app/services) | Logic behind the routers: `pipeline` (the analysis of one session), `scoring`, `clients` (HTTP calls to the CV and agent services, with ID tokens), `news` (Europe PMC), `mailer` (SMTP report), `patients` (shared queries, adherence), `video_meta` (recording time from the file), `provenance` (hashes). |
| [backend/app/core/](../backend/app/core) | `config` (settings from `ARCTRAC_*` variables), `db` (engine, table creation), `security` (password hashes, tokens, link codes). |
| [backend/app/](../backend/app) | `main.py` (the app and its routers), `schemas.py` (the API contract), `content.py` (guide, roadmap, handbooks), `seed.py` (demo data). |
| [services/cv-pipeline/app/](../services/cv-pipeline/app) | `main` (`POST /analyze`), `pose` (video to landmarks), `angles` (geometry, repetitions), `analysis` (metrics and quality gate), `movement` (movement checks). |
| [services/cv-pipeline/eval/](../services/cv-pipeline/eval), [services/cv-pipeline/vertex/](../services/cv-pipeline/vertex) | Offline evaluation of pose models, and the Vertex AI fine-tuning image and launcher. Not part of the service image's runtime. |
| [services/agent/app/](../services/agent/app) | `main` (`POST /recommend`), `chat` (`POST /chat`), `rag` (embedding, search, ranking), `llm` (the Vertex AI wrapper), `verify` (the draft verifier), `ingest` (chunking), `sync` (literature sync), `fetch_pmc` (collecting open-access papers), `evaluate` and `evaluate_feedback` (evaluations). |
| [deploy/](../deploy) | `config.sh` (shared settings), `setup.sh` (one-time resources), `deploy.sh` (build and release), `cloudbuild.yaml` (image builds), `monitoring.sh` (uptime check). |
| [e2e/](../e2e) | End-to-end tests. Playwright drives a real browser against a stack that is already running, by default `http://localhost:3000` (`E2E_BASE_URL` changes it; `E2E_BROWSER_CHANNEL=chrome` uses the installed Chrome). Test files: `smoke`, `auth`, `patient`, `therapist`, `services`, and `live` (live coaching with Chromium's stand-in camera; its second test, a whole coached set, needs a clip of a person named in `E2E_LIVE_CLIP`). |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml) | The continuous integration workflow ([section 4.3](#43-continuous-integration)). |
| [data/](../data) | `literature/` (sources of the index, in git), `eval/` (labelled evaluation sets, in git), `raw/` and `processed/` (research datasets as DVC pointers), `splits/` (train and test subjects). |
| [models/](../models), [metrics/](../metrics), [dvc.yaml](../dvc.yaml), [params.yaml](../params.yaml) | The offline evaluation and training pipeline: model pointers, result files, stages and their parameters. |
| [docs/](.) | This document, `DEPLOYMENT.md`, `DATA_VERSIONING.md`, and reports under `cv/`, `eval/`, `retrieval/`, `m2/`, `m3/`. |
| [docker-compose.yml](../docker-compose.yml), [Makefile](../Makefile), [.env.example](../.env.example) | The local stack, its commands and its settings. |

Each Python container has its own `pyproject.toml` and `uv.lock`. The frontend has `package.json`. Tests sit next to each component: `backend/tests`, `services/agent/tests`, `services/cv-pipeline/tests`, `frontend/gateway/tests`, and the `*.test.tsx` files in `frontend/src`. The end-to-end tests are apart from the components, in `e2e/`, with their own `package.json`.

## 7. Known limits and what is not deployed yet

### 7.1 Not deployed yet

- **Cloud Run.** The four services and two jobs described in sections 3 and 4 were taken down on 15 December 2026. Until then they ran the images of commit `b7ca6ad`, with the interface as it was before the Milestone 5 redesign. The database, the bucket, the images and the secrets were kept. `bash deploy/deploy.sh` creates the services again at the same address. The uptime check of [deploy/monitoring.sh](../deploy/monitoring.sh) still points at the Cloud Run address and fails while the services are gone.
- **The GKE cluster is not kept running.** It is kept for about five days from 15 December 2026 and deleted after, because it costs money for every hour it exists ([KUBERNETES.md](KUBERNETES.md#known-limits)).
- **Every API call needs a signed-in session**, apart from the health checks, registering and signing in. Scripts written for the Milestone 3 API, which had no accounts, must sign in first. The seed job creates the demo sign-ins only if a demo password secret is named with `DEMO_SECRET`.
- **E-mail to the PT** is not configured in the cloud. The button answers 503 until `ARCTRAC_SMTP_*` is set on the backend.
- **The fine-tuned pose model** is not deployed. It followed the dataset's markers more closely but made ArcTrac's peak angle worse, so the service keeps MediaPipe ([README](../README.md)).
- **An alert on the uptime check** is not created by the script. It needs a notification channel and is added in the console.

### 7.2 Known limits

- **Access control is for a class demo.** One shared access code sits in front of everything. Accounts have no e-mail verification, no password reset and no limit on sign-in attempts. Real patient videos must not be uploaded.
- **One service account for everything.** All services and jobs run as the default compute service account with the Editor role. Separate accounts with narrower roles are not set up.
- **No job queue.** The analysis runs in a background task inside the backend instance. If that instance stops during an analysis, the session keeps its `queued` or `processing` status and nothing retries it.
- **Upload size.** Cloud Run rejects requests above 32 MiB over HTTP/1, so a long phone video must be trimmed or compressed. Uploading directly to Cloud Storage would lift this.
- **Live coaching.** It has been tested with recorded clips played as a camera in desktop Chrome, not yet on phones or in Safari. The frame rate was measured on a laptop only ([cv/live_devices.md](cv/live_devices.md)); there is no check yet that warns on a device too slow to track at a usable rate. It needs WebGL, also when the model runs on the processor; a browser without it is told so before the camera is asked for or the model downloaded. Repetitions are counted with one rule on both sides ([cv/README.md](cv/README.md), "Counting repetitions"), and on the same landmarks the live count matched the service in all 19 front and oblique sets of [cv/live_agreement.md](cv/live_agreement.md). The browser's own pose model and frame rate are not part of that comparison. The rule counts every attempt, also one far below the target, and has not been tested on movements smaller than about 85°; the two evaluation reports of the CV service were made with the earlier rule and have to be run again (`make eval-cv`, `make eval-rehab24`). Filmed side-on, abduction is tracked poorly. External rotation cannot be coached. Its form thresholds copy the server's and share their limits (below). The voice depends on the browser's speech synthesis. A set is recorded for at most 120 seconds, and the upload limit below applies to it. The frontend image build now downloads the pose model, so it needs network access to `storage.googleapis.com`.
- **Computer vision.** External rotation is not measured. Videos are analysed up to 180 seconds. The service runs on CPU. The movement-check thresholds were calibrated to limit false alarms on clean recordings and are not yet tested on recordings with deliberate faults ([cv/README.md](cv/README.md)).
- **Database.** The instance is the smallest tier, in one zone, with backups off. Schema changes are applied by startup code, not by a migration tool.
- **Vector search** is an exact scan. This is adequate for the present index and would need an approximate index for a much larger one.
- **Chat is synchronous.** The request waits for the agent, for at most 120 seconds.
- **News refresh state is per instance.** The "one refresh at a time" lock and the 15 minute retry delay live in the memory of each backend instance.
- **Cold starts.** A service that scaled to zero needs some seconds for its first request. The CV service also loads MediaPipe.
- **Stored videos** stay in the bucket until the session is deleted. There is no playback in the app and no retention rule.
