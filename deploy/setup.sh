#!/usr/bin/env bash
# One-time Google Cloud setup for the Cloud Run deployment (docs/DEPLOYMENT.md):
# APIs, the image repository, the app bucket, Cloud SQL (Postgres 16 + pgvector) and
# the database secret. Safe to rerun: each step skips what already exists.
#
#   deploy/setup.sh        (then deploy/deploy.sh)
set -euo pipefail
export MSYS_NO_PATHCONV=1  # Git Bash on Windows: pass /paths through to gcloud unchanged
cd "$(dirname "$0")/.."
source deploy/config.sh

exists() { "$@" >/dev/null 2>&1; }

echo "== APIs"
"$GCLOUD" services enable --project "$PROJECT" \
  run.googleapis.com sqladmin.googleapis.com artifactregistry.googleapis.com \
  cloudbuild.googleapis.com secretmanager.googleapis.com aiplatform.googleapis.com \
  discoveryengine.googleapis.com logging.googleapis.com monitoring.googleapis.com

echo "== Artifact Registry repository $REPO"
exists "$GCLOUD" artifacts repositories describe "$REPO" --project "$PROJECT" --location "$REGION" ||
  "$GCLOUD" artifacts repositories create "$REPO" --project "$PROJECT" --location "$REGION" \
    --repository-format docker

echo "== bucket gs://$BUCKET"
exists "$GCLOUD" storage buckets describe "gs://$BUCKET" --project "$PROJECT" ||
  "$GCLOUD" storage buckets create "gs://$BUCKET" --project "$PROJECT" --location "$REGION" \
    --uniform-bucket-level-access --public-access-prevention
# Cloud Run mounts gs://$BUCKET/videos into the backend; make sure the folder exists.
exists "$GCLOUD" storage objects describe "gs://$BUCKET/videos/.keep" ||
  printf '' | "$GCLOUD" storage cp - "gs://$BUCKET/videos/.keep"

echo "== Cloud SQL $SQL_INSTANCE ($SQL_TIER; creating one takes about 10 minutes)"
exists "$GCLOUD" sql instances describe "$SQL_INSTANCE" --project "$PROJECT" ||
  "$GCLOUD" sql instances create "$SQL_INSTANCE" --project "$PROJECT" --region "$REGION" \
    --database-version POSTGRES_16 --edition enterprise --tier "$SQL_TIER" \
    --storage-type SSD --storage-size 10 --availability-type zonal --no-backup
exists "$GCLOUD" sql databases describe "$DB_NAME" --instance "$SQL_INSTANCE" --project "$PROJECT" ||
  "$GCLOUD" sql databases create "$DB_NAME" --instance "$SQL_INSTANCE" --project "$PROJECT"

echo "== database user and secret $DB_SECRET"
# A random password, set on the database user and stored only in Secret Manager (never
# printed or written to disk). The URL reaches Cloud SQL through the Unix socket that
# Cloud Run mounts for --add-cloudsql-instances. Rerunning keeps the existing secret.
if ! exists "$GCLOUD" secrets describe "$DB_SECRET" --project "$PROJECT"; then
  pw=$(openssl rand -hex 24)
  if exists "$GCLOUD" sql users describe "$DB_USER" --instance "$SQL_INSTANCE" --project "$PROJECT"; then
    "$GCLOUD" sql users set-password "$DB_USER" --instance "$SQL_INSTANCE" --project "$PROJECT" \
      --password "$pw" >/dev/null
  else
    "$GCLOUD" sql users create "$DB_USER" --instance "$SQL_INSTANCE" --project "$PROJECT" \
      --password "$pw" >/dev/null
  fi
  # Stored in $REGION only: the organisation allows US locations, not "global"
  # (automatic replication).
  printf 'postgresql+psycopg://%s:%s@/%s?host=/cloudsql/%s' "$DB_USER" "$pw" "$DB_NAME" "$SQL_CONNECTION" |
    "$GCLOUD" secrets create "$DB_SECRET" --project "$PROJECT" \
      --replication-policy user-managed --locations "$REGION" --data-file -
  unset pw
fi

echo "== access code secret $ACCESS_SECRET"
# The code is chosen by a person, not generated here; create it once (letters, digits
# and hyphens; surrounding whitespace is ignored), then share it with whoever may use
# the app. A new version changes the code (redeploy the frontend to pick it up).
if ! exists "$GCLOUD" secrets describe "$ACCESS_SECRET" --project "$PROJECT"; then
  cat <<EOF
Not created yet. Create it with your own code, e.g.
  printf '%s' '<your code>' | gcloud secrets create $ACCESS_SECRET --project $PROJECT \\
    --replication-policy user-managed --locations $REGION --data-file -
EOF
fi

SA=$(runtime_sa)
cat <<EOF

Setup done. Two grants need a project owner once (an Editor cannot set IAM policy):
  gcloud projects add-iam-policy-binding $PROJECT \\
    --member serviceAccount:$SA --role roles/secretmanager.secretAccessor
  gcloud projects add-iam-policy-binding $PROJECT \\
    --member user:<deployer's email> --role roles/run.admin
The first lets the services read $DB_SECRET and $ACCESS_SECRET (for just those two,
use gcloud secrets add-iam-policy-binding <secret> with the same member and role);
the second lets deploy/deploy.sh make the frontend public. Then run deploy/deploy.sh.
EOF
