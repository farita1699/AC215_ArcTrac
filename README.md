# ArcTrac

A tele-recommendation solution for shoulder rehabilitation patients. Patients
record prescribed rotator-cuff exercises; computer vision measures range of
motion, a deterministic score tracks recovery, and an agentic LLM explains the
result against the prescribed plan and retrieved literature — escalating to the
physical therapist when clinical thresholds are crossed.

Authors: Jerry Wan, Junhan Yang, Eric Yao, Cora Guo · Harvard AC215

![ArcTrac: the sign-in page's tagline, and the dashboard figure raising an arm sideways to its 90 degree target](docs/m5/screenshots/cover.jpg)

**Live app: <https://34.117.203.25.sslip.io>**, on the Kubernetes cluster
([QR code](docs/m5/qr-code.png) to open it on a phone).

- It asks for an **access code** first. Teaching staff receive the code with the
  submission; it is not written anywhere in this repository.
- It is deployed for **about five days, from 15 December 2026** (to about 20 December).
  After that the cluster is deleted and the address no longer answers. To run ArcTrac
  yourself, see [Getting started](#getting-started-read-this-first).
- **Some networks block the address.** If the page does not load, or a warning such as
  "This site could be risky" appears in its place, see
  [Known issues](#known-issues-and-limitations).

More pictures of the app are under [The application](#1-the-application).

### Architecture

Four containers do the work: a React app behind a small gateway, a FastAPI backend, a
computer vision service (MediaPipe pose) and an agent service (retrieval and Gemini).
They run on a GKE cluster, with a Cloud SQL database (Postgres with pgvector), a bucket
and Vertex AI.

![ArcTrac technical architecture: the GKE cluster and the Google Cloud services it uses](docs/m5/diagrams/technical-architecture.svg)

The design is described in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and the cluster in
[`docs/KUBERNETES.md`](docs/KUBERNETES.md). The Cloud Run deployment of Milestones 3 and 4
was taken down on 15 December 2026; its scripts and guide remain
([`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)).

[![CI](https://github.com/farita1699/AC215_ArcTrac/actions/workflows/ci.yml/badge.svg)](https://github.com/farita1699/AC215_ArcTrac/actions/workflows/ci.yml)

## Milestone 5 deliverables

| Requirement | Where |
|---|---|
| Deployment to a Kubernetes cluster | [`docs/KUBERNETES.md`](docs/KUBERNETES.md): manifests in [`deploy/k8s/`](deploy/k8s), `make k8s-cluster` and `make k8s-deploy`; the cluster in the [architecture diagram](docs/m5/diagrams/technical-architecture.svg) |
| Scaling up and down by hand, with the commands, logs and screenshots | [Scaling](docs/KUBERNETES.md#scaling) and its [record of a run](docs/KUBERNETES.md#record-of-a-run): [`docs/m5/scaling-run.txt`](docs/m5/scaling-run.txt), [`docs/m5/deploy-run.txt`](docs/m5/deploy-run.txt) |
| CI: unit tests of every container, integration and end-to-end tests on every pull request | [Continuous integration](#4-continuous-integration), [`.github/workflows/ci.yml`](.github/workflows/ci.yml) |
| CD: roll out to the cluster when a change is merged into `main` | [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), [Deploying from GitHub](docs/KUBERNETES.md#deploying-from-github) with its first run |
| Line coverage of at least 70%, and what the tests do not reach | [Tests and coverage](#3-automated-tests-and-coverage): 83% to 99% per component |
| ML workflow: preprocessing, training and evaluation in one pipeline, retraining when data or code change | [`docs/ML_WORKFLOW.md`](docs/ML_WORKFLOW.md), [`.github/workflows/ml.yml`](.github/workflows/ml.yml), [`dvc.yaml`](dvc.yaml) |
| Only a model that meets its thresholds is deployed; the metrics and thresholds | [The model gate](docs/ML_WORKFLOW.md#the-model-gate), thresholds in [`params.yaml`](params.yaml) (`model_gate`) |

Where the four parts the README must have are:

| Part | Where |
|---|---|
| Prerequisites and setup | [Getting started](#getting-started-read-this-first) |
| Deployment | Kubernetes: [`docs/KUBERNETES.md`](docs/KUBERNETES.md). Cloud Run (the earlier deployment, no longer running): [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) |
| Usage and examples | [The application](#1-the-application), [Access the API](#4-access-the-api), [Everyday commands](#everyday-commands) |
| Known issues and limitations | [Below](#known-issues-and-limitations) |

### Known issues and limitations

The full lists are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#7-known-limits-and-what-is-not-deployed-yet),
[`docs/KUBERNETES.md`](docs/KUBERNETES.md#known-limits) and
[`docs/ML_WORKFLOW.md`](docs/ML_WORKFLOW.md#known-limits). The ones a user or a grader
meets first:

- **The public app is up for about five days.** It runs on the Kubernetes cluster at
  <https://34.117.203.25.sslip.io>, behind the access code, from 15 December 2026 to about
  20 December. The cluster costs money for every hour it exists, so it is deleted after
  that and the address stops answering; `make k8s-cluster` and `make k8s-deploy` bring it
  back. The deploy of 15 December is recorded in [`docs/m5/`](docs/m5).
- **Some networks block the public address.** Seen on 15 December 2026 from a home
  connection whose provider runs a security filter ("Advanced Security"):
  `https://34.117.203.25.sslip.io` closed without sending a page, and the `http://`
  address was sent to a warning page, "This site could be risky", served from
  `safebrowse.io`. The app was not reached at all, so the block is the network's. The
  likely reason is the host name: `sslip.io` is a free DNS service open to anyone, and
  filters of this kind tend to distrust names on it. Try another network first (mobile
  data, a campus network). A domain of the team's own, set with `DOMAIN=`
  ([`docs/KUBERNETES.md`](docs/KUBERNETES.md)), would avoid the problem.
- **The Cloud Run deployment is no longer running.** It served Milestones 3 and 4 and
  was taken down on 15 December 2026: four services and two jobs. Its address,
  `arctrac-frontend-143984321783.us-central1.run.app`, answers 404. The database, bucket,
  images and secrets were kept, and
  `bash deploy/deploy.sh` brings the services back at the same address.
- **The deploy and ML pipeline jobs need a repository secret** (`GCP_SA_KEY`). Without
  it, and without a running cluster, they are skipped with a notice. The deploy has run
  on GitHub: on 15 December 2026 it rolled commit `bf73f98` out to the cluster after CI
  passed on it. The ML `pipeline` job has not run on GitHub yet; the script it calls is
  run by hand.
- **One backend pod on Kubernetes.** Uploaded videos are on a disk one node mounts, so
  the backend does not scale out; the frontend, CV and agent services do.
- **Access control is for a class demo**: one shared access code, no e-mail
  verification, and "forgot password" is a frontend prototype. Real patient videos must
  not be uploaded.
- **Computer vision**: external rotation is not measured, videos are analysed up to 180
  seconds, and the service runs on CPU. Live coaching has been tested in desktop Chrome,
  not on phones or in Safari.
- **The fine-tuned pose model is not served.** The service keeps MediaPipe; the
  fine-tune is scored and gated but stays in the model store.
- **On Windows a few CV evaluation tests fail** (paths, codecs). CI runs on Linux, where
  they pass.

## Milestone 4 deliverables

| Requirement | Where |
|---|---|
| A user-facing application that integrates every component | [The application](#1-the-application) |
| All services start with a single command, with no manual configuration | [One command](#2-start-everything-with-one-command) |
| Automated tests: unit, integration and system (end-to-end), with measured coverage | [Tests and coverage](#3-automated-tests-and-coverage) |
| Continuous integration with GitHub Actions: build, lint and tests on every commit | [Continuous integration](#4-continuous-integration) |
| Architecture document for the components hosted in GCP, frontend included, and how they connect | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), with one-page [solution](docs/m4/diagrams/solution-architecture.svg) and [technical](docs/m4/diagrams/technical-architecture.svg) diagrams (the technical diagram [with the cluster](docs/m5/diagrams/technical-architecture.svg) came with Milestone 5) |

### 1. The application

The React frontend ([`frontend/src`](frontend/src)) talks to the FastAPI backend
([`backend/app/api`](backend/app/api)) under `/api/v1`. The backend calls the CV service for
each recording and the agent service for recommendations and chat. A patient and a
physical therapist each get their own set of pages after signing in:

| Who | Pages |
|---|---|
| Patient | Dashboard (recovery roadmap, movement against the target, practice days), Record an exercise (camera, live coaching or file upload), Sessions and the report of each one, Health check-in, Exercise guide, Recovery technology, Official handbooks, Profile and targets. The assistant opens as a panel from a button in the corner of every page |
| Physical therapist | Patients (everyone linked with the therapist's code), one patient's sessions, check-ins and targets, the same reference pages, Profile with the link code |

What was added since Milestone 3 is listed in
[Application features added after Milestone 3](#application-features-added-after-milestone-3).

The screenshots below show the interface as it is on `main` (redesigned for Milestone 5).
They are from a local run with made-up demo data: a fictional patient and therapist, and
the sample clips uploaded as that patient. The assistant's reply is the offline one:
quoted passages with their sources, as it answers without Gemini.

| Patient dashboard | Session report |
|---|---|
| ![Patient dashboard: recovery roadmap, the latest recording as a figure against the target and limit, score by session, practice days, recent sessions](docs/m5/screenshots/dashboard.png) | ![Session report: measurements, shoulder angle through the recording with replay, movement checks, recommendation with its sources](docs/m5/screenshots/session-report.png) |

| Record an exercise | Ask the assistant |
|---|---|
| ![Record an exercise: choose the exercise, set up, then use the camera, live coaching or a video file](docs/m5/screenshots/record.png) | ![The assistant panel over the dashboard: an answer with its sources](docs/m5/screenshots/assistant.png) |

| Therapist: one patient | Phone width |
|---|---|
| ![Therapist view of one patient: exercise targets, practice days, recovery score, sessions, check-ins](docs/m5/screenshots/therapist-patient.png) | ![Dashboard at phone width](docs/m5/screenshots/dashboard-phone.png) |

More in [`docs/m5/screenshots`](docs/m5/screenshots): sign-in, the list of sessions, health
check-in and the therapist's patient list. The interface as it was at Milestone 4 is in
[`docs/m4/screenshots`](docs/m4/screenshots).

### 2. Start everything with one command

```bash
docker compose up --build --wait      # or: make up
```

Nothing has to be prepared first. Every setting in [`docker-compose.yml`](docker-compose.yml)
has a default, so no `.env` file is needed. The backend creates its tables and the demo
patient while it starts, the agent loads the literature into the database in the
background, and each service has a health check, so the command returns once the whole
stack answers. Then open http://localhost:3000 and create an account on the sign-in page.

Without a Google Cloud project the agent answers from its offline path (retrieved
passages and templates instead of Gemini), so the full flow works on a laptop with no
credentials. [Getting started](#getting-started-read-this-first) has the optional
settings: demo sign-ins and Gemini.

### 3. Automated tests and coverage

| Kind | What is tested | Where | Tests |
|---|---|---|---|
| Unit | Scoring, video metadata, mail formatting, the clients for the CV and agent services, the recovery roadmap | [`backend/tests`](backend/tests) | 157 with the integration tests below |
| Unit | Chunking of the sources, retrieval and ranking, the recommendation rules and its escalation check, chat rules, literature sync, the retrieval and feedback evaluators | [`services/agent/tests`](services/agent/tests) | 209 |
| Unit | Joint angles, repetition counting, quality gate, movement checks, evaluation metrics and reports, the fixture and the agreement report that hold live coaching to the service | [`services/cv-pipeline/tests`](services/cv-pipeline/tests) | 292 |
| Unit | React components, formatting helpers, the API client, the sign-in state and live coaching (pose geometry, repetition and form tracking, cues, voice, recording, and its agreement with the CV service on a shared fixture) (Vitest, Testing Library) | `*.test.ts(x)` next to the code in [`frontend/src`](frontend/src) | 1125 |
| Integration | Every backend route through FastAPI's test client on SQLite, with the CV and agent services replaced by stubs: accounts and sessions, the recording pipeline, chat, news, the therapist's access rules, the seed | [`backend/tests`](backend/tests) | see above |
| Integration | The gateway: access code, cookie, proxying to the backend, static files and their caching | [`frontend/gateway/tests`](frontend/gateway/tests) | 23 |
| Integration | The CV service's endpoints with the pose step replaced by synthetic landmarks | [`services/cv-pipeline/tests/test_service.py`](services/cv-pipeline/tests/test_service.py) | 10 of the 292 |
| System (end-to-end) | A real browser against the whole docker compose stack (gateway, backend, CV, agent, Postgres): registering, signing in and out, setting targets, uploading a clip that goes through the CV service, a health check-in, a chat question, a therapist linking a patient and setting targets, access rules, each service's health, and live coaching with a stand-in camera | [`e2e/tests`](e2e/tests) | 22 (18 desktop, 2 at phone width, 2 for live coaching, one of which needs a clip of a person and is skipped without it) |

Run them:

```bash
make test        # unit and integration tests of every service and the frontend
make coverage    # the same, with coverage tables and the floors below
make lint        # ruff on the four Python services, oxlint and tsc on the frontend
make up && make e2e   # end-to-end: start the stack, then drive it with Playwright
```

Without `make`, the commands are in the [`Makefile`](Makefile); for one service, for
example `cd backend && uv run --extra dev pytest --cov`.

Coverage, measured by `pytest-cov` and Vitest's V8 coverage. A run below the floor fails,
locally and in CI. The floors are in each `pyproject.toml` (`fail_under`) and in
[`frontend/vitest.config.ts`](frontend/vitest.config.ts).

| Code | Line coverage | Floor |
|---|---|---|
| Backend (`backend/app`) | 96% | 90% |
| Agent (`services/agent/app`) | 85% | 80% |
| Gateway (`frontend/gateway/app.py`) | 96% | 90% |
| CV service and evaluation code (`services/cv-pipeline/app`, `eval`) | 83% | 78% |
| Frontend (`frontend/src`) | 99% | 96% |

What the unit and integration tests do not reach, and why:

- `backend/app/core/db.py` (42%): the Postgres-only migrations. Those tests run on
  SQLite; the end-to-end job runs this code on the real Postgres container.
- `services/agent/app/rag.py` and `sync.py` (about 70%): the pgvector queries and the
  Vertex AI embedding and ranking calls. The end-to-end job runs the database side with
  the offline embedder; nothing in CI calls Vertex AI or Gemini, because CI has no
  credentials.
- `services/cv-pipeline/eval/rehab24_poses.py` (0%) and the training loop in
  `eval/uco_finetune.py` (56%): they need the datasets, the model files and a GPU. They
  run through `make eval-rehab24` and `make finetune-yolo` instead.
- The end-to-end clip has no person in it, so it checks the path up to the quality gate
  (`needs_retake`). A recording of a real person, and recording with the camera, are
  checked by hand.
- The stand-in camera of the live coaching test shows a test pattern, so that test
  stops at the set-up check. The whole path (a set counted, recorded, sent and
  reported) runs when `E2E_LIVE_CLIP` names a video of a person:
  `E2E_LIVE_CLIP=/path/to/clip.mp4 npx playwright test live` in `e2e/`. The repository
  keeps no video, so CI skips it.
- The end-to-end tests found a fault the unit tests had missed: the gateway's shared
  HTTP client remembered the session cookie from one sign-in and sent it for the next
  visitor. It is fixed in `frontend/gateway/app.py` and has its own gateway test now.
- On Windows a few of the CV evaluation tests fail (path separators, video codecs, text
  encoding). CI and the service images run on Linux, where all of them pass.

### 4. Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to any branch and
on every pull request. It needs no secret. Four jobs run in parallel:

| Job | Steps |
|---|---|
| `python` (once per service: backend, agent, gateway, cv-pipeline) | Install from the lock file with `uv`, lint with `ruff`, run `pytest` with coverage, fail below the floor, put the coverage table in the run summary and upload `coverage.xml` |
| `model-gate` | The pose model the CV image serves, and the fine-tuned candidate, against the thresholds in `params.yaml` ([`docs/ML_WORKFLOW.md`](docs/ML_WORKFLOW.md)) |
| `frontend` | `npm ci`, lint with `oxlint`, type-check with `tsc`, unit tests with coverage, production build, and the size of that build against its budget (`npm run size`, [`frontend/scripts/size-check.mjs`](frontend/scripts/size-check.mjs)) |
| `e2e` | Build the four images and start the stack with `docker compose up --build --wait` (no `.env` file), run the Playwright tests against it, upload the HTML report and the container logs |

The `e2e` job is also the automated build: a `Dockerfile` that no longer builds, or a
service that does not become healthy, fails it. Runs and their reports are under the
repository's [Actions tab](https://github.com/farita1699/AC215_ArcTrac/actions/workflows/ci.yml).

A run on the `milestone4` branch with all six jobs passing (the `model-gate` job was added after it, for Milestone 5):

![CI run on GitHub Actions: backend, agent, gateway, cv-pipeline, frontend and end-to-end jobs all passed](docs/m4/screenshots/ci-run.webp)

## Application features added after Milestone 3

These are in the code, run locally ([Getting started](#getting-started-read-this-first))
and are deployed. The Milestone 3 sections below describe the deployment as it was
submitted then. What runs today is in the deployment status at the top of
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

| Feature | Code |
|---|---|
| Accounts: every patient and physical therapist signs in with their own username and password (scrypt hashes, HttpOnly session cookie) | [`backend/app/api/auth.py`](backend/app/api/auth.py), [`frontend/src/auth/`](frontend/src/auth) |
| Forgot password, as a frontend-only prototype: "Forgot password?" on the sign-in page, a "check your email" screen and a page to choose a new password. No email is sent and no password is changed (the backend has no reset yet); each screen says so, and the confirmation links to the reset page so the whole flow can be tried | [`frontend/src/auth/passwordReset.ts`](frontend/src/auth/passwordReset.ts), [`frontend/src/pages/ForgotPassword.tsx`](frontend/src/pages/ForgotPassword.tsx), [`frontend/src/pages/ResetPassword.tsx`](frontend/src/pages/ResetPassword.tsx) |
| Ask the assistant: a chat that answers from the rehabilitation sources and the patient's own numbers, lists its sources, and tells the patient to contact the care team on red flags | [`services/agent/app/chat.py`](services/agent/app/chat.py), [`backend/app/api/chat.py`](backend/app/api/chat.py) |
| Recovery technology: recent research articles from Europe PMC by topic, refreshed in the background | [`backend/app/services/news.py`](backend/app/services/news.py) |
| Handbooks: links to official patient handbooks and protocols, plus the sources the assistant reads | [`backend/app/content.py`](backend/app/content.py) |
| Exercise guide and recovery roadmap, with the patient's current stage from the surgery date | [`backend/app/api/guide.py`](backend/app/api/guide.py) |
| Adherence: weekly goal, streak and a calendar of practice days | [`backend/app/services/patients.py`](backend/app/services/patients.py) |
| Recording in the browser with the device camera, next to file upload | [`frontend/src/components/CameraRecorder.tsx`](frontend/src/components/CameraRecorder.tsx) |
| Live coaching: the patient sees themselves with the target and limit lines of their plan, the live shoulder angle, a repetition counter and short cues on screen and by voice (set-up, limit, form, progress). Pose tracking runs in the browser, so no video leaves the device while practising. Repetitions are counted with the CV service's rule while the person moves, so the counter, the summary and the later report count alike. The set is recorded on the device and the patient chooses afterwards whether to send it for the scored report; the live numbers are stored with it as estimates and never used for the score | [`frontend/src/components/LiveCoach.tsx`](frontend/src/components/LiveCoach.tsx), [`frontend/src/live/`](frontend/src/live), [`backend/app/api/sessions.py`](backend/app/api/sessions.py) |
| PT portal: a therapist sees the patients linked with their code, reads their sessions and sets their targets | [`backend/app/api/therapist.py`](backend/app/api/therapist.py), [`frontend/src/pages/pt/`](frontend/src/pages/pt) |

The drawing behind the pages is Leonardo da Vinci's *Vitruvian Man* (about 1490, Gallerie
dell'Accademia, Venice), from the photograph by Luc Viatour on Wikimedia Commons, which is in the
public domain. Only the ink is kept: the paper and the handwriting are removed, the private area
is blank, and the arms are cut out as their own pictures so they turn about the shoulders as the
page scrolls ([`frontend/src/assets/`](frontend/src/assets),
[`VitruvianFigure.tsx`](frontend/src/components/VitruvianFigure.tsx)).

With accounts, every API call except the health checks and `/api/v1/auth/*` needs a
signed-in session. From a script, sign in once and keep the cookie:

```bash
curl -s -c cookies.txt -H 'Content-Type: application/json' \
     -d '{"username": "<username>", "password": "<password>"}' http://localhost:8000/api/v1/auth/login
curl -s -b cookies.txt http://localhost:8000/api/v1/patients/me
```

## Milestone 3 deliverables

| Requirement | Where |
|---|---|
| Reproduce the training run (experiment tracking, Vertex AI job) | [Training](#1-reproduce-the-training-run-wb--vertex-ai) |
| Deploy the service (Cloud Run configuration and commands) | [Deployment](#2-deploy-the-service-cloud-run) |
| Run the ML pipeline | [ML pipeline](#3-run-the-ml-pipeline) |
| Access the API (endpoints and example calls) | [API](#4-access-the-api) |
| Screenshots: tracked training run, deployed service answering | [Evidence](#5-evidence-of-a-running-system) |
| Additions and modifications since Milestone 2 | [Changes since Milestone 2](#changes-since-milestone-2) |

Everything cloud-side lives in the team's Google Cloud project `arctrac-team`
(`us-central1`). The commands below need the Google Cloud CLI logged in with access to
that project, and [`uv`](https://docs.astral.sh/uv/).

### 1. Reproduce the training run (W&B + Vertex AI)

The trained model is a YOLO26n-pose fine-tuned on the UCO Physical Rehabilitation
shoulder-flexion videos, in a Vertex AI custom job with one GPU, tracked live in
Weights & Biases. Design, labels and the full result:
[`docs/cv/README.md`](docs/cv/README.md#fine-tuning-yolo26n-on-vertex-ai).

**Commands** (from the repo root):

```bash
gcloud auth login                        # the launcher's Cloud Build, Vertex AI and Storage calls
gcloud auth application-default login    # DVC reads the team's private bucket
make finetune-yolo-smoke                 # a few minutes: 1 epoch on random images, no UCO data;
                                         # checks the image, GPU, W&B key and output path
make finetune-yolo                       # build the image, run the job, download weights + metrics
make data-push                           # push the new weights to the DVC bucket
git add dvc.lock metrics/uco_finetune.json && git commit -m "Record the fine-tune"
make eval-cv                             # score the new weights on the 6 held-out subjects
```

`make finetune-yolo` runs
[`services/cv-pipeline/eval/vertex_finetune.py`](services/cv-pipeline/eval/vertex_finetune.py),
which:

1. packs an explicit allowlist of code and DVC pointer files (no data, weights or
   secrets) into a tarball whose hash is the image tag;
2. has Cloud Build build [`vertex/train.Dockerfile`](services/cv-pipeline/vertex/train.Dockerfile)
   unless Artifact Registry already holds that tag;
3. submits the custom job, whose [`entrypoint.sh`](services/cv-pipeline/vertex/entrypoint.sh)
   reads the W&B key from Secret Manager, pulls only the training subjects' clips and the
   base weights from the DVC bucket, and runs
   [`eval/uco_finetune.py`](services/cv-pipeline/eval/uco_finetune.py) on the GPU;
4. waits, then downloads the weights to `models/finetuned/yolo26n-pose-uco.pt` and the
   run record to [`metrics/uco_finetune.json`](metrics/uco_finetune.json), refusing
   weights whose sha256 differs from the record.

The DVC stage `uco-finetune` is frozen, so `dvc repro` never starts a paid training run
by itself; `make finetune-yolo` records the run in `dvc.lock` with `dvc commit`. Other
forms: `vertex_finetune.py --no-wait` submits and returns, `--attach <job id>` collects
a job later, and `gcloud ai custom-jobs stream-logs <job id> --region us-central1`
follows the logs. Without GCP, `vertex.runner: local` in `params.yaml` trains on the
local machine instead.

**Vertex AI job configuration** ([`params.yaml`](params.yaml), block `vertex`):

| Setting | Value |
|---|---|
| Project, region | `arctrac-team`, `us-central1` |
| Machine | `n1-standard-8` with 1 × `NVIDIA_TESLA_T4`, `STANDARD` provisioning (`SPOT` is supported; a preempted job is resubmitted up to 2 times and restarts from scratch) |
| Image | `us-central1-docker.pkg.dev/arctrac-team/arctrac/uco-finetune:<source hash>`: Python 3.12, the locked `eval` environment, CUDA torch, DVC |
| Service accounts | job: `arctrac-vertex-train@arctrac-team.iam.gserviceaccount.com`; image build: `arctrac-build@arctrac-team.iam.gserviceaccount.com` |
| Outputs | `gs://arctrac-team-vertex/runs/<run>/` (weights and metrics) |
| W&B key | Secret Manager secret `wandb-api-key`, read inside the job only |
| Timeout | 6 hours |

**Training settings** ([`params.yaml`](params.yaml), block `uco.finetune`):

| Setting | Value |
|---|---|
| Base model | `yolo26n-pose` (Ultralytics 8.4.208) |
| Data | UCO flexion (exercises 09 and 13), 5 cameras, every 10th frame |
| Split ([`docs/cv/uco_split.md`](docs/cv/uco_split.md)) | train on folds 1 and 2 (14 subjects, 11,614 frames), validate on fold 0 (7 subjects, 6,455 frames); the 6 test subjects are never on the training machine |
| Labels | the exercised arm's shoulder, elbow and wrist from UCO's motion capture; the other keypoints from the base model where it scores ≥ 0.5 |
| Epochs, image size, batch, seed | 10, 640 px, 16, 0 |

**Experiment tracking** ([`params.yaml`](params.yaml), block `wandb`): team `ArcTrac`,
project `arctrac-cv-eval`.

- The Vertex job needs no local W&B login: it takes the key from Secret Manager and the
  server from `vertex.wandb_base_url`.
- Each training run logs batch losses and learning rates, a check of the exercised arm
  against UCO's markers on the validation subjects after every epoch (`check/pck_0_2`,
  `check/median_px/*`, `check/arm_angle_error_deg`), per-video tables, the weights'
  sha256, the git commit and the Vertex job.
- The evaluations (`make eval-cv`, `make eval-rehab24`) log one run per model to the
  same project when `wandb.enabled` is true; run `wandb login` once on the machine that
  runs them (`WANDB_MODE=offline` logs locally, and without a login they warn and go on).
- Only numbers and tables go to W&B, never frames: the UCO videos show identifiable
  people and may not be redistributed.

**Recorded run.** Vertex AI job `6755659277987217408`
(`uco-finetune-20261113-043542-yolo26n`, 52 minutes on the GPU, about $1–2), W&B run
[`zdrg8udp`](https://forge.coreweave.com/wandb/ArcTrac/arctrac-cv-eval/runs/zdrg8udp),
code at commit `d3e6704`. On the 6 held-out subjects, against YOLO26n as shipped
([`docs/cv/eval_uco.md`](docs/cv/eval_uco.md#test-subjects-8-10-13-15-20-24-every-model-and-the-fine-tuned-yolo26n)):

| | PCK@0.2 | Median error, px (shoulder/elbow/wrist) | Arm angle error | ArcTrac's peak angle within bounds |
|---|---|---|---|---|
| YOLO26n, pretrained | 0.57 | 18/19/15 | 7.0° | 29 of 36 side-on videos |
| YOLO26n, fine-tuned | 0.94 | 8/8/9 | 4.9° | 5 of 36 side-on videos |

The keypoints follow UCO's markers much more closely, but ArcTrac's trunk-referenced
peak angle got worse, because the model learned UCO's shoulder marker (a skin marker
that rides up as the arm rises) and not the joint. The deployed service therefore keeps
MediaPipe Pose Landmarker full. Training is not bit-reproducible, so a rerun gives
slightly different weights and numbers.

### 2. Deploy the service (Cloud Run)

The four containers of `docker-compose.yml` run as Cloud Run services, with Postgres +
pgvector on Cloud SQL, uploaded videos and the RAG sources in Cloud Storage, and Gemini,
embeddings and reranking on Vertex AI. Full guide, including prerequisites, the access
code, rollback and known limits: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

```bash
bash deploy/setup.sh       # once: APIs, bucket, Cloud SQL (~10 min), database user + secret
# create the access code once (letters, digits, hyphens):
printf '%s' '<code>' | gcloud secrets create arctrac-access-code --project arctrac-team \
    --replication-policy user-managed --locations us-central1 --data-file -
bash deploy/deploy.sh      # Cloud Build builds 4 images, deploys 4 services, runs 2 jobs
bash deploy/monitoring.sh  # once: the uptime check
SKIP_BUILD=1 TAG=<tag> bash deploy/deploy.sh   # redeploy images that are already built
```

| Service / job | Access | Resources | Configuration |
|---|---|---|---|
| `arctrac-frontend` | public, behind an access code | 1 vCPU, 512 MiB | serves the React app, checks the code and forwards `/api` to the backend with a Cloud Run ID token ([`frontend/gateway/app.py`](frontend/gateway/app.py)); code from Secret Manager |
| `arctrac-backend` | private | 1 vCPU, 1 GiB, CPU always allocated | FastAPI; Cloud SQL socket, database URL from Secret Manager, videos on a Cloud Storage volume |
| `arctrac-cv` | private | 2 vCPU, 2 GiB | MediaPipe Pose Landmarker full baked into the image |
| `arctrac-agent` | private | 1 vCPU, 1 GiB | Gemini, embeddings and ranking on Vertex AI as the service account |
| `arctrac-seed` (job) | – | – | tables, demo patient and plan |
| `arctrac-literature-sync` (job) | – | 1 GiB, 30 min | builds the RAG index from the bucket's copy of `data/literature` |

Every service scales to zero when idle (at most 3 instances each). Shared settings
(project, region, bucket, Cloud SQL tier, secret names, Gemini model) are in
[`deploy/config.sh`](deploy/config.sh); the build is
[`deploy/cloudbuild.yaml`](deploy/cloudbuild.yaml).

**Deployed app.** For Milestones 3 and 4 the app was served by Cloud Run at
`arctrac-frontend-143984321783.us-central1.run.app`. Those services were
taken down on 15 December 2026. The app to open is the one on the cluster, whose address is
[at the top of this page](#arctrac).

**Monitoring.** Every service logs to Cloud Logging (per-request logs, each analysis,
each Gemini call and its retries, every fallback); Cloud Run shows request counts,
latency and instances; Error Reporting groups tracebacks; an uptime check calls the
public `/gateway/health` every 5 minutes without waking the backend. Where to look and
example queries: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md#monitoring-and-logs).

### 3. Run the ML pipeline

The offline pipeline is a set of DVC stages ([`dvc.yaml`](dvc.yaml), settings in
[`params.yaml`](params.yaml)) that run pose models through the service's own CV code
(`app/pose.py` → `app/analysis.py`) and score them against motion capture:

```
datasets + model files ─▶ subject split ─▶ fine-tune ─▶ landmarks ─▶ scoring ─▶ report, metrics, W&B
(DVC, private bucket)                      (Vertex AI)
```

```bash
gcloud auth application-default login   # DVC reads the team's private bucket
make data-pull                          # datasets and model files (the .dvc pointers)
make eval-cv                            # UCO flexion      -> docs/cv/eval_uco.md
make eval-rehab24                       # REHAB24-6 abduction -> docs/cv/eval_rehab24.md
```

Both targets run `dvc repro --pull`: landmarks already pushed to the bucket are
downloaded, not re-extracted, and only stages whose inputs changed run again.

| Stages | What they do | Outputs |
|---|---|---|
| `uco-poses`, `uco-poses-yolo`, `uco-poses-movenet` | run MediaPipe lite/full/heavy, YOLO26-pose n/s/m and MoveNet Lightning/Thunder on the UCO videos | landmark caches under `data/processed/uco-phyrehab/poses/` |
| `uco-speed` | CPU speed of each model | [`metrics/uco_speed.json`](metrics/uco_speed.json) |
| `uco-flexion-split`, `rehab24-abduction-split` | fixed train/test split by subject, stored in the bucket | [`data/splits/`](data/splits), [`docs/cv/uco_split.md`](docs/cv/uco_split.md), [`docs/cv/rehab24_split.md`](docs/cv/rehab24_split.md) |
| `uco-finetune` (frozen; `make finetune-yolo`) | the Vertex AI training job of section 1 | `models/finetuned/yolo26n-pose-uco.pt`, [`metrics/uco_finetune.json`](metrics/uco_finetune.json) |
| `uco-poses-finetuned` | the fine-tuned model on the 6 test subjects only | its landmark cache |
| `uco-eval` | keypoint, angle, repetition and quality-gate scores for every model | [`docs/cv/eval_uco.md`](docs/cv/eval_uco.md), [`metrics/uco_pose_eval.json`](metrics/uco_pose_eval.json), W&B |
| `rehab24-poses`, `rehab24-poses-yolo`, `rehab24-poses-movenet`, `rehab24-eval` | the same for arm abduction, plus the movement checks against a physiotherapist's per-repetition labels | [`docs/cv/eval_rehab24.md`](docs/cv/eval_rehab24.md), [`metrics/rehab24_pose_eval.json`](metrics/rehab24_pose_eval.json), W&B |

The datasets are research-only and sit in a private bucket
([`docs/DATA_VERSIONING.md`](docs/DATA_VERSIONING.md)), so without access the committed
reports and metrics files are the record of the last run. To try a setting without
touching the workspace: `dvc exp run --temp -S <key>=<value>` (compare runs with `dvc exp show`).

The serving pipeline (upload → pose estimation → angles, repetitions and movement checks
→ recovery score → retrieval and Gemini recommendation) runs on every upload: locally
with `make up` ([Getting started](#getting-started-read-this-first)), or through the
deployed API below.

### 4. Access the API

Base URL: the deployed app's URL, with every call under `/api/v1` and the access code in
an `X-Access-Code` header (without it the API answers 401). In the Milestone 3
deployment every request acted as the demo patient. Since accounts were added, every
call below except the health checks also needs a signed-in session
([above](#application-features-added-after-milestone-3)).

| Method and path | What it does |
|---|---|
| `GET /gateway/health` | no code needed: the gateway is up; `?deep=1` also checks the backend |
| `GET /api/v1/health` | the backend's liveness |
| `GET /api/v1/patients/me`, `GET /api/v1/patients/me/plan` | the demo patient; the prescribed exercises and target angles |
| `POST /api/v1/sessions` | multipart `exercise` (`flexion`, `abduction`, `scaption`) + `video`; answers 202 and analyses in the background |
| `GET /api/v1/sessions/{id}` | status (`queued`, `processing`, then `complete`, `needs_retake` or `failed`), CV metrics, movement checks, recovery score, recommendation with citations |
| `GET /api/v1/sessions`, `DELETE /api/v1/sessions/{id}` | list the sessions; delete one |
| `GET /api/v1/progress` | angle and score history per exercise |
| `GET` / `POST /api/v1/health-updates` | the patient's health notes |
| `PATCH /api/v1/patients/me/pt-contact`, `POST /api/v1/sessions/{id}/forward` | save the physical therapist's e-mail; send them the report |

```bash
APP=https://34.117.203.25.sslip.io   # the app on the cluster
CODE='<access code>'
curl -s $APP/gateway/health                                    # {"gateway": "ok"}
curl -s -H "X-Access-Code: $CODE" $APP/api/v1/patients/me
curl -s -H "X-Access-Code: $CODE" -F exercise=flexion -F video=@clip.mp4 $APP/api/v1/sessions
curl -s -H "X-Access-Code: $CODE" $APP/api/v1/sessions/<id>   # repeat until status is complete
```

On Cloud Run uploads were limited to 32 MiB. Details and a check of the private services:
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md#api). The same API has a Swagger page at
`http://localhost:8000/docs` when the stack runs locally.

### 5. Evidence of a running system

Screenshots are in [`docs/m3/screenshots/`](docs/m3/screenshots).

The training run tracked in W&B (run `zdrg8udp`, the Vertex AI fine-tune):

![The fine-tuning run in W&B](docs/m3/screenshots/yolo26n-uco-finetune-vertex.png)

The deployed service answering a request (access code blurred):

![curl to the deployed API](docs/m3/screenshots/deployed_api_curl.png)

### Changes since Milestone 2

Everything in sections 1 to 5 is new. By area:

- **Deployment** (new): Cloud Run scripts and build ([`deploy/`](deploy)), the access-code
  gateway that replaces nginx in the frontend container
  ([`frontend/gateway/`](frontend/gateway)), service-to-service ID tokens in the backend,
  the uptime check, [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
- **Training** (new): the Vertex AI fine-tune of YOLO26n-pose with its launcher, image
  and smoke test ([`services/cv-pipeline/vertex/`](services/cv-pipeline/vertex),
  `eval/vertex_finetune.py`, `eval/uco_finetune.py`), W&B tracking, `make finetune-yolo`.
- **Evaluation pipeline** (new): DVC stages and `params.yaml` for scoring eight
  pretrained pose models and the fine-tuned one on UCO flexion and REHAB24-6 abduction
  ([`services/cv-pipeline/eval/`](services/cv-pipeline/eval), `make eval-cv`,
  `make eval-rehab24`), a CPU speed benchmark, and a check of the quality gate against
  each model's confidence.
- **Data** (extended): the UCO shoulder subset, REHAB24-6 and the model files are
  versioned with DVC in the team's bucket; fixed subject-level train/test splits
  ([`docs/DATA_VERSIONING.md`](docs/DATA_VERSIONING.md)).
- **CV service** (extended): movement checks for trunk lean, shoulder hiking, bent
  elbow, uneven repetitions and fast lowering
  ([`app/movement.py`](services/cv-pipeline/app/movement.py)), with thresholds
  calibrated on UCO's clean videos (`checks-0.2`,
  [`docs/cv/check_calibration.md`](docs/cv/check_calibration.md)).
- **Agent** (extended): the movement checks feed its prompt and retrieval; movement
  cards as a second knowledge source; reranking with the Vertex AI Ranking API; retries
  on transient Vertex errors; grouped citations accepted by the verifier; a 24-case
  feedback evaluation (`make eval-feedback`, [`docs/eval/`](docs/eval)).
- **Frontend** (extended): a notice on the session page when a cloud service was
  unavailable during a recommendation.
- **Tests** (extended): `make test` now also covers the gateway; the evaluation and
  fine-tuning code has its own tests in
  [`services/cv-pipeline/tests/`](services/cv-pipeline/tests).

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

### 1. Clone

```bash
git clone https://github.com/farita1699/AC215_ArcTrac.git
cd AC215_ArcTrac
```

That is all the stack needs: every setting has a default in `docker-compose.yml`, and
no API key is required.

Optional: to change a setting, copy the example file and edit it
(`cp .env.example .env`; PowerShell: `Copy-Item .env.example .env`). `.env` is
git-ignored. **Never commit it.** For example, to get the two demo sign-ins (step 3),
choose a password of at least 8 characters and put it in `.env` as
`ARCTRAC_DEMO_PASSWORD` before starting the stack. Without it you create your own
account on the sign-in page.

### 2. Build and start the stack

```bash
make up                     # = docker compose up --build -d --wait
```

The first run downloads base images and builds four containers; expect
**3–6 minutes**. Later runs take seconds. The command returns when every service
passes its health check (`docker compose ps` then shows each one as `healthy`).

### 3. Demo data

Nothing to run: the backend runs the seed each time it starts (set
`ARCTRAC_SEED_ON_START=false` in `.env` to turn that off; `make seed` runs it by hand).

The seed creates the demo patient and exercise plan (idempotent). With
`ARCTRAC_DEMO_PASSWORD` set it also creates two sign-ins with that password: `demo`
(the demo patient) and `demo-pt` (a physical therapist the demo patient is linked to).
A password set later is applied on the next start; an existing one is never changed.

The literature knowledge base needs no command: on every start the agent
**syncs** `literature_chunks` with `data/literature/` in the background (see
[Literature sync](#literature-sync)). The first start after cloning embeds all
sources (a few minutes with Gemini); later starts only embed what changed since
your last sync, usually nothing.

### 4. Check that it worked

| Service | URL | Expected |
|---|---|---|
| Frontend | http://localhost:3000 | The sign-in page. Sign in as `demo` (or create an account) and the dashboard greets you by name |
| Backend API docs | http://localhost:8000/docs | Swagger UI loads; `/api/v1/health` returns `{"status":"ok", ...}` |
| CV pipeline | http://localhost:8001/health | `{"status":"ok","service":"cv-pipeline", ...}` |
| Agent | http://localhost:8002/health | `{"status":"ok","service":"agent", ...}` |
| Postgres | `localhost:5432` | user/password/db: `arctrac` / `arctrac` / `arctrac` |

Then try the full flow: sign in → **Record** → pick flexion,
abduction or scaption → upload a short video of yourself doing a few reps
(whole upper body in frame), or record one with the camera → watch the session go
`queued → processing → complete` and the recommendation appear. A video with
no person in it, or a very short one, goes to `needs_retake` with the reason.
Add a health check-in with pain ≥ 7 first to see the escalation path.

A new patient account starts with no exercise targets, and a recording needs them:
add them under **Profile**, or link a therapist with their code and let the therapist
set them (sign in as `demo-pt` to see the PT portal). The demo patient already has
targets for all four exercises.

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
| `make clean` | Stop the stack **and delete the database volume** — full reset. The next start seeds the demo patient again and the agent re-embeds the literature. |
| `make sync-literature` | Sync the literature knowledge base now (`ARGS=--dry-run` / `--force`); also runs on agent start |
| `make eval` | Score retrieval on the labelled questions |
| `make eval-feedback` | Score the agent's answers against the pose input on labelled cases (`RUNS=3`) |
| `make eval-cv` | Score MediaPipe lite/full/heavy, and for comparison YOLO26-pose n/s/m and MoveNet Lightning/Thunder, through the CV pipeline on UCO motion capture (`dvc repro --pull`: pushed landmarks are downloaded, not re-extracted; needs `make data-pull`) |
| `make eval-rehab24` | Score the same eight models through the CV pipeline on REHAB24-6 arm abduction: peak angle and reps against the skeleton, movement checks against the physiotherapist's labels (`dvc repro --pull`; needs `make data-pull`) |
| `make finetune-yolo-smoke` | Check the Vertex AI training image, GPU, W&B key and output path on random images (a few minutes, no UCO data) |
| `make finetune-yolo` | Fine-tune YOLO26n-pose on UCO in a Vertex AI GPU job, tracked in W&B, and record the run with DVC ([Training](#1-reproduce-the-training-run-wb--vertex-ai)) |
| `make test` | Unit and integration tests of the backend, agent, gateway, CV code and frontend (no Docker or GCP needed; requires `uv` and Node) |
| `make coverage` | The same tests with coverage tables; fails below each project's floor |
| `make e2e` | End-to-end browser tests (Playwright) against the running stack; run `make up` first |
| `make live-parity` | Rewrite the fixture that the CV tests and the frontend tests both read, after a deliberate change to the angle, repetition or movement-check rules |
| `make eval-live` | Replay the REHAB24-6 abduction landmarks through the live tracker and compare with the CV service ([report](docs/cv/live_agreement.md)); needs the cached poses of `make eval-rehab24` and Node |
| `make lint` | Ruff on the four Python services, oxlint and the type-check on the frontend |

After pulling changes that touch a `Dockerfile`, `pyproject.toml`, `uv.lock` or
`package.json`, run `make up` again — it rebuilds only what changed.

## Acknowledgments

We thank the AVA group (Aplicaciones de la Visión Artificial) at the University of
Córdoba for the UCO Physical Rehabilitation dataset, which they shared with us on request
for non-commercial academic research. The pose models are evaluated and fine-tuned on it:

> Aguilar-Ortega, R., Berral-Soler, R., Jiménez-Velasco, I., Romero-Ramírez, F. J.,
> García-Marín, M., Zafra-Palma, J., Muñoz-Salinas, R., Medina-Carnicer, R., Marín-Jiménez, M. J.
> "UCO Physical Rehabilitation: New Dataset and Study of Human Pose Estimation Methods on
> Physical Rehabilitation Exercises." *Sensors* 23(21):8862, 2023.
> [doi:10.3390/s23218862](https://doi.org/10.3390/s23218862) ·
> <https://github.com/AVAuco/ucophyrehab>

The dataset is for research use only and is not redistributed here: this repository holds
no videos, frames or annotations from it, only our own results. To obtain it, ask the
authors (see their repository).

We also thank the authors of REHAB24-6 (Černek, Sedmidubský, Budíková, "REHAB24-6:
Physical Therapy Dataset for Analyzing Pose Estimation Methods", SISAP 2024;
[Zenodo](https://zenodo.org/records/13305826), CC BY-NC 4.0), the authors of the
UCOPhyRehab++ repetition labels ([Zenodo](https://doi.org/10.5281/zenodo.17935737),
CC BY 4.0), the authors of the open-access papers in the knowledge base, and the AC215
teaching staff. Sources, licences and terms of use for each dataset:
[`docs/DATA_VERSIONING.md`](docs/DATA_VERSIONING.md).
