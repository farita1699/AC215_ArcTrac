# Vertex AI fine-tuning image

`eval/vertex_finetune.py` (stage `uco-finetune`, `make finetune-yolo`) runs
`eval/uco_finetune.py` in a Vertex AI GPU job of the team's private project
`arctrac-team` (us-central1; settings: `params.yaml` `vertex`).

- `train.Dockerfile`: the image. Python 3.12 with the locked `eval` environment, CUDA
  torch of the locked version (installed after the lock, which pins CPU torch on
  Linux), and DVC. It is built by Cloud Build from an explicit allowlist of code and DVC
  pointer files, so no data, weights, `.env` or secrets are ever in it.
- `entrypoint.sh`: reads the W&B key from Secret Manager (never printed), checks CUDA,
  pulls only the split's train folder and the base weights from the DVC remote, trains,
  and copies the weights and `metrics/uco_finetune.json` to the run's folder in
  `gs://arctrac-team-vertex/runs/`.
- `smoke.py`: one epoch on random images, no UCO data, to check the image, GPU, key, W&B
  and output path.

Run `make finetune-yolo-smoke` first, then `make finetune-yolo` (then `make data-push`
and commit `dvc.lock`). Frames are decoded onto the job VM's own disk and deleted with
it; W&B gets numbers and tables only; the weights stay in the private bucket. Jobs run
on a standard T4 (`strategy: STANDARD`, quota granted 2026-11-12); `strategy: SPOT` is
cheaper but us-central1 often has no Spot T4 free, and a preempted or stocked-out job is
resubmitted (`retries`) and starts again from scratch. n1-standard-8 + T4 costs about
$0.4-0.9 per hour; the 10-epoch run (job 6755659277987217408) took 52 minutes on the
GPU, about 75 minutes with the image build. `gcloud ai custom-jobs stream-logs
<job>` follows a job; `vertex_finetune.py --attach <job>` collects one later.
