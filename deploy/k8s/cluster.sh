#!/usr/bin/env bash
# One-time setup of the Kubernetes cluster on GKE (docs/KUBERNETES.md): the cluster, the
# reserved public address, and kubectl's credentials. Safe to rerun: each step skips
# what already exists. It builds on deploy/setup.sh (image repository, Cloud SQL, bucket
# and secrets), which the Cloud Run deployment has already run.
#
#   deploy/k8s/cluster.sh          (then deploy/k8s/deploy.sh)
#   deploy/k8s/cluster.sh delete   remove the cluster and the address (stops the billing)
set -euo pipefail
export MSYS_NO_PATHCONV=1  # Git Bash on Windows: pass /paths through to gcloud unchanged
cd "$(dirname "$0")/../.."
source deploy/config.sh

exists() { "$@" >/dev/null 2>&1; }

if [ "${1:-}" = delete ]; then
  "$GCLOUD" container clusters delete "$CLUSTER" --project "$PROJECT" --zone "$ZONE"
  "$GCLOUD" compute addresses delete "$IP_NAME" --project "$PROJECT" --global
  echo "Deleted. The video disk is deleted with the cluster; Cloud SQL, the bucket and the images stay."
  exit 0
fi

# kubectl signs in to GKE through this plugin; without it every kubectl call fails.
exists gke-gcloud-auth-plugin --version || exists gke-gcloud-auth-plugin.exe --version || {
  echo "Install the GKE sign-in plugin first:  gcloud components install gke-gcloud-auth-plugin" >&2
  exit 1
}

echo "== APIs"
"$GCLOUD" services enable --project "$PROJECT" container.googleapis.com compute.googleapis.com

echo "== cluster $CLUSTER ($ZONE, $NODE_COUNT x $NODE_MACHINE; creating one takes about 8 minutes)"
# The nodes run as the service account the Cloud Run services use ($(runtime_sa)), so
# the pods reach Cloud SQL, Vertex AI, the bucket and the secrets with the grants that
# account already has: no new IAM binding, which an Editor could not add.
#   --scopes cloud-platform   let that account's roles decide, not the VM's access scopes
#   --enable-dataplane-v2     enforces the network policies in deploy/k8s/network.yaml
#   --enable-ip-alias         pod addresses the load balancer can send to directly
exists "$GCLOUD" container clusters describe "$CLUSTER" --project "$PROJECT" --zone "$ZONE" ||
  "$GCLOUD" container clusters create "$CLUSTER" --project "$PROJECT" --zone "$ZONE" \
    --release-channel regular --machine-type "$NODE_MACHINE" --disk-size 50 \
    --num-nodes "$NODE_COUNT" --enable-autoscaling --min-nodes 1 --max-nodes "$NODE_MAX" \
    --service-account "$(runtime_sa)" --scopes cloud-platform \
    --enable-ip-alias --enable-dataplane-v2 \
    --logging SYSTEM,WORKLOAD --monitoring SYSTEM

echo "== public address $IP_NAME"
exists "$GCLOUD" compute addresses describe "$IP_NAME" --project "$PROJECT" --global ||
  "$GCLOUD" compute addresses create "$IP_NAME" --project "$PROJECT" --global
IP=$("$GCLOUD" compute addresses describe "$IP_NAME" --project "$PROJECT" --global --format 'value(address)')

echo "== kubectl credentials"
"$GCLOUD" container clusters get-credentials "$CLUSTER" --project "$PROJECT" --zone "$ZONE"
"$KUBECTL" get nodes

cat <<EOF2

Cluster ready. Public address: $IP (host name ${DOMAIN:-$IP.sslip.io}).
Next:  deploy/k8s/deploy.sh
EOF2
