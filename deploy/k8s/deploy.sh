#!/usr/bin/env bash
# Build ArcTrac's images and roll them out to the Kubernetes cluster (docs/KUBERNETES.md).
# Run deploy/k8s/cluster.sh once first.
#
#   deploy/k8s/deploy.sh                          build at the current commit, then deploy
#   SKIP_BUILD=1 TAG=<tag> deploy/k8s/deploy.sh   deploy images that are already built
#   RENDER_ONLY=1 deploy/k8s/deploy.sh            print the manifests, change nothing
#
# Order: the model gate (a model below its thresholds is not deployed), the images, the
# settings, the seed and literature jobs, then the four services and the load balancer.
set -euo pipefail
export MSYS_NO_PATHCONV=1  # Git Bash on Windows: pass /paths through to gcloud unchanged
cd "$(dirname "$0")/../.."
source deploy/config.sh
K8S=deploy/k8s

dirty=$([ -z "$(git status --porcelain)" ] || echo -dirty)
TAG=${TAG:-$(git rev-parse --short HEAD)$dirty}

# Fills the names of deploy/config.sh into the manifests.
# Each file starts a new YAML document: without the separator the last object of one
# file and the first of the next would be read as one.
render() {
  local file
  for file in "$@"; do
    echo "---"
    sed -e "s|__REGISTRY__|$REGISTRY|g" -e "s|__TAG__|$TAG|g" -e "s|__PROJECT__|$PROJECT|g" \
        -e "s|__SQL_CONNECTION__|$SQL_CONNECTION|g" -e "s|__BUCKET__|$BUCKET|g" \
        -e "s|__DB_SECRET__|$DB_SECRET|g" -e "s|__ACCESS_SECRET__|$ACCESS_SECRET|g" \
        -e "s|__GEMINI_MODEL__|$GEMINI_MODEL|g" -e "s|__IP_NAME__|$IP_NAME|g" \
        -e "s|__DOMAIN__|$DOMAIN|g" "$file"
  done
}

if [ -n "${RENDER_ONLY:-}" ]; then
  DOMAIN=${DOMAIN:-arctrac.example.com}
  for f in base backend cv agent frontend network ingress jobs; do render "$K8S/$f.yaml"; done
  exit 0
fi

echo "== model gate (params.yaml, model_gate)"
# Fails, and stops the deploy, when the model the CV image serves is below a threshold.
GATE=(uv run --no-project --with pyyaml python scripts/model_gate.py)
"${GATE[@]}" --group serving
POSE_MODEL=$("${GATE[@]}" --serving-model)

echo "== project $PROJECT, cluster $CLUSTER ($ZONE), images $REGISTRY/*:$TAG, pose model $POSE_MODEL"
if [ -z "${SKIP_BUILD:-}" ]; then
  "$GCLOUD" builds submit . --project "$PROJECT" --region "$REGION" --config deploy/cloudbuild.yaml \
    --substitutions "_REGISTRY=$REGISTRY,_TAG=$TAG,_POSE_MODEL=$POSE_MODEL"
fi

"$GCLOUD" container clusters get-credentials "$CLUSTER" --project "$PROJECT" --zone "$ZONE"
IP=$("$GCLOUD" compute addresses describe "$IP_NAME" --project "$PROJECT" --global --format 'value(address)')
DOMAIN=${DOMAIN:-$IP.sslip.io}
KC=("$KUBECTL" -n "$NAMESPACE")

echo "== RAG sources -> gs://$BUCKET/literature"
"$GCLOUD" storage rsync data/literature "gs://$BUCKET/literature" --recursive \
  --delete-unmatched-destination-objects

echo "== namespace, settings, network policies"
render "$K8S/base.yaml" "$K8S/network.yaml" | "$KUBECTL" apply -f -

echo "== jobs: demo patient (idempotent), RAG index (re-embeds only changed sources)"
"${KC[@]}" delete job arctrac-seed arctrac-literature-sync --ignore-not-found
render "$K8S/jobs.yaml" | "$KUBECTL" apply -f -
for job in arctrac-seed arctrac-literature-sync; do
  "${KC[@]}" wait --for=condition=complete --timeout=1800s "job/$job" || {
    "${KC[@]}" logs "job/$job" --all-containers --tail=40 || true
    echo "job $job did not finish: see the log lines above" >&2
    exit 1
  }
done

echo "== services"
render "$K8S/backend.yaml" "$K8S/cv.yaml" "$K8S/agent.yaml" "$K8S/frontend.yaml" | "$KUBECTL" apply -f -
for d in arctrac-cv arctrac-agent arctrac-backend arctrac-frontend; do
  "${KC[@]}" rollout status "deployment/$d" --timeout=600s
done

# Last, so the public entry point opens on a seeded database and running services.
echo "== load balancer and certificate for $DOMAIN"
render "$K8S/ingress.yaml" | "$KUBECTL" apply -f -

"${KC[@]}" get deployments,pods -o wide
cat <<EOF2

Deployed $TAG to $CLUSTER.
  app:     https://$DOMAIN            (asks for the access code)
           http://$IP                 (answers first; no camera without HTTPS)
  health:  http://$IP/gateway/health  (no code; add ?deep=1 to check the backend too)
A new load balancer needs about 5 minutes before it answers, and the certificate 15 to
60 minutes more:   kubectl -n $NAMESPACE get ingress,managedcertificate
Scale a service:   kubectl -n $NAMESPACE scale deployment/arctrac-cv --replicas=3
EOF2
