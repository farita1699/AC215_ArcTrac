#!/usr/bin/env bash
# Uptime check on the deployed app (docs/DEPLOYMENT.md, Monitoring and logs): Cloud
# Monitoring calls GET /gateway/health on the frontend every 5 minutes from several
# regions. That endpoint stops at the gateway on purpose: a check that reached the
# backend (billed while an instance runs) would keep it from ever scaling to zero.
# Safe to rerun. An alert on failures needs a notification channel (someone's e-mail),
# so it is added in the console: Monitoring > Uptime checks > arctrac-app-health >
# Create alert.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
source deploy/config.sh

NAME=arctrac-app-health
HOST=$("$GCLOUD" run services describe arctrac-frontend --project "$PROJECT" --region "$REGION" \
         --format 'value(status.url)' | sed 's#^https://##')
if "$GCLOUD" monitoring uptime list-configs --project "$PROJECT" \
     --filter "displayName=$NAME" --format 'value(name)' | grep -q .; then
  echo "uptime check $NAME exists"
else
  "$GCLOUD" monitoring uptime create "$NAME" --project "$PROJECT" \
    --resource-type uptime-url --resource-labels "host=$HOST,project_id=$PROJECT" \
    --protocol https --path /gateway/health --period 5 --timeout 10
fi
"$GCLOUD" monitoring uptime list-configs --project "$PROJECT" --filter "displayName=$NAME" \
  --format 'table(displayName,monitoredResource.labels.host,httpCheck.path,period)'
