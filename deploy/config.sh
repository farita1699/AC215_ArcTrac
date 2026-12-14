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

# Kubernetes (GKE) deployment: deploy/k8s/cluster.sh and deploy/k8s/deploy.sh
# (docs/KUBERNETES.md). It uses the same images, Cloud SQL instance, bucket and secrets
# as the Cloud Run deployment above.
CLUSTER=${CLUSTER:-arctrac}
ZONE=${ZONE:-us-central1-a}                # a zonal cluster: one control plane, no fee for the first one
NODE_MACHINE=${NODE_MACHINE:-e2-standard-4}
NODE_COUNT=${NODE_COUNT:-2}                # nodes at the start; the pool grows to NODE_MAX under load
NODE_MAX=${NODE_MAX:-3}
NAMESPACE=arctrac                          # fixed: the manifests in deploy/k8s name it
IP_NAME=${IP_NAME:-arctrac-ip}             # the reserved public address of the load balancer
# The host name the certificate is issued for. Empty = <address>.sslip.io, a public DNS
# name that resolves to the address in it, so no domain has to be bought.
DOMAIN=${DOMAIN:-}
KUBECTL=${KUBECTL:-kubectl}
