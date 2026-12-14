# ML workflow: retraining, evaluation and the model gate

How a change to the data or the code becomes a retrained and re-scored pose model, and
what decides whether a model may be deployed.

```
push to main ──▶ plan ──▶ preprocess ──▶ train ──▶ evaluate ──▶ model gate ──▶ DVC remote + pull request ──▶ deploy
                 what       subject       Vertex AI    every model    thresholds       weights, landmark caches,     gate again,
                 changed?   splits        GPU job      vs motion      in params.yaml   dvc.lock, metrics, reports    then rollout
                                          (only on     capture
                                          retrain)
```

| Step | What runs | Where it is defined |
|---|---|---|
| Plan | compares the pushed commits and decides: retrain, evaluate, or nothing | [`scripts/ml_plan.py`](../scripts/ml_plan.py) |
| Preprocess | fixed train/test splits by subject (`uco-flexion-split`, `rehab24-abduction-split`) | [`dvc.yaml`](../dvc.yaml) |
| Train | YOLO26n-pose fine-tuned on the training subjects in a Vertex AI GPU job, logged to W&B (`uco-finetune`) | [`dvc.yaml`](../dvc.yaml), `make finetune-yolo` |
| Evaluate | every model through the CV service's own code, scored against motion capture (`uco-eval`, `rehab24-eval`) | [`dvc.yaml`](../dvc.yaml), `make eval-cv`, `make eval-rehab24` |
| Gate | every threshold must hold, otherwise the run fails | [`scripts/model_gate.py`](../scripts/model_gate.py), [`params.yaml`](../params.yaml) `model_gate` |
| Publish | weights and landmark caches to the DVC remote; a pull request with `dvc.lock`, `metrics/` and the reports | [`.github/workflows/ml.yml`](../.github/workflows/ml.yml) |
| Deploy | the gate once more, then the image build and the rollout | [`deploy/k8s/deploy.sh`](../deploy/k8s/deploy.sh) |

The whole of it is the GitHub Actions workflow
[`.github/workflows/ml.yml`](../.github/workflows/ml.yml). The stages themselves, their
inputs and their settings are described in the README ("Run the ML pipeline") and in
[`docs/cv/README.md`](cv/README.md).

## What triggers a run

The workflow starts on a push to `main` that touches the data pointers
(`data/raw/*.dvc`, `models/*.dvc`), `params.yaml`, `dvc.yaml` or the CV code, and by hand
from the Actions tab. Its first job asks `scripts/ml_plan.py` what the change means. The
script reads the pipeline's own description: it follows the dependencies of the stages
in `dvc.yaml` back to their source files, so a new stage or dependency is picked up
without editing the script.

| Change | Retrain | Evaluate |
|---|---|---|
| New training data or labels (`data/raw/uco-phyrehab.dvc`, `ucophyrehab2_data.jsonl.dvc`), another base model file | yes | yes |
| Training code (`eval/uco_finetune.py`, `eval/vertex_finetune.py`, `vertex/`) | yes | yes |
| Training settings (`uco.finetune`, `uco_split` in `params.yaml`) | yes | yes |
| The CV service's measuring code (`app/`), the scoring code, evaluation data or settings | no | yes |
| A lock file alone, the W&B or Vertex AI machine settings, the gate's thresholds, anything else | no | no |

A retrain is a paid GPU run of about an hour, so it is kept for changes to what the
model learns from. A change to the service's angle code alone re-scores the models but
does not retrain. From the Actions tab the retrain can be forced (`always`) or held back
(`never`).

Try the decision locally: `uv run --no-project --with pyyaml python scripts/ml_plan.py --base HEAD~1`.

## The model gate

`scripts/model_gate.py` (`make model-gate`) reads the metrics files the evaluation
writes and checks them against the thresholds in `params.yaml`. It exits with an error
when a check fails or a number is missing, and prints a table of every check.

### Serving model

The CV image is built with MediaPipe Pose Landmarker `full` (`model_gate.serving_model`).
Every check below must hold for it.

| Metric | Data | Threshold | `full` now |
|---|---|---|---|
| Keypoints within 0.2 of the torso length (`pck_0_2`) | UCO flexion, 27 subjects | at least 0.50 | 0.563 |
| Median error of the arm angle (`arm_angle_error_deg`) | UCO | at most 8.0° | 6.5° |
| Usable videos the quality gate lets through (`as_is.gate_pass_rate`) | UCO | at least 0.85 | 0.911 |
| Videos with the exact repetition count (`as_is.rep_exact_rate`) | UCO | at least 0.80 | 0.868 |
| Videos with the right arm side (`as_is.side_correct_rate`) | UCO | at least 0.85 | 0.904 |
| CPU time per sampled frame (`cpu_total_ms_per_frame`) | UCO | at most 33 ms | 10.09 ms |
| Per-frame angle error (`frame_mae_deg`) | REHAB24-6 abduction, 9 subjects | at most 18.0° | 14.9° |
| Videos the quality gate lets through (`gate_pass_rate`) | REHAB24-6 | at least 0.80 | 0.885 |
| The image is built with the checked model (`ARG POSE_MODEL` in the CV Dockerfile) | | equal | `full` |

How the thresholds were chosen: each leaves a margin below what `full` scored when the
gate was added, wide enough for run-to-run noise and narrow enough that a real drop
fails. The speed limit is half of the 67 ms between two sampled frames (15 per second),
so an analysis never takes longer than the clip. The thresholds separate the models as
intended: `heavy` passes all of them, `lite` fails four (keypoints 0.486, quality gate
0.789, repetitions 0.774, arm side 0.778). To see what another model would do:
`python scripts/model_gate.py --model lite --group serving`.

Changing the serving model is therefore one reviewed change: set
`model_gate.serving_model` and `ARG POSE_MODEL`, and the gate decides on the committed
numbers whether it may ship. Live coaching in the browser loads `full` as well
(`frontend/scripts/pose-assets.mjs`) and has to follow, or the two would measure with
different models.

### Fine-tuned candidate

The fine-tuned YOLO26n-pose is a candidate, not the serving model. Its checks decide
whether a retrain's weights are published to the DVC remote and proposed in a pull
request.

| Metric | Threshold | Now |
|---|---|---|
| `pck_0_2` on the validation fold | at least 0.80 | 0.914 |
| `pck_0_2` on the 6 held-out subjects | at least 0.80 | 0.94 |
| `pck_0_2` on the held-out subjects, against the model it started from | better by at least 0.05 | 0.94 against 0.568 |
| Arm angle error on the held-out subjects, against the model it started from | no worse | 4.9° against 7.0° |

### Where the gate is enforced

1. **CI**, job `model-gate` in [`ci.yml`](../.github/workflows/ci.yml), on every push and
   pull request. It reads the committed metrics, so it needs no data and no credentials.
   A pull request that brings metrics below a threshold, or changes the serving model to
   one that is, cannot pass.
2. **The ML workflow**, after the evaluation. A failed gate ends the run before anything
   is pushed to the DVC remote or proposed.
3. **The deploy script**, first step of `deploy/k8s/deploy.sh`. It also takes the name of
   the model to build the CV image with from the gate.

## Setting up the workflow

The `plan` job and the CI gate run without any secret. The `pipeline` job reads the
team's private data, so it needs:

- Repository secret `GCP_SA_KEY`: the JSON key of a service account that may read and
  write the DVC bucket (`gs://arctrac-team-dvc`), submit Cloud Build builds, start the
  Vertex AI job and act as the training service account. Without the secret the job is
  skipped with a notice.
- Optional secret `WANDB_API_KEY`, to log the evaluation numbers to W&B. The training job
  reads its own key from Secret Manager.
- In the repository's Actions settings, "Allow GitHub Actions to create and approve pull
  requests", for the pull request with the results.

## Known limits

- The `pipeline` job has not run on GitHub yet: it needs the secret above. The plan, the
  gate and the DVC stages it calls are each tested or in use; the job that strings them
  together on a GitHub runner is not.
- The retrained model is not served. The service runs MediaPipe because it is several
  times faster on a CPU and its licence allows it; the fine-tune shows how much accuracy
  task-specific training adds, and its gate keeps a bad run out of the model store.
- The gate reads metrics files that people commit. It trusts that they come from the
  pipeline; `dvc.lock` records the inputs they were computed from, and `dvc status` shows
  when the two no longer match.
- Retrieval and feedback quality of the agent ([`docs/retrieval`](retrieval/),
  [`docs/eval`](eval/)) are measured by `make eval` and `make eval-feedback` but are not
  part of the gate: their reports are Markdown, not metrics files.
- A GitHub job may run for 6 hours. The fine-tune of November 2026 took about one; a much
  larger one would have to be started from a workstation with `make finetune-yolo`.
