# Shared settings for deploy/setup.sh and deploy/deploy.sh (docs/DEPLOYMENT.md).
# Override any of them from the environment, e.g. REGION=us-east1 deploy/deploy.sh.

PROJECT=${PROJECT:-arctrac-team}
REGION=${REGION:-us-central1}
REPO=${REPO:-arctrac}                      # Artifact Registry Docker repository
REGISTRY="$REGION-docker.pkg.dev/$PROJECT/$REPO"
BUCKET=${BUCKET:-arctrac-team-app}         # uploaded videos (videos/) and the RAG sources (literature/)
SQL_INSTANCE=${SQL_INSTANCE:-arctrac-db}   # Cloud SQL, Postgres 16 + pgvector
SQL_TIER=${SQL_TIER:-db-f1-micro}
DB_NAME=${DB_NAME:-arctrac}
DB_USER=${DB_USER:-arctrac}
DB_SECRET=${DB_SECRET:-arctrac-database-url}  # Secret Manager: the backend's and agent's ARCTRAC_DATABASE_URL
ACCESS_SECRET=${ACCESS_SECRET:-arctrac-access-code}  # Secret Manager: the code that unlocks the app
# Optional. Secret Manager: the password for the demo sign-ins `demo` and `demo-pt`.
# Empty = the seed job creates no demo sign-in (people create their own accounts).
DEMO_SECRET=${DEMO_SECRET:-}
GEMINI_MODEL=${GEMINI_MODEL:-gemini-3.5-flash}
GCLOUD=${GCLOUD:-gcloud}

SQL_CONNECTION="$PROJECT:$REGION:$SQL_INSTANCE"

# Every service and job runs as the project's default compute service account. It
# holds Editor here, which covers Cloud SQL, the bucket, Vertex AI and calling the
# private services; reading the secrets needs roles/secretmanager.secretAccessor on
# top (granted once by a project owner, docs/DEPLOYMENT.md).
project_number() { "$GCLOUD" projects describe "$PROJECT" --format='value(projectNumber)'; }
runtime_sa() { echo "$(project_number)-compute@developer.gserviceaccount.com"; }
