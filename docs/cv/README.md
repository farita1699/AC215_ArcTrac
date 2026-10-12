# CV pipeline: pose estimation baseline

`services/cv-pipeline` turns an exercise video into the numbers the backend
scores: peak and mean shoulder angle, repetitions, and a quality verdict.

```
video ──▶ sample ~15 fps ──▶ MediaPipe Pose Landmarker ──▶ 33 landmarks/frame
      ──▶ elevation angle per frame (both arms) ──▶ pick the arm that moved most
      ──▶ smooth ──▶ peak / mean / reps ──▶ quality gate ──▶ POST /analyze response
```

| File | Role |
|---|---|
| `app/pose.py` | Decode frames with OpenCV, run MediaPipe in VIDEO mode, return landmarks in pixels and metres |
| `app/angles.py` | Geometry: elevation angle, active arm, smoothing, rep counting (pure numpy) |
| `app/analysis.py` | Landmarks → metrics + quality gate (pure numpy) |
| `app/main.py` | FastAPI endpoint; contract unchanged from the stub (`CVAnalyzeResponse`) |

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
`session_metrics.raw.cv_model_version`) records model, release, angle source and
code version, e.g. `pose_landmarker_full-v1+image-angles-0.2`.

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
