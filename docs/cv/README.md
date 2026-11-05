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
- End-to-end check: a synthetic 5 s test video (a moving circle, no person), uploaded through the
  app, returns `needs_retake` with "no person was detected" in ~1.4 s.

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
