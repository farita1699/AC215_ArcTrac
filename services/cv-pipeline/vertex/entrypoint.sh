#!/usr/bin/env bash
# Vertex AI job entrypoint (vertex/train.Dockerfile; the job comes from eval/vertex_finetune.py).
#
# SMOKE=1: run vertex/smoke.py on random images, with no UCO data.
# Otherwise:
#   1. Pull from the DVC remote the split's train folder (training subjects only) and the
#      base weights.
#   2. Run eval/uco_finetune.py on the GPU, logging to W&B.
#   3. Copy the weights and metrics/uco_finetune.json, once each, to $AIP_MODEL_DIR (the
#      run's folder in the private bucket).
# Frames stay in the container's temporary folder on the VM's own disk and are never
# written to /gcs. The W&B key is read from Secret Manager here and passed only to the
# training process. It is never printed: this script never uses `set -x`.
set -euo pipefail

REPO=/repo
PY=$REPO/services/cv-pipeline/.venv/bin/python
BASE=${BASE:-yolo26n}

log() { printf '[entrypoint %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

report_machine() {
  log "machine:"
  nvidia-smi || log "nvidia-smi is not available"
  "$PY" - <<'EOF' || true
import torch
ok = torch.cuda.is_available()
print("torch", torch.__version__, "built for CUDA", torch.version.cuda, "| cuda available:", ok)
if ok:
    print("device:", torch.cuda.get_device_name(0), "| arch list:", torch.cuda.get_arch_list())
EOF
  df -h /dev/shm /tmp || true
  id
}

# Print the W&B key. Only ever call this inside $( ) so the key lands in a variable.
# The job service account's token comes from the metadata server. On failure, only the
# HTTP status or the error type is reported, never a response body.
wandb_key() {
  "$PY" - "${WANDB_SECRET:?WANDB_SECRET (the secret resource name) is not set}" <<'EOF'
import base64, json, re, sys, time, urllib.error, urllib.request

name = sys.argv[1] if "/versions/" in sys.argv[1] else sys.argv[1] + "/versions/latest"
regional = re.search(r"/locations/([^/]+)/", name)
host = (f"secretmanager.{regional.group(1)}.rep.googleapis.com" if regional
        else "secretmanager.googleapis.com")
token_url = ("http://metadata.google.internal/computeMetadata/v1/instance/"
             "service-accounts/default/token")

def get(url, headers):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
        return json.load(r)

problem = "unknown"
for attempt in range(4):
    try:
        token = get(token_url, {"Metadata-Flavor": "Google"})["access_token"]
        data = get(f"https://{host}/v1/{name}:access",
                   {"Authorization": f"Bearer {token}"})["payload"]["data"]
        sys.stdout.write(base64.b64decode(data).decode("utf-8").strip())
        sys.exit(0)
    except urllib.error.HTTPError as exc:
        problem = f"HTTP {exc.code}"
        if exc.code in (400, 403, 404):
            break
    except Exception as exc:  # network, metadata server: retry
        problem = type(exc).__name__
    time.sleep(2 ** attempt)
sys.exit(f"could not read the W&B key from {name} ({problem})")
EOF
}

# Turn gs://bucket/path into the job's Cloud Storage mount, /gcs/bucket/path.
gcs_path() {
  case $1 in
    gs://*) printf '/gcs/%s' "${1#gs://}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# Copy each file that exists to $1 once: every write to /gcs uploads when the file closes.
copy_outputs() {
  local dest=$1 status=0 f
  shift
  mkdir -p "$dest" || return 1
  for f in "$@"; do
    if [[ -f $f ]]; then
      cp "$f" "$dest/" || status=1
    else
      log "not copied (missing): $f"
    fi
  done
  ls -l "$dest" || true
  return $status
}

main() {
  report_machine
  local key code=0
  key=$(wandb_key) || { log "no W&B key: stopping before any data is pulled"; exit 1; }
  log "W&B key read from Secret Manager (${WANDB_SECRET%%/versions/*})"
  cd "$REPO"

  if [[ ${SMOKE:-0} == 1 ]]; then
    log "smoke test: random images, no UCO data"
    if [[ -z ${AIP_MODEL_DIR:-} ]]; then
      log "AIP_MODEL_DIR is not set (the job has no baseOutputDirectory)"
      exit 1
    fi
    dvc pull "models/${BASE}-pose.pt.dvc"
    WANDB_API_KEY=$key "$PY" services/cv-pipeline/vertex/smoke.py --base "$BASE" \
      --out "$(gcs_path "$AIP_MODEL_DIR")" "$@" || code=$?
    log "smoke test exit code $code"
    exit $code
  fi

  if ! "$PY" -c 'import sys, torch; sys.exit(0 if torch.cuda.is_available() else 1)'; then
    log "CUDA is not available: stopping before any data is pulled"
    exit 1
  fi
  log "pulling the training subjects' clips and the ${BASE} base weights from the DVC remote"
  dvc pull data/processed/uco-flexion/train "models/${BASE}-pose.pt.dvc"

  WANDB_API_KEY=$key "$PY" services/cv-pipeline/eval/uco_finetune.py --device 0 --wandb "$@" \
    || code=$?
  unset key
  log "training exit code $code"

  if [[ -n ${AIP_MODEL_DIR:-} ]]; then
    copy_outputs "$(gcs_path "$AIP_MODEL_DIR")" "models/finetuned/${BASE}-pose-uco.pt" \
      metrics/uco_finetune.json || { log "copying the outputs failed"; [[ $code != 0 ]] || code=1; }
  else
    log "AIP_MODEL_DIR is not set: the outputs stay in the container"
  fi
  exit $code
}

main "$@"
