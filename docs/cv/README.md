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
| Rep counting | a swing of the arm up and down again of 30% of the plan's target angle, at least 20° and at most 40° (30° without a plan); [below](#counting-repetitions) | `angles.segment_reps`, `angles.swing_for` |

`model_version` in every response (stored by the backend in
`session_metrics.raw.cv_model_version`) records model, release, angle source,
code version, repetition rule and movement-check version, e.g.
`pose_landmarker_full-v1+image-angles-0.2+reps-0.2+checks-0.2`.

## Counting repetitions

A repetition is a swing of the arm (`angles.segment_reps`, `reps-0.2`): the
smoothed angle rises by at least the *swing* from its last low point, then comes
down again, either by the swing from its top or below the repetition's low line
(35% of the way from the low point to the top), whichever happens first. The
second condition lets a small repetition count when the arm then rests a little
above where it started.

- **The swing follows the plan.** `POST /analyze` takes the plan's target angle
  (`target_rom_deg`, sent by the backend when the patient has a plan for the
  exercise) and the swing is 30% of it, never under 20° and never over 40°; 30°
  when no target is given (`angles.swing_for`). A patient with a target of 60°
  needs 20° of movement for a repetition, one with a target of 150° needs 40°.
- **Every attempt counts.** The count is how often the arm went up and down, not
  how often it reached the target: the report gives the peak of each repetition,
  and live coaching says how many reached the target.
- **Nothing depends on what comes later.** A repetition counts the same whatever
  follows it, which is what lets live coaching show the same count while the
  person moves (below). A rise the recording ends in is counted too.
- **Each repetition has its own band.** Its low and high lines are 35% and 65% of
  the way from the low point it started at to its top. The movement checks use
  them: the elbow is judged above the high line, and raising and lowering are
  timed through the band between the two.

The rule before it (`reps-0.1`) put the two lines at 35% and 65% of the whole
recording's angle range, so a repetition well below the highest ones was not
counted, and the count of an early repetition could change with what came after
it. Both rules on the labelled arm of REHAB24-6's 17 front and half-profile
abduction videos (217 labelled repetitions, MediaPipe full, cached landmarks;
a one-off comparison, not a pipeline stage):

| Rule | Labelled repetitions found | Counted twice | Raises counted outside every label | Videos with exactly the labelled count |
|---|---|---|---|---|
| `reps-0.1` (range of the recording) | 198 of 217 (misses 6 correct, 13 incorrect) | 0 | 1 | 12 of 17 |
| `reps-0.2`, swing 20° (target 60°) | 217 of 217 | 7 | 6 | 11 of 17 |
| `reps-0.2`, swing 27–30° (target 90–100°, or no plan) | 217 of 217 | 3 | 6 | 11 of 17 |
| `reps-0.2`, swing 36–40° (target 120° and above) | 217 of 217 | 0 | 6 | 11 of 17 |

The new rule misses no labelled repetition. It does not match the labelled count
on more videos, because it also counts six raises that carry no label; the
motion capture shows the arm going up in them too. What this does not show:

- **Small movements.** The lowest labelled top in these videos is 87°, and the
  volunteers are healthy. Whether a 20° swing separates an early-stage patient's
  repetition from fidgeting is untested until there are recordings of that.
- **A dip at the top.** A dip deeper than the swing splits one repetition in two
  (the 7 and 3 above). The larger swing of a higher target avoids it here.
- **The two evaluation reports.** [eval_uco.md](eval_uco.md) and
  [eval_rehab24.md](eval_rehab24.md) were made with `reps-0.1`; their *reps
  exact* columns change when `make eval-cv` and `make eval-rehab24` are run
  again. That now re-extracts every landmark first (hours), because `app/pose.py`
  changed after they were made; on six videos the fresh landmarks were identical
  to the cached ones. They are scored without a plan (swing 30°).

Scored the report's way instead (the arm ArcTrac picks, the count of a whole
video against the number of labels; MediaPipe landmarks re-extracted, a one-off
run of `eval/rehab24_eval.py --models lite,full,heavy` that is not in the
report), the new rule is right within one repetition more often and exactly
right less often, because one unlabelled raise per long video makes its count
one too high:

| Landmarks, front and half-profile (17 videos, 217 labels) | Exact count, `reps-0.1` → `0.2` | Within 1 | Repetitions miscounted in total |
|---|---|---|---|
| MediaPipe lite | 11 → 8 | 13 → 14 | 21 → 18 |
| MediaPipe full (the service) | 12 → 11 | 14 → 16 | 20 → 9 |
| MediaPipe heavy | 13 → 11 | 15 → 17 | 17 → 6 |
| Perfect keypoints (motion capture, projected) | 14 → 11 | 16 → 16 | 12 → 7 |

Over all 26 videos *reps exact* for MediaPipe full goes from 13 to 11. On the
nine side views, which the app does not accept for abduction, both rules are
far off (67 to 90 repetitions miscounted with MediaPipe full).

## Movement checks

Peak angle and reps say *how far*; the movement checks say *how*. They use the
landmarks MediaPipe already returns (ears, both shoulders and hips, elbow,
wrist) and are computed per repetition, in code, with fixed thresholds, so the
agent's LLM only explains them and its verifier can check every number it
repeats. They are coaching points, never red flags.

| Check | Measures | Flagged at | Moderate at | Views |
|---|---|---|---|---|
| `trunk_lean` | Tilt of the non-exercising side's hip → shoulder line vs the resting posture | ≥ 12° | ≥ 22° | all (front = sideways, side = forward/backward) |
| `shoulder_hiking` | Ear–shoulder gap shrinking vs rest, while the arm is below 90° | ≥ 30% | ≥ 50% | front, oblique |
| `bent_elbow` | Elbow bend near the top of each rep (median above the repetition's high line) | ≥ 49° | ≥ 69° | all |
| `uneven_reps` | Highest minus lowest repetition peak (3+ reps) | ≥ 25° | ≥ 40° | all |
| `fast_lowering` | Lowering time as % of raising time through the repetition's middle band (2+ complete reps) | ≤ 50% | ≤ 33% | all |

`camera_view` (front / side / oblique) comes from shoulder width relative to
torso height while the arm is at rest. Each check returns `flagged` (with
`value`, `threshold`, `severity`, the `reps` affected and sometimes a `detail`),
`ok`, or `not_assessed` with a reason (wrong view, joint hidden, too few reps).
The backend stores them in `session_metrics.raw.movement`; the agent puts them
in the LLM's patient data, fetches the movement card for each flagged check
(`data/literature/movement_cards/`) and runs one literature search per flagged check.

**Calibrated for false alarms (`checks-0.2`).** The first thresholds came from
geometry. On UCO's 270 clean flexion videos (27 healthy volunteers, MediaPipe
full, the marked arm) they flagged trunk lean on 9%, bent elbow on 24% (healthy
volunteers bend the elbow 20° at the top, median) and uneven reps on 8%.
`eval/check_calibration.py` reads each check's value on those videos from
`per_clip.csv` and moves its threshold, only ever toward fewer flags, until at
most 5% of the videos are flagged, both overall and on held-out subjects (median
over 50 splits of the subjects into 2/3 and 1/3). Shoulder hiking (2%) and fast
lowering (0.4%) already met that and are unchanged. Result, report in
[`check_calibration.md`](check_calibration.md):

| Check | Clean videos flagged, `checks-0.1` → `0.2` | Held-out subjects, median (worst split) | Side-on (profile) videos |
|---|---|---|---|
| `trunk_lean` | 9% → 2% | 2% (4%) | 1% |
| `bent_elbow` | 24% → 4% | 4% (11%) | 4% |
| `uneven_reps` | 8% → 4% | 3% (11%) | 5% |

This bounds false alarms on healthy, instructed movement only. Whether a real
fault is still caught is untested until experiment 6 below; the two
definitions tuned on the team recordings (healthy subject, every check `ok` with
margin) still hold:

- the trunk line uses the *non-exercising* side, because the exercising
  shoulder's landmark moves with the arm (it produced an 11° "lean" mid-lift
  with the trunk visibly upright);
- shoulder hiking is only measured below 90°, because the ear–shoulder gap
  shrinks ~16–20% by 90–100° and 34% by 120° in normal movement.

Bump `CHECKS_VERSION` in `app/movement.py` when a threshold or definition
changes. To recalibrate after `make eval-cv` (needs `per_clip.csv`, e.g.
`dvc pull data/processed/uco-phyrehab/eval/per_clip.csv`):

```bash
uv run --project services/cv-pipeline python services/cv-pipeline/eval/check_calibration.py
```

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
- `tests/test_live_parity.py`, `tests/test_live_agreement.py`: the fixture and the
  report that hold live coaching to this code ([below](#live-coaching-against-this-service)).

## Live coaching against this service

Live coaching ([`frontend/src/live`](../../frontend/src/live)) is a second
implementation of the angle, the repetition count and the movement checks, in
TypeScript, because feedback during a movement cannot wait for a server. Three
things keep the two together.

**One rule for the count.** The repetition rule ([above](#counting-repetitions))
does not depend on what comes later, so the tracker applies it on every frame to
the frames of the set so far (`frontend/src/live/reps.ts`, a copy of
`segment_reps` in `app/angles.py`, with the swing from the same plan target).
The counter on screen, the summary of the set and the report of its recording
therefore give the same count for the same landmarks. The one difference is a
repetition the arm is still in when the set is stopped: the counter has not
counted it yet, the summary and the report do, and the summary says so. The
tracker smooths with the last five samples, the service with the five around a
frame, which is the same series two frames later.

**A shared fixture.** `tests/live_parity.py` (`make live-parity`) builds twelve
synthetic recordings (clean front and side views, each fault, a tracking gap, a
hidden wrist, low repetitions before full ones, an arm that is not lowered all
the way), runs them through this service's code with a plan target of 90° and
writes the landmarks with the results to
[`frontend/src/test/live-parity.json`](../../frontend/src/test/live-parity.json).
`tests/test_live_parity.py` fails when this code no longer gives the stored
results; `frontend/src/live/parity.test.ts` feeds the same landmarks to the live
tracker frame by frame and fails when it gives another arm, view, repetition
count (at the end of the set, and on screen during it), repetition peak (to
0.01°) or flagged repetition of any of the five checks. A changed threshold on
either side breaks one of the two; the fixture is then regenerated on purpose.

**An agreement report on real movement.**
[live_agreement.md](live_agreement.md) (`make eval-live`, from
`eval/live_agreement.py`) replays the cached landmarks of the 26 REHAB24-6
abduction videos through the live tracker (`frontend/src/live/replay.ts`, run
by `frontend/scripts/live-replay.mjs`) and compares each set the tracker would
have recorded with this service's analysis of the same frames. It is not a DVC
stage: it needs Node as well as the cached poses. What it shows:

- On front and oblique views (19 sets) both sides choose the same arm, count
  the same repetitions (211 of 211) and give the same peak for each (0.0°
  difference). With the earlier rule the tracker had to count a set again at
  its end to get there; now the counter on screen already has that count.
- Neither count is the dataset's in every set: both give 211 repetitions where
  the dataset marks 199 as beginning inside those sets, and equal the label in 9
  of 19 sets. Part of the surplus is raises the physiotherapist did not label,
  part is repetitions already under way when a set began. Agreeing with the
  service is not the same as being right.
- Side views of abduction are outside what the set-up check accepts. 3 of 9
  never start (the person is told to face the camera). The other 6 start late,
  when the view estimate drifts to "oblique", and are then unreliable: the same
  arm in 5 of 10 sets, peaks up to 74.5° apart.
- The checks agree on flagged or not in 25 to 29 of 29 sets each; on front and
  oblique views in all but one. That one is a trunk-lean flag that is
  live-only: the tracker takes the resting posture from the 1.5 s hold before
  the set, the service from the resting frames of the whole recording. The four
  *uneven reps* differences are side-view sets in which the two followed
  different arms.

The report feeds the same landmarks to both sides, so it does not include the
difference between the pose model in the browser and on the server.

**An end-to-end test.** `e2e/tests/live.spec.ts` opens live coaching in a real
browser with Chromium's stand-in camera: the model loads from the gateway, the
set-up checklist appears, and nothing is recorded or uploaded while nobody is in
the picture. A second test plays a clip of a person as the camera, lets the
tracker count a set, sends the recording and compares the report with the live
numbers (repetitions within 1, peak within 5°). It runs only when
`E2E_LIVE_CLIP` names a video file, because the repository keeps none, and it
needs a browser with graphics acceleration.

How fast the model runs in the browser is in [live_devices.md](live_devices.md):
measured on a laptop, with the phone rows still to fill.

## Train/test splits for fine-tuning

The evaluations below score pretrained models on every subject. Fine-tuning a pose
model needs subjects it never trains on, so each training dataset has one fixed
split by subject, kept in the team bucket (DVC) so every run uses the same people:

| Dataset | Test (held out for the final comparison) | Training (cross-validation folds) | Subjects and counts |
|---|---|---|---|
| UCO shoulder flexion (09/13) | 6 subjects, 60 videos | 21 subjects in 3 folds of 7; a single run validates on fold 0 | [`uco_split.md`](uco_split.md) |
| REHAB24-6 arm abduction (exercise 1) | 2 subjects, 3 recordings, 6 videos, 30 repetitions (15 incorrect) | 7 subjects in 3 folds (3 / 2 / 2) | [`rehab24_split.md`](rehab24_split.md) |

Subjects are assigned at random (seed 0) but stratified by their number of
annotated 2-D frames (UCO: about 2,500 to 23,600 per subject); no model output is
used. Stages `uco-flexion-split` (`eval/uco_split.py`) and
`rehab24-abduction-split` (`eval/rehab24_split.py`); storage and pulling:
`docs/DATA_VERSIONING.md`.

## Evaluation on UCO

`services/cv-pipeline/eval/` scores pretrained pose models on public data with
motion-capture ground truth: UCO Physical Rehabilitation shoulder flexion
(exercises 09 and 13: left and right arm, 27 healthy volunteers, 5 synchronised
cameras; see `docs/DATA_VERSIONING.md`). MediaPipe Pose Landmarker lite, full
and heavy (release 1) run through the unchanged `app/pose.py` and
`app/analysis.py`, so the numbers describe ArcTrac's own outputs: peak and mean
angle, reps, quality gate, side, camera view and movement checks. For comparison,
YOLO26-pose (n, s, m) and MoveNet (Lightning, Thunder) run through the same code
with only the landmarker swapped (below). These are scored as shipped: nothing is
trained or fine-tuned except one YOLO26n, fine-tuned on Vertex AI and scored only on
the split's test subjects (*Fine-tuning YOLO26n on Vertex AI*, below); only the
report's gate check tries visibility thresholds other than ArcTrac's 0.5 (*Decision*,
below). Report: [`eval_uco.md`](eval_uco.md).

| Stage (`dvc.yaml`) | Script | Output |
|---|---|---|
| `uco-poses@<model>`: MediaPipe landmarks (~6 min per model with 6 processes on a 12-core Mac) | `eval/uco_poses.py` | `data/processed/uco-phyrehab/poses/<model>/*.npz` + `manifest.json` (model sha256, library versions) |
| `uco-poses-yolo@<model>`, `uco-poses-movenet@<model>`: the comparison models' landmarks, the slow part (measured: MoveNet 3-10 min each; YOLO26 n/s/m about 20-25 / 40 / 80 min) | `eval/uco_poses.py` with `eval/coco_pose.py` | the same, per model |
| `uco-speed`: CPU speed of every model, back to back on 5 videos (~10 min) | `eval/uco_speed.py` | `metrics/uco_speed.json` |
| `uco-finetune` (frozen; `make finetune-yolo`): fine-tunes YOLO26n in a Vertex AI GPU job | `eval/vertex_finetune.py` → `eval/uco_finetune.py` in `vertex/train.Dockerfile` | `models/finetuned/yolo26n-pose-uco.pt`, `metrics/uco_finetune.json` |
| `uco-poses-finetuned`: its landmarks, on the split's 6 test subjects only | `eval/uco_poses.py` | `data/processed/uco-phyrehab/poses/yolo26n_uco/` |
| `uco-eval`: scoring from that cache, in two to three minutes | `eval/uco_eval.py` (`uco.py`, `metrics.py`, `uco_gate.py`, `uco_report.py`) | `data/processed/uco-phyrehab/eval/per_clip.csv`, `aggregate.csv` and `gate_sweep.csv`, `metrics/uco_pose_eval.json`, `eval_uco.md` |

The landmark folders are kept between runs (`persist` in `dvc.yaml`): when a
dependency changes, `uco_poses.py` re-uses every file whose stamp still matches
instead of DVC deleting the folder and re-extracting hours of video, and
`make eval-cv` (`dvc repro --pull`) downloads landmarks someone already pushed.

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

### Comparison with YOLO26-pose and MoveNet

Is MediaPipe the right model for ArcTrac? Two other pretrained families are
scored on the same 270 videos per model (`eval/pose_models.py`; params
`uco.yolo` and `uco.movenet`):

- **YOLO26-pose** n, s and m: Ultralytics' newest YOLO (release v8.4.0), a person
  detector that also predicts 17 COCO keypoints. l and x were left out to keep the
  run to a few hours: by Ultralytics' CPU timings l takes ~1.3x and x ~2.6x as
  long as m, and m alone took 80 min here.
- **MoveNet** single-pose Lightning and Thunder (TensorFlow Hub v4, float16):
  Google's 17-keypoint model for one person, run on LiteRT.

They run inside ArcTrac's unchanged `app/pose.py`, with only its MediaPipe
landmarker swapped for an adapter (`eval/coco_pose.py`), so every model gets the
same decoded frames (every 2nd frame: 12.5 fps on UCO's 25 fps videos) and then
the same angle code, quality gate, rep counter and movement checks. The adapter
writes the 17 COCO keypoints into MediaPipe's 33-landmark layout and uses each
model's own keypoint confidence as visibility; ArcTrac's 0.5 visibility
threshold stays as it is, although it was chosen for MediaPipe. Those
confidences do not drop as far as MediaPipe's visibility for an elbow hidden
behind the body (the report's *The gate and each model's confidence*), so as-is
arm choice, the gate and the movement checks do not see the same "visible"
joints across families: compare models on the forced
peak, within-bounds and rep numbers and on the keypoint metrics (MoveNet's
ArcTrac outputs rest only on the frames it is confident on, and its gate result
mostly shows how its confidences fit a threshold set for MediaPipe). Neither
family estimates 3-D world landmarks, so they get image-angle rows only (the
production setting). Each runs as its authors ship it, on the CPU with one
inference thread per process like MediaPipe: YOLO26 with Ultralytics' default
`predict` settings (most confident person, every frame on its own), MoveNet with
the crop-and-follow loop of Google's MoveNet tutorial.

The report's *Model comparison* section puts them side by side, with speed from
`uco-speed` (time inside each model per frame, measured the same way for all,
one process and one thread, back to back), not from the extraction timings,
which come from separate sessions with 6 processes sharing the CPU. The view,
per-frame, keypoint, movement and stability tables include them too; the
headline, per-camera and lag tables stay MediaPipe-only (every model's
per-camera numbers are in `aggregate.csv` and W&B).

**Results** (all 27 subjects, 270 videos per model; [`eval_uco.md`](eval_uco.md),
*Model comparison*). Keypoints: on PCK@0.2, MoveNet Thunder (0.62), MediaPipe
heavy (0.61) and YOLO26m (0.60) lead, MediaPipe full, ArcTrac's default, sits
with YOLO26s and MoveNet Lightning (0.55-0.56), and lite and YOLO26n trail
(0.49-0.50); the 95% intervals separate Thunder, heavy and YOLO26m from lite and
YOLO26n, and full from lite. On the arm angle error (each model's 2-D upper arm
against UCO's in the same image) MoveNet Thunder is best (5.3°) and the only
model its interval separates from others: from MediaPipe full (6.5°), lite,
YOLO26n and MoveNet Lightning (6.8° each); the rest lie between 5.6° and 6.4°.
On the peak angle ArcTrac reports (marked arm, side-on cameras) the eight median
errors lie within about 3° of each other (+4.9° to +8.1° against the lower bound)
and their intervals overlap: the ground truth's bracket matters more than the
model. YOLO26m reads lowest, with fewer peaks inside the bracket (58%, against
70-75% for MediaPipe). With the marked arm, YOLO26 passes the quality gate as
MediaPipe does (162/162 side-on videos); MoveNet does not (Lightning 13, Thunder
88): its elbow confidence (median 0.51 and 0.63 on the measured arm) falls below
ArcTrac's 0.5 visibility threshold, set for MediaPipe, on too many frames. On one
CPU thread MoveNet Lightning takes 3.6 ms per frame, MoveNet Thunder 7.8,
MediaPipe full 8.1 and YOLO26 n/s/m 40 / 78 / 149.

**Decision: MediaPipe full stays ArcTrac's model.** It is as accurate as YOLO26s
at a tenth of the CPU and Apache-2.0, and its visibility drops sharply for an
elbow hidden behind the body, which the quality gate relies on to ask for a
retake. The report's *The gate and each model's confidence* tests this on the
162 side-on videos, with UCO's other arm (volunteers raise both) standing in for
a recording from the wrong side: at 0.5 the gate passes every measured arm and
none of the hidden ones (median elbow score 0.99 in view, 0.24 hidden).

MoveNet Thunder is as fast and more accurate on the arm angle, but it scores the
elbow in view low too (median 0.63) and the hidden one only a little lower
(0.54). The threshold has to drop before the gate passes the arm in view, and
there most hidden arms pass too, so no threshold does both jobs. Chosen on
subjects 0-13 as the highest of the sweep's 0.05 steps that passes 95% of their
side-on videos, 0.35 passes 75 of the 78 test videos of subjects 14-26 (39 at
0.5), with as many peaks within bounds (57, from 56) and exact rep counts (78,
from 77), but it also passes 61 of their 78 hidden arms (5 at 0.5; MediaPipe
full: 0). On a 0.01 grid the same rule picks 0.39, which passes 72 and 44 of the
78. YOLO26's confidence does tell the arms apart: at 0.7 the gate still passes
all 162 measured arms and only 3-5 hidden ones (8-23 at 0.5). Switching to
MoveNet would need another hidden-arm check, for an accuracy gain the peak angle
on this dataset cannot show (all eight models within about 3°). UCO has no real
wrong-side recording; in one, the raised arm would come forward of the body,
where a model may see it, so the gate could pass it more often than UCO's far
arm, for every model.

Licences matter for adoption, not for this evaluation: MediaPipe and MoveNet are
Apache-2.0, but YOLO26 (code and weights) is AGPL-3.0, so serving it from ArcTrac
would mean releasing the service under the AGPL or buying an Ultralytics licence.
Ultralytics and LiteRT are only in the `eval` extra (with PyTorch for YOLO, from
PyTorch's CPU-only index on Linux and WSL, so no CUDA wheels); the service image
does not install them. YOLO runs with `YOLO_OFFLINE=1`, so Ultralytics sends no
usage analytics and downloads nothing.

## Evaluation on REHAB24-6 (abduction)

UCO covers flexion only. REHAB24-6 (Černek, Sedmidubský, Budíková, SISAP 2024;
Zenodo 10.5281/zenodo.13305826, CC BY-NC 4.0; see `docs/DATA_VERSIONING.md`)
adds **arm abduction**: 9 volunteers raising the straightened right arm sideways,
13 recordings filmed by two cameras at right angles (26 videos, 36–165 s each),
a full 26-joint motion-capture skeleton, and a physiotherapist's **correct /
incorrect label on every one of the 178 repetitions** (at least five correct and
five deliberately wrong per recording; the mistake itself is not named). The
same eight pretrained models as on UCO run through the unchanged `app/pose.py`
and `app/analysis.py`: MediaPipe lite/full/heavy, and for comparison
YOLO26-pose n/s/m and MoveNet Lightning/Thunder through the same adapter
(`eval/coco_pose.py`, params `rehab24.yolo` and `rehab24.movenet`).
**Nothing is trained or fine-tuned.** Report: [`eval_rehab24.md`](eval_rehab24.md).

| Stage (`dvc.yaml`) | Script | Output |
|---|---|---|
| `rehab24-poses@<model>`: MediaPipe landmarks (a few minutes per model) | `eval/rehab24_poses.py` (reuses `uco_poses.py`) | `data/processed/rehab24-6/poses/<model>/*.npz` + `manifest.json` |
| `rehab24-poses-yolo@<model>`, `rehab24-poses-movenet@<model>`: the comparison models' landmarks, the slow part | `eval/rehab24_poses.py` with `eval/coco_pose.py` | the same, per model |
| `rehab24-eval`: scoring from that cache, in seconds | `eval/rehab24_eval.py` (`rehab24.py`, `metrics.py`, `rehab24_report.py`) | `data/processed/rehab24-6/eval/per_clip.csv`, `per_rep.csv`, `aggregate.csv`, `faults.csv`, `metrics/rehab24_pose_eval.json`, `eval_rehab24.md` |

```bash
make data-pull        # REHAB24-6 and the model files from the bucket (or download the
                      # dataset from Zenodo into data/raw/rehab24-6, docs/DATA_VERSIONING.md)
make eval-rehab24     # dvc repro rehab24-eval: reruns only what changed
```

Settings live in `params.yaml` (`rehab24:`); `--subjects 1,2` on both scripts
with `--out`/`--poses`/`--metrics`/`--report` at a scratch folder gives a quick
look without touching the tracked outputs. `--wandb` (or `wandb.enabled`) logs
one run per model, named `rehab24-6-<model>`, plus `rehab24-6-perfect-keypoints`,
to the same W&B project as the UCO runs.

What is different from the UCO evaluation, in short:

- **Direct ground truth.** The skeleton has a hip, so ArcTrac's hip-referenced
  elevation is computed on the skeleton's own shoulder, elbow and hip: one
  truth per video and per repetition, no bracket. The skeleton joint centres
  and MediaPipe's landmarks are still different anatomical points, so a few
  degrees of definitional offset remain in every error.
- **One arm, as patients do.** ArcTrac picks the arm itself (as deployed) and
  `side_correct` reports how often it picked the right one; there is no
  "forced" mode.
- **Views.** The orientation label (front / half-profile / profile towards
  Camera17, Camera18 orthogonal) gives each video a `front`, `oblique` or `side`
  view; ArcTrac's own `camera_view` is scored against it. Front is the view
  patients are asked for in abduction. The *perfect keypoints* rows run the
  angle code on the projected skeleton to show what the view alone costs.
- **Per-repetition scoring.** ArcTrac's peak inside each labelled repetition
  against the truth's (178 repetitions, more than 26 videos), and the first test
  of the **movement checks on real faults**: a labelled repetition counts as
  flagged when any check names an ArcTrac repetition whose peak falls in it;
  `faults.csv` and the report give hits on incorrect repetitions and false
  alarms on correct ones, per check.
- **No confidence intervals.** 9 subjects is below the 10 the subject bootstrap
  needs (`metrics.MIN_CI_SUBJECTS`), so the numbers are medians over videos or
  repetitions and model differences are indicative only.

**Results** (9 subjects, 26 videos per model;
[`eval_rehab24.md`](eval_rehab24.md)). Front view, the one patients are asked
for: MediaPipe and YOLO26 pass the quality gate on all 9 videos and every model
picks the right arm; MoveNet passes 6-7 of 9, its confidences again falling
below the 0.5 visibility threshold set for MediaPipe. The per-repetition peak
error against the projected skeleton (the pose model's own error, the view's
share removed) has median 3.6° for MediaPipe full, 3.8-3.9° for YOLO26m and
heavy, 4.7-5.1° for MoveNet and lite and 5.9-6.3° for YOLO26s and n; the
per-frame MAE against the 3-D truth is 9-11° for every model against 6.2° with
perfect keypoints, and PCK@0.2 runs from 0.60 (lite) to 0.75 (MoveNet Thunder).
The view costs more than the model: on the highest repetition the image angle
reads about 24° above the 3-D truth even with perfect keypoints (the arm leaves
the frontal plane near the top and the projection reads it as more vertical), so
every model's per-video peak error on the front view is +18 to +24° and the
per-repetition median 6-10°. The side view is unusable for abduction, as
expected: per-repetition errors of 14-97°, the gate rejects most videos
(MediaPipe passes 5-6 of 9, YOLO26 0-1, MoveNet 0) and at most one video's
repetitions are counted right. Over all views the rep counter gets the exact
count on 11-13 of 26 videos with MediaPipe, against 19 with perfect keypoints,
so part of the miss is the counter itself. The movement checks, on real faults
for the first time, do not separate the physiotherapist's incorrect
repetitions from the correct ones, at the geometry-based `checks-0.1`
thresholds (MediaPipe full flagged 28% of each) or at the `checks-0.2` ones
calibrated on UCO's clean videos (22% of the incorrect, 24% of the correct;
front view 31% against 45%), *uneven reps* making most of the false alarms
either way; the truth shows the incorrect repetitions peak only 7° lower and
bend the elbow less, not more, so the thresholds need the one-fault-at-a-time
recordings planned below before the checks say anything to a patient. MediaPipe full stays the default; abduction has to be filmed from the
front, and its reported peak carries a view-dependent overestimate of some 20°
that the clinical reading should allow for.

## Fine-tuning YOLO26n on Vertex AI

`make finetune-yolo` fine-tunes YOLO26n-pose on UCO in a Vertex AI GPU job of the
team's private project `arctrac-team` (params `vertex`; a standard T4 on
n1-standard-8). It trains on folds 1 and 2 of the split above and validates on
fold 0 (params `uco.finetune`); the job pulls only the split's train folder, so the 6
test subjects are never on the training machine. `make eval-cv` then scores it on
those 6 subjects only, beside every pretrained model on the same videos, in its own
report section (keypoints, angles and reps; the quality gate is not part of this
comparison) and in W&B: a separate run for it, and the
same `test_set/` numbers in every model's run, so a W&B chart of a `test_set/` metric
compares all of them on the test subjects.

- **Labels.** The marked arm's shoulder, elbow and wrist are UCO's 2-D points; the
  other keypoints and the box are YOLO26n's own predictions, except that on the
  side-on cams 0–2 the unmarked arm's elbow and wrist, behind the body, are labelled
  not visible (`far_arm_side_on: hidden`). Without that, 3-epoch trials raised the
  hidden elbow's median confidence from 0.63 to 0.89, which would weaken the quality
  gate; with it, the hidden elbow stayed near 0 and PCK@0.2 on validation rose from
  0.46 to 0.91. UCO's shoulder point is a skin marker off the joint, so part of any
  keypoint gain is learning UCO's marker placement.
- **Privacy.** UCO's videos show identifiable people and may be used for research
  only and not distributed (`docs/DATA_VERSIONING.md`). Frames are decoded onto the
  job VM's temporary disk and deleted with it; Ultralytics' own integrations and
  plots are off; W&B (team `ArcTrac`, project `arctrac-cv-eval`) gets numbers and
  tables only; the weights stay in the private bucket. The image is built from an
  explicit allowlist of code files, never the repo folder. The W&B key is read from
  Secret Manager inside the job.
- **Tracking.** W&B logs the run live: batch losses and learning rates, every
  epoch's check of the marked arm against UCO on the validation subjects
  (`check/pck_0_2`, `check/median_px/*` and, from runs after `zdrg8udp`,
  `check/arm_angle_error_deg`, the evaluation's arm angle error) and both elbows'
  confidence on the side-on cams, per-video tables, the weights' sha256 and the
  Vertex job.
  `metrics/uco_finetune.json` keeps the same record.
- **Result (job 6755659277987217408, W&B run `zdrg8udp`).** On the 6 test subjects
  (`eval_uco.md`, *Test subjects …: every model and the fine-tuned yolo26n*), against
  YOLO26n as shipped: PCK@0.2 0.57 →
  0.94 (every pretrained model: 0.57–0.70), median shoulder/elbow/wrist error
  18/19/15 → 8/8/9 px, arm angle error 7.0° → 4.9° (the lowest of all 9 models). But
  ArcTrac's peak angle got worse: within the marker–forearm
  bounds in 5 of 36 side-on videos (was 29), 8° below the marker bound (was 10°
  above). The cause is the shoulder: the model learned UCO's shoulder marker, a skin
  marker on top of the shoulder that rides up with the shoulder girdle as the arm
  rises. With the arm overhead the fine-tuned shoulder point sits 12% of the trunk
  length higher than YOLO26n's (3% lower with the arm down), and elevation is
  measured at that point. In a one-off check on the cached test landmarks
  (95th-percentile elevation, median over the 36 side-on videos), YOLO26n reads 150°;
  with only its shoulder replaced by the fine-tuned one, 121°; only the elbow, 161°;
  only the hip, 150°; UCO's own 2-D shoulder and elbow points give 140°. So the
  fine-tuned weights are better keypoints *for UCO's markers*, not a better angle, and are not a drop-in replacement for the shipped models. A next
  run could keep the base model's shoulder as the label (UCO points for the elbow
  and wrist only).
- **Running.** `make finetune-yolo-smoke` first (random images, no UCO data: checks
  the image, GPU, key and outputs). The stage is frozen so `dvc repro` never retrains
  by itself (a paid run whose weights differ every time); `make finetune-yolo` runs
  the launcher and records the run with `dvc commit`; then `make data-push` and commit
  `dvc.lock`. A run costs
  about $1–2; with `vertex.strategy: SPOT` a preempted job is resubmitted from scratch.
  Without GCP, `vertex.runner: local` trains on this machine instead.

## Experiments (pending team recordings)

Recordings go in `data/videos/` (git-ignored; to be versioned with DVC), named
`<exercise>_<view>_<nn>.mov`. Planned:

1. **Reference angles.** Hold the arm horizontal (~90°) and overhead (~170°);
   compare measured peaks, `image` vs `world` angles.
2. **Model size.** lite vs full vs heavy: angle agreement and seconds per video.
3. **Camera view.** Flexion side vs front; abduction front vs side (abduction is
   covered on public data by the REHAB24-6 evaluation above).
4. **Quality gate.** Deliberately bad recordings (arm out of frame, dark,
   partial body) should all be rejected; good ones accepted.
5. **Public data.** UI-PRMD / KIMORE shoulder exercises, if RGB video is available.
6. **Movement-check calibration.** Record each exercise done cleanly and with
   one deliberate fault at a time (lean away from the arm, lean back in flexion,
   shrug the shoulder early, bent elbow, drop the arm, 5+ reps getting lower);
   label them and measure how many faults each check catches and how many clean
   recordings it flags. Set the thresholds in `app/movement.py` from that.
   The REHAB24-6 evaluation gives a first number for abduction (unnamed
   mistakes, front and side views); team recordings would add the other
   exercises and one named fault at a time.
