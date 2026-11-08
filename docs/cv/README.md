# CV pipeline: pose estimation baseline

`services/cv-pipeline` turns an exercise video into the numbers the backend
scores: peak and mean shoulder angle, repetitions, and a quality verdict.

```
video ──▶ sample ~15 fps ──▶ MediaPipe Pose Landmarker ──▶ 33 landmarks/frame
      ──▶ elevation angle per frame (both arms) ──▶ pick the arm that moved most
      ──▶ smooth ──▶ peak / mean / reps ──▶ quality gate ──▶ POST /analyze response
                                       └──▶ movement checks (how the reps were done) ──┘
```

| File | Role |
|---|---|
| `app/pose.py` | Decode frames with OpenCV, run MediaPipe in VIDEO mode, return landmarks in pixels and metres |
| `app/angles.py` | Geometry: elevation angle, active arm, smoothing, rep segmentation/counting (pure numpy) |
| `app/analysis.py` | Landmarks → metrics + quality gate (pure numpy) |
| `app/movement.py` | Landmarks → movement checks: trunk lean, shoulder hiking, bent elbow, uneven reps, fast lowering (pure numpy) |
| `app/main.py` | FastAPI endpoint (`CVAnalyzeResponse`, plus `side`, `camera_view`, `movement_checks`) |

## Angle definition

Arm elevation = angle at the shoulder between the trunk (shoulder → hip) and the
upper arm (shoulder → elbow): 0° arm at the side, 90° horizontal, 180° overhead.
Flexion, abduction and scaption are elevation in different planes, so one formula
covers all three. External rotation (forearm rotating outward with the elbow at
the side) needs the wrist and a different reference and is not implemented yet;
those uploads return a "not available yet" quality issue.

Image coordinates from MediaPipe are fractions of the frame and are scaled to
pixels before measuring, otherwise a 16:9 frame distorts angles.

## Model and parameters

| Setting | Value | Where |
|---|---|---|
| Model | `pose_landmarker_full`, float16, release **1** | `Dockerfile` (`POSE_MODEL` build arg: lite / full / heavy) |
| Library | `mediapipe` 1.1.0, `opencv-contrib-python` 5.0.0.93 | `uv.lock` |
| Running mode | VIDEO, `num_poses=1`, MediaPipe default confidences (0.5) | `app/pose.py` |
| Frame sampling | ~15 fps (`TARGET_FPS`), max 180 s | `app/pose.py` |
| Angle coordinates | `image` (2-D pixels); `world` (3-D metres) via `ARCTRAC_ANGLE_SOURCE` | `app/analysis.py` |
| Joint visibility threshold | 0.5 | `MIN_VISIBILITY` |
| Smoothing | 5-frame moving average (~0.33 s) that skips lost frames | `angles.smooth` |
| Rep counting | hysteresis at 35% / 65% of the session's angle range | `angles.count_reps` |

`model_version` in every response (stored by the backend in
`session_metrics.raw.cv_model_version`) records model, release, angle source,
code version and movement-check version, e.g.
`pose_landmarker_full-v1+image-angles-0.2+checks-0.1`.

## Movement checks

Peak angle and reps say *how far*; the movement checks say *how*. They use the
landmarks MediaPipe already returns (ears, both shoulders and hips, elbow,
wrist) and are computed per repetition, in code, with fixed thresholds, so the
agent's LLM only explains them and its verifier can check every number it
repeats. They are coaching points, never red flags.

| Check | Measures | Flagged at | Moderate at | Views |
|---|---|---|---|---|
| `trunk_lean` | Tilt of the non-exercising side's hip → shoulder line vs the resting posture | ≥ 10° | ≥ 20° | all (front = sideways, side = forward/backward) |
| `shoulder_hiking` | Ear–shoulder gap shrinking vs rest, while the arm is below 90° | ≥ 30% | ≥ 50% | front, oblique |
| `bent_elbow` | Elbow bend near the top of each rep (median above the high threshold) | ≥ 30° | ≥ 50° | all |
| `uneven_reps` | Highest minus lowest repetition peak (3+ reps) | ≥ 20° | ≥ 35° | all |
| `fast_lowering` | Lowering time as % of raising time through the same angle band (2+ complete reps) | ≤ 50% | ≤ 33% | all |

`camera_view` (front / side / oblique) comes from shoulder width relative to
torso height while the arm is at rest. Each check returns `flagged` (with
`value`, `threshold`, `severity`, the `reps` affected and sometimes a `detail`),
`ok`, or `not_assessed` with a reason (wrong view, joint hidden, too few reps).
The backend stores them in `session_metrics.raw.movement`; the agent puts them
in the LLM's patient data, fetches the movement card for each flagged check
(`data/literature/movement_cards/`) and runs one literature search per flagged check.

**Thresholds are provisional.** Two choices were adjusted on the team
recordings (healthy subject, no deliberate faults), where every check now
reads `ok` with margin (trunk 1–4°, hiking 9–16%, elbow 8–17°):

- the trunk line uses the *non-exercising* side, because the exercising
  shoulder's landmark moves with the arm (it produced an 11° "lean" mid-lift
  with the trunk visibly upright);
- shoulder hiking is only measured below 90°, because the ear–shoulder gap
  shrinks ~16–20% by 90–100° and 34% by 120° in normal movement.

Whether real faults are caught is untested on video until experiment 6 below.
Bump `CHECKS_VERSION` in `app/movement.py` when a threshold or definition changes.

## Quality gate

The backend accepts a recording when `quality_score >= 0.6`. The score is the
share of frames where a person was found × the share where the moving arm's
shoulder, elbow and hip were all visible. Any of these issues caps it at 0.5 and
is shown to the patient:

| Check | Fails when |
|---|---|
| Length | shorter than 3 s |
| Person | no person in > 20% of frames |
| Joints | shoulder, elbow or hip hidden in > 20% of frames |
| Movement | arm range < 20° |

## Testing

- `tests/test_angles.py`, `tests/test_analysis.py`: geometry, rep counting and
  the quality gate on synthetic landmarks (no model or video needed).
- `tests/test_movement.py`: movement checks on synthetic people with injected
  faults (lean, hiking, bent elbow, fading reps, dropping the arm), front and
  side views.
- `tests/test_uco_eval.py`: the UCO evaluation's parsers, frame alignment,
  camera roles, angle and ground-truth bounds (including motion-capture gaps at
  a repetition's top), keypoint metrics and subject bootstrap, plus scoring of
  synthetic clips whose truth is known, one with both arms rising to test the
  forced-arm scoring (no video or model).
- End-to-end check: a synthetic 5 s test video (a moving circle, no person), uploaded through the
  app, returns `needs_retake` with "no person was detected" in ~1.4 s.

## Evaluation on UCO

`services/cv-pipeline/eval/` scores pretrained pose models on public data with
motion-capture ground truth: UCO Physical Rehabilitation shoulder flexion
(exercises 09 and 13: left and right arm, 27 healthy volunteers, 5 synchronised
cameras; see `docs/DATA_VERSIONING.md`). MediaPipe Pose Landmarker lite, full
and heavy (release 1) run through the unchanged `app/pose.py` and
`app/analysis.py`, so the numbers describe ArcTrac's own outputs: peak and mean
angle, reps, quality gate, side, camera view and movement checks. **Nothing is
trained or fine-tuned.** Report: [`eval_uco.md`](eval_uco.md).

| Stage (`dvc.yaml`) | Script | Output |
|---|---|---|
| `uco-poses@<model>`: landmarks, the slow step (~17-20 min for three models with 6 processes on a 12-core Mac) | `eval/uco_poses.py` | `data/processed/uco-phyrehab/poses/<model>/*.npz` + `manifest.json` (model sha256, library versions) |
| `uco-eval`: scoring from that cache, in seconds | `eval/uco_eval.py` (`uco.py`, `metrics.py`, `uco_report.py`) | `data/processed/uco-phyrehab/eval/per_clip.csv` and `aggregate.csv`, `metrics/uco_pose_eval.json`, `eval_uco.md` |

```bash
make data-pull   # videos (private bucket), model files, ++ labels; if a model file or
                 # the labels are missing, see docs/DATA_VERSIONING.md (dvc update)
make eval-cv     # dvc repro uco-eval: reruns only what changed
uvx --from "dvc[gs]==3.63.0" --with pathspec==0.12.1 dvc metrics diff   # vs the last commit
```

`make eval-cv` first checks that the data, labels and model files match their
committed pointers, because `dvc repro` would otherwise re-version a partial
copy; `uco_eval.py` also refuses `subjects: all` when a subject folder is
missing. After a full run, `make data-push` (landmarks and CSVs: numbers only)
before committing `dvc.lock` with `eval_uco.md` and `metrics/uco_pose_eval.json`,
so nobody pulls a lock whose outputs are missing.

Settings live in `params.yaml` (`uco:`: exercises, subjects, cameras, models,
sampling rate, frame lag, bootstrap); `dvc exp run --temp -S <key>=<value>`
tries a value without touching the workspace (`dvc exp show` compares runs).
The frame lag stays at 5, the dataset's documented offset: the lag scan is a
sensitivity diagnostic and must not be used to choose it. For a quick look, run
both scripts with `--subjects 0,1,2` and point `--out` (and for `uco_eval.py`
`--poses`, `--metrics`, `--report`) at a scratch folder, so the DVC-tracked
outputs stay untouched (the report's Reproduce section has the commands). With
`wandb.enabled: true` (or `uco_eval.py --wandb`) the results are also logged to
the W&B project `arctrac-cv-eval` (set `wandb.entity` to the team's entity and run
`wandb login` once; `WANDB_MODE=offline` logs locally): one run per model plus a
`perfect-keypoints` run, so each chart compares the models side by side, linked
by a shared `eval_id` in their config. Each run holds the parameters, provenance,
its headline metrics and its rows of both tables, never frames, because the
videos show identifiable people and may not be redistributed. W&B keeps only the
first 10,000 rows of a logged table, so a table over that is skipped with a
warning; the CSVs always have every row.

What the report compares, in short:

- **Ground truth.** UCO marks the exercised arm's shoulder, elbow and wrist but
  no hip, so angles are also compared as the arm against straight down (for the
  models, the camera's down axis; world-mode values carry a camera-pitch bias,
  see `eval_uco.md`). Peaks are scored against two bounds, neither primary: the
  marker upper arm (lower bound; the UCO shoulder is a marker behind and above
  the joint) and the forearm at the top of each UCOPhyRehab++ repetition (upper
  bound; subjects bend the elbow at the top, and the marker elbow angle closes
  ~20° from rest), plus the share of videos
  whose peak lies between them. Repetitions whose top falls in a motion-capture
  gap are left out. Rep counts are scored against the ++ repetitions.
- **Arm selection.** UCO volunteers raise both arms; ArcTrac's patients exercise
  one. ArcTrac's outputs are scored as deployed (it picks the arm) and with the
  prescribed arm forced (the other arm's elbow hidden from the unchanged
  `analyze`), and every table says which it uses.
- **Alignment.** Annotation row i is video frame i + 5; hand-labelled (integer)
  2-D rows and `0` (no 3-D) rows are left out.
- **Views.** For flexion cams 0–2 are near-profile, the side-on view patients
  are asked for (`camera_view` `side` is the right label there), and cam3/cam4
  are front- and rear-oblique (left arm: cam3 front, cam4 rear; right arm: the
  reverse). Results are reported per camera and per view, with 95% confidence
  intervals from resampling subjects (none for groups of fewer than 10). The
  *perfect keypoints* rows run the same angle code on UCO's own 2-D points to
  show what the view costs the marker upper arm and the forearm; neither is
  ArcTrac's arm, so they are not a ranking of views.
- **Keypoints.** PCK is scaled by the upper arm's 2-D length at rest; the
  per-video marker offset and the residual after removing it are diagnostics,
  not accuracy (the offset is fitted on the same ground truth).

## Experiments (pending team recordings)

Recordings go in `data/videos/` (git-ignored; to be versioned with DVC), named
`<exercise>_<view>_<nn>.mov`. Planned:

1. **Reference angles.** Hold the arm horizontal (~90°) and overhead (~170°);
   compare measured peaks, `image` vs `world` angles.
2. **Model size.** lite vs full vs heavy: angle agreement and seconds per video.
3. **Camera view.** Flexion side vs front; abduction front vs side.
4. **Quality gate.** Deliberately bad recordings (arm out of frame, dark,
   partial body) should all be rejected; good ones accepted.
5. **Public data.** UI-PRMD / KIMORE shoulder exercises, if RGB video is available.
6. **Movement-check calibration.** Record each exercise done cleanly and with
   one deliberate fault at a time (lean away from the arm, lean back in flexion,
   shrug the shoulder early, bent elbow, drop the arm, 5+ reps getting lower);
   label them and measure how many faults each check catches and how many clean
   recordings it flags. Set the thresholds in `app/movement.py` from that.
