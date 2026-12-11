#!/usr/bin/env bash
# Build ArcTrac's images with Cloud Build and (re)deploy everything to Cloud Run
# (docs/DEPLOYMENT.md). Run deploy/setup.sh once first.
#
#   deploy/deploy.sh                          build at the current commit, deploy, run the jobs
#   SKIP_BUILD=1 TAG=<tag> deploy/deploy.sh   redeploy images that are already built
#
# Only the frontend is public, and it asks for the access code (frontend/gateway/app.py).
# The backend, cv and agent are private: each accepts only calls with an ID token of an
# account allowed to invoke it, which the gateway and the backend attach. Order: cv and
# agent, then the backend with their URLs, then the seed and literature jobs, then the
# frontend with the backend's URL.
set -euo pipefail
export MSYS_NO_PATHCONV=1  # Git Bash on Windows: pass /paths through to gcloud unchanged
cd "$(dirname "$0")/.."
source deploy/config.sh

dirty=$([ -z "$(git status --porcelain)" ] || echo -dirty)
TAG=${TAG:-$(git rev-parse --short HEAD)$dirty}
SA=$(runtime_sa)
echo "== project $PROJECT, region $REGION, images $REGISTRY/*:$TAG, running as $SA"

if [ -z "${SKIP_BUILD:-}" ]; then
  # --region: the organisation allows US locations only, not Cloud Build's "global".
  "$GCLOUD" builds submit . --project "$PROJECT" --region "$REGION" \
    --config deploy/cloudbuild.yaml --substitutions "_REGISTRY=$REGISTRY,_TAG=$TAG"
fi

echo "== RAG sources -> gs://$BUCKET/literature"
"$GCLOUD" storage rsync data/literature "gs://$BUCKET/literature" --recursive \
  --delete-unmatched-destination-objects

url() { "$GCLOUD" run services describe "$1" --project "$PROJECT" --region "$REGION" \
          --format 'value(status.url)'; }
# Volumes are added on the first deploy only; later deploys keep them (adding one
# that exists is an error).
# VOLUME is then empty, and it is expanded as ${VOLUME[@]+"${VOLUME[@]}"}: under
# `set -u`, bash before 4.4 (the bash that comes with macOS) stops on a plain
# "${VOLUME[@]}" of an empty array.
# (No spaces inside gcloud arguments: on Windows gcloud.cmd splits them.)
has_volume() { "$GCLOUD" run "$1" describe "$2" --project "$PROJECT" --region "$REGION" \
                 --format 'value(spec.template.spec.volumes[].name,spec.template.spec.template.spec.volumes[].name)' \
                 2>/dev/null | grep -qw "$3"; }

RUN=(--project "$PROJECT" --region "$REGION" --service-account "$SA")
DB=(--add-cloudsql-instances "$SQL_CONNECTION" --set-secrets "ARCTRAC_DATABASE_URL=$DB_SECRET:latest")
DB_JOB=(--set-cloudsql-instances "$SQL_CONNECTION" --set-secrets "ARCTRAC_DATABASE_URL=$DB_SECRET:latest")
AGENT_ENV="GOOGLE_CLOUD_PROJECT=$PROJECT,GOOGLE_CLOUD_LOCATION=global,ARCTRAC_GEMINI_MODEL=$GEMINI_MODEL"
AGENT_ENV="$AGENT_ENV,ARCTRAC_RERANK=1,ARCTRAC_LITERATURE_SYNC=0"

echo "== cv (private: only the backend calls it)"
"$GCLOUD" run deploy arctrac-cv "${RUN[@]}" --image "$REGISTRY/cv:$TAG" --port 8001 \
  --cpu 2 --memory 2Gi --concurrency 2 --max-instances 3 --timeout 300 --no-allow-unauthenticated

echo "== agent (private)"
# Gemini, embeddings and the reranker run on Vertex AI in this project as the service
# account: no key file. The RAG index is filled by the arctrac-literature-sync job.
"$GCLOUD" run deploy arctrac-agent "${RUN[@]}" "${DB[@]}" --image "$REGISTRY/agent:$TAG" \
  --port 8002 --cpu 1 --memory 1Gi --max-instances 3 --timeout 300 --no-allow-unauthenticated \
  --set-env-vars "$AGENT_ENV"

echo "== backend (private: only the frontend gateway calls it)"
# POST /sessions answers 202 and analyses in a background task, so the CPU must stay
# allocated after the response (--no-cpu-throttling); Cloud Run would otherwise
# throttle it and the analysis would stall. Videos go to the bucket through a
# Cloud Storage volume at ARCTRAC_VIDEO_DIR, so the code needs no GCS client.
VOLUME=()
has_volume services arctrac-backend videos || VOLUME=(
  --add-volume "name=videos,type=cloud-storage,bucket=$BUCKET,mount-options=only-dir=videos"
  --add-volume-mount "volume=videos,mount-path=/data/videos")
"$GCLOUD" run deploy arctrac-backend "${RUN[@]}" "${DB[@]}" ${VOLUME[@]+"${VOLUME[@]}"} \
  --image "$REGISTRY/backend:$TAG" --port 8000 --cpu 1 --memory 1Gi --max-instances 3 \
  --timeout 300 --execution-environment gen2 --no-cpu-throttling --no-allow-unauthenticated \
  --set-env-vars "ARCTRAC_CV_SERVICE_URL=$(url arctrac-cv),ARCTRAC_AGENT_SERVICE_URL=$(url arctrac-agent),ARCTRAC_SERVICE_AUTH=true,ARCTRAC_VIDEO_DIR=/data/videos"

echo "== jobs: demo patient (idempotent), RAG index (re-embeds only changed sources)"
# With DEMO_SECRET set (deploy/config.sh), the seed also creates the demo sign-ins.
SEED_SECRETS="ARCTRAC_DATABASE_URL=$DB_SECRET:latest"
[ -z "${DEMO_SECRET:-}" ] || SEED_SECRETS="$SEED_SECRETS,ARCTRAC_DEMO_PASSWORD=$DEMO_SECRET:latest"
"$GCLOUD" run jobs deploy arctrac-seed "${RUN[@]}" --set-cloudsql-instances "$SQL_CONNECTION" \
  --set-secrets "$SEED_SECRETS" --image "$REGISTRY/backend:$TAG" \
  --command uv --args run,--no-sync,python,-m,app.seed --max-retries 0 --task-timeout 300
VOLUME=()
has_volume jobs arctrac-literature-sync literature || VOLUME=(
  --add-volume "name=literature,type=cloud-storage,bucket=$BUCKET,readonly=true,mount-options=only-dir=literature"
  --add-volume-mount "volume=literature,mount-path=/data/literature")
"$GCLOUD" run jobs deploy arctrac-literature-sync "${RUN[@]}" "${DB_JOB[@]}" ${VOLUME[@]+"${VOLUME[@]}"} \
  --image "$REGISTRY/agent:$TAG" --set-env-vars "$AGENT_ENV" --memory 1Gi \
  --command uv --args run,--no-sync,python,-m,app.sync,/data/literature \
  --max-retries 0 --task-timeout 1800
"$GCLOUD" run jobs execute arctrac-seed --project "$PROJECT" --region "$REGION" --wait
"$GCLOUD" run jobs execute arctrac-literature-sync --project "$PROJECT" --region "$REGION" --wait

# Last, so the public entry point opens on a seeded database and a filled RAG index.
echo "== frontend (public, behind the access code)"
"$GCLOUD" run deploy arctrac-frontend "${RUN[@]}" --image "$REGISTRY/frontend:$TAG" --port 80 \
  --cpu 1 --memory 512Mi --max-instances 3 --timeout 300 --allow-unauthenticated \
  --set-secrets "ACCESS_CODE=$ACCESS_SECRET:latest" \
  --set-env-vars "BACKEND_URL=$(url arctrac-backend),SERVICE_AUTH=true"

FRONTEND=$(url arctrac-frontend)
cat <<EOF

Deployed $TAG.
  app:    $FRONTEND                 (asks for the access code)
  API:    $FRONTEND/api/v1/health   (header X-Access-Code: <code>)
  health: $FRONTEND/gateway/health   (no code; add ?deep=1 to check the backend too)
If the app answers 403 Forbidden, the frontend is not public yet: a project owner (or
anyone with roles/run.admin) runs, once,
  gcloud run services add-iam-policy-binding arctrac-frontend --project $PROJECT \\
    --region $REGION --member allUsers --role roles/run.invoker
EOF
