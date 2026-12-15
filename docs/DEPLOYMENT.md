# Deployment on Google Cloud (Cloud Run)

> **Status.** The Cloud Run services and jobs this guide describes were taken down on 15 December 2026.
> The app now runs on the Kubernetes cluster ([KUBERNETES.md](KUBERNETES.md)).
> The database, bucket, images and secrets were kept, so `bash deploy/deploy.sh` brings
> Cloud Run back at the same address.

The whole stack runs in the team project `arctrac-team`, region `us-central1`: the four
containers of `docker-compose.yml` as Cloud Run services, Postgres + pgvector as Cloud
SQL, uploaded videos and the RAG sources in a Cloud Storage bucket, and Gemini,
embeddings and reranking on Vertex AI. Two scripts in `deploy/` create and redeploy
everything.

Only the frontend is public, and it asks for an **access code** before serving the app
or the API. The backend, CV and agent services are private: Cloud Run lets a request
through only with an ID token of an account allowed to invoke the service, and only the
frontend's gateway and the backend attach one.

```
browser / curl
   │  access code: code page + cookie, or X-Access-Code header
   ▼
arctrac-frontend (public; frontend/gateway/app.py: serves the React app, checks the
   │              code, proxies /api with an ID token)
   ▼
arctrac-backend (private; FastAPI /api/v1) ──▶ Cloud SQL arctrac-db (Postgres 16 + pgvector)
   │        │                              └─▶ gs://arctrac-team-app/videos (mounted at /data/videos)
   │        ▼
   │     arctrac-agent (private) ──▶ Vertex AI: Gemini, embeddings, ranking; Cloud SQL
   ▼
arctrac-cv (private; MediaPipe pose, movement checks)

jobs: arctrac-seed (tables, demo patient and plan), arctrac-literature-sync (RAG index
      from gs://arctrac-team-app/literature, a copy of data/literature)
```

| Service / job | Image (`us-central1-docker.pkg.dev/arctrac-team/arctrac/…`) | Access | Resources | Configuration |
|---|---|---|---|---|
| `arctrac-frontend` | `frontend:<tag>` | public, access code | 1 vCPU, 512 MiB | `BACKEND_URL`, `SERVICE_AUTH=true`, `ACCESS_CODE` from Secret Manager (`arctrac-access-code`) |
| `arctrac-backend` | `backend:<tag>` | private | 1 vCPU, 1 GiB, CPU always allocated | Cloud SQL socket; `ARCTRAC_DATABASE_URL` from Secret Manager (`arctrac-database-url`); videos on a Cloud Storage volume; calls cv and agent with ID tokens (`ARCTRAC_SERVICE_AUTH=true`) |
| `arctrac-cv` | `cv:<tag>` | private | 2 vCPU, 2 GiB, 2 requests per instance | stateless; MediaPipe Pose Landmarker full baked into the image |
| `arctrac-agent` | `agent:<tag>` | private | 1 vCPU, 1 GiB | Vertex AI as the service account (no key file); `ARCTRAC_LITERATURE_SYNC=0`, the job below fills the index |
| `arctrac-seed` (job) | `backend:<tag>` | - | - | `python -m app.seed`; idempotent |
| `arctrac-literature-sync` (job) | `agent:<tag>` | - | 1 GiB, 30 min | `python -m app.sync /data/literature`; re-embeds only changed sources |

All of them run as the project's default compute service account. Every service scales
to zero when idle (no minimum instances, at most 3 each; Cloud Run stops an instance
after about 15 idle minutes), so an idle deployment costs only Cloud SQL (`db-f1-micro`,
roughly $10 a month) and storage. The backend keeps its CPU allocated while an instance
is up, because `POST /sessions` answers 202 and analyses the video in a background task
after the response; it is therefore billed for as long as an instance runs, not per
request. Nothing that runs on a timer may call it: the uptime check (below) stops at the
gateway, otherwise the backend would never reach 15 idle minutes and would run, and bill,
around the clock. The first request after a quiet spell starts the containers again,
which adds some seconds (cv loads MediaPipe).

## Prerequisites

- The Google Cloud CLI, logged in with an account that has Editor on `arctrac-team`
  (`gcloud auth login`). On Windows, run the scripts from Git Bash and point `GCLOUD` at
  the CLI if Git Bash does not find it, e.g.
  `GCLOUD="/c/Users/<you>/AppData/Local/Google/Cloud SDK/google-cloud-sdk/bin/gcloud.cmd"`;
  in PowerShell, call `gcloud.cmd` when script execution is disabled. `gcloud.cmd`
  mangles an argument that contains a space when called from Git Bash, so the scripts
  pass none.
- Once, a project owner grants what an Editor cannot (`deploy/setup.sh` prints both):
  `roles/secretmanager.secretAccessor` to the compute service account, so the services
  can read the two secrets (Editor does not include reading secret values), and
  `roles/run.admin` to whoever deploys, so `--allow-unauthenticated` can make the
  frontend public.
- The organisation allows resources in US locations only, so the secrets are stored in
  `us-central1` (not "global") and Cloud Build runs in `us-central1`.

## First deployment

```bash
bash deploy/setup.sh    # APIs, Artifact Registry repository, bucket, Cloud SQL (~10 min), database user + secret; idempotent
# create the access code (below), get the two owner grants, then:
bash deploy/deploy.sh   # Cloud Build -> 4 images, deploy 4 services, run the 2 jobs
```

`deploy/setup.sh` generates the database password, sets it on the Cloud SQL user and
stores the connection URL only in Secret Manager; nobody needs to know it. Settings
shared by both scripts (project, region, bucket, instance, tier, secret names, Gemini
model) are in `deploy/config.sh` and can be overridden from the environment.

## The access code

The code is chosen by a person and kept in Secret Manager (`arctrac-access-code`).
Create it once, with letters, digits and hyphens (surrounding whitespace is ignored):

```bash
printf '%s' '<code>' | gcloud secrets create arctrac-access-code --project arctrac-team \
    --replication-policy user-managed --locations us-central1 --data-file -
```

To change it, add a version (`gcloud secrets versions add arctrac-access-code --data-file -`)
and redeploy the frontend (`SKIP_BUILD=1 TAG=<tag> bash deploy/deploy.sh`); every browser
then has to enter the new code. Share the code with the teaching staff together with the
URL.

- **Browser**: any page without the code shows the code page. The right code sets an
  HttpOnly cookie for 30 days that holds an HMAC of the code, never the code itself;
  `/access/logout` clears it.
- **Scripts**: send the code in an `X-Access-Code` header. Without it, `/api/...`
  answers 401 and the request never reaches the backend.
- The gateway drops the cookie and the header before forwarding, and replaces any
  `Authorization` header with its own ID token for the backend.
- Locally (`docker compose`), the gate is off unless `ARCTRAC_ACCESS_CODE` is set in `.env`.

## Accounts and the demo sign-ins

Behind the access code, everyone signs in with their own account, created on the
sign-in page as a patient or a physical therapist. Passwords are stored as scrypt hashes
in Cloud SQL. A sign-in is an HttpOnly cookie (`arctrac_session`); the gateway passes on
that one cookie and nothing else. `ARCTRAC_REGISTRATION_OPEN=false` on the backend
closes sign-up.

The seed job always creates the demo patient. To also get the sign-ins `demo` (that
patient) and `demo-pt` (a therapist linked to it), keep a password of at least 8
characters in Secret Manager and name the secret when deploying:

```bash
printf '%s' '<password>' | gcloud secrets create arctrac-demo-password --project arctrac-team \
    --replication-policy user-managed --locations us-central1 --data-file -
DEMO_SECRET=arctrac-demo-password bash deploy/deploy.sh
```

Without `DEMO_SECRET` no demo sign-in exists. An existing password is never changed by
the seed.

The "Recovery technology" page reads recent articles from Europe PMC
(`www.ebi.ac.uk`); the backend fetches them at most once a day and keeps them in the
database. `ARCTRAC_NEWS_ENABLED=false` on the backend stops those calls.

## Redeploying

`bash deploy/deploy.sh` again: it builds the images at the current commit (tag = short
commit hash, `-dirty` with uncommitted changes), deploys each service as a new revision,
and reruns the two jobs. Cloud Build also starts the frontend image and imports the
gateway, so a broken image fails the build. Other forms:

```bash
SKIP_BUILD=1 TAG=<tag> bash deploy/deploy.sh      # redeploy images already built
gcloud run revisions list --service arctrac-backend --region us-central1
gcloud run services update-traffic arctrac-backend --region us-central1 \
    --to-revisions <revision>=100                 # roll back one service
```

The database can be stopped (`gcloud sql instances patch arctrac-db --activation-policy
NEVER`, and `ALWAYS` to start it again; the app fails while it is off), but for
`db-f1-micro` that saves little: a stopped instance still pays for its storage and, while
off, for its public IPv4 address, which costs about as much as the tiny instance itself.

## API

Base URL: the frontend's Cloud Run URL (`gcloud run services describe arctrac-frontend
--region us-central1 --format 'value(status.url)'`), with every API call under `/api/v1`
and the access code in an `X-Access-Code` header. Apart from the health checks and
`/api/v1/auth/*`, a call also needs a signed-in session: sign in once and send the cookie
back (`-c` and `-b` in the example). The table lists the patient's calls from Milestone 3;
the routes added since (chat, guide, news, handbooks, adherence, the therapist's
`/api/v1/therapist/...`) are in the Swagger page.

| Method and path | What it does |
|---|---|
| `GET /gateway/health` | no code needed: the gateway is up (`{"gateway": "ok"}`); it does not touch the backend, so the uptime check lets the backend scale to zero. `?deep=1` also checks the backend (`{"status": "ok", "gateway": "ok"}`, else 503). Not `/healthz`: Cloud Run reserves paths ending in "z" |
| `GET /api/v1/health` | the backend's liveness: `{"status": "ok", "service": "backend"}` |
| `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me` | sign in with JSON `username` and `password` (sets the cookie); sign out; the signed-in account |
| `GET /api/v1/patients/me` | the signed-in patient |
| `GET /api/v1/patients/me/plan` | the prescribed exercises and target angles |
| `POST /api/v1/sessions` | multipart `exercise` (`flexion`, `abduction`, `scaption`; `external_rotation` is accepted but not measured yet and comes back as `needs_retake`) + `video`; answers 202 with the session, analysis runs in the background |
| `GET /api/v1/sessions/{id}` | one session: status (`queued`, `processing`, then `complete`, `needs_retake` or `failed`), CV metrics, movement checks, recovery score, the agent's recommendation with citations |
| `GET /api/v1/sessions` | the patient's sessions |
| `DELETE /api/v1/sessions/{id}` | delete a session |
| `GET /api/v1/progress` | angle and score history per exercise |
| `GET` / `POST /api/v1/health-updates` | the patient's health notes |
| `PATCH /api/v1/patients/me/pt-contact` | the physical therapist's e-mail |
| `POST /api/v1/sessions/{id}/forward` | e-mail the report to the PT (503 while no SMTP server is configured) |

Example:

```bash
APP=$(gcloud run services describe arctrac-frontend --region us-central1 --format 'value(status.url)')
CODE='<access code>'
curl -s $APP/gateway/health                 # gateway only
curl -s "$APP/gateway/health?deep=1"        # and the backend (wakes it up)
curl -s -H "X-Access-Code: $CODE" $APP/api/v1/health
curl -s -c cookies.txt -H "X-Access-Code: $CODE" -H 'Content-Type: application/json' \
     -d '{"username": "<username>", "password": "<password>"}' $APP/api/v1/auth/login
curl -s -b cookies.txt -H "X-Access-Code: $CODE" -F exercise=flexion \
     -F video=@<your video>.mp4 $APP/api/v1/sessions
curl -s -b cookies.txt -H "X-Access-Code: $CODE" $APP/api/v1/sessions/<id>   # until "status" is no longer queued/processing
```

The FastAPI schema of the same API is at `http://localhost:8000/docs` when the stack runs
locally. Cloud Run accepts requests up to 32 MiB over HTTP/1, so a longer phone video has
to be trimmed or compressed first; uploading straight to Cloud Storage would lift the limit.

The private services answer only to an ID token of an account allowed to invoke them;
for a check from a laptop with Editor on the project:

```bash
BACKEND=$(gcloud run services describe arctrac-backend --region us-central1 --format 'value(status.url)')
curl -s -H "Authorization: Bearer $(gcloud auth print-identity-token)" $BACKEND/api/v1/health
```

## Monitoring and logs

Cloud Run sends every container's stdout and stderr to Cloud Logging, plus one request
log entry per request (method, URL, status, latency, size). What each service logs:

| Service | Log lines |
|---|---|
| frontend | uvicorn's access log: every request with its status, including 401s for a missing or wrong code |
| backend | a session whose analysis failed, with the traceback (`app.services.pipeline`), SMTP errors |
| cv | one line per analysis: file, exercise, seconds, side, camera view, peak, reps, quality, issues, flagged movement checks |
| agent | retrieval, Gemini calls and their retries, verifier corrections, template fallbacks, `service_issues` (Vertex unavailable) |
| jobs | the literature sync's plan and report; the seed |

Where to look:

- **Logs Explorer** (console, Logging > Logs Explorer), query
  `resource.type="cloud_run_revision" AND resource.labels.service_name="arctrac-backend"`;
  add `severity>=ERROR` for errors only, or use `resource.type="cloud_run_job"` for the jobs.
- **Command line**: `gcloud logging read 'resource.labels.service_name="arctrac-cv"' --limit 20`
  or `gcloud run services logs read arctrac-agent --region us-central1 --limit 50`.
- **Metrics** (console, Cloud Run > a service > Metrics): request count by response
  class, latency percentiles, instance count, CPU and memory, container start-ups.
- **Error Reporting** groups the Python tracebacks found in those logs.
- **Uptime check**: `bash deploy/monitoring.sh` (idempotent) creates `arctrac-app-health`,
  which calls `GET /gateway/health` on the frontend every 5 minutes from several regions
  (console: Monitoring > Uptime checks). It checks the public entry point only: a check
  that reached the backend would keep it running, and billing, around the clock; the
  backend's own errors show in its logs, metrics and Error Reporting. An e-mail alert on
  failures needs a notification channel, so it is added there by hand: the check's page >
  Create alert.

## Known limits

- Accounts are for a class demo: no e-mail verification, no password reset and no limit
  on sign-in attempts, with the shared access code in front of everything. Do not upload
  real patient videos.
- Requests over 32 MiB are rejected by Cloud Run (see API).
- "Send report to my PT" answers 503 until an SMTP server is configured (set the
  backend's `ARCTRAC_SMTP_*` variables; keep the password in Secret Manager). The local
  Mailpit inbox of docker compose has no Cloud Run counterpart: Cloud Run serves HTTP only.
- A service that has scaled to zero takes a few seconds to start (cv loads MediaPipe).
