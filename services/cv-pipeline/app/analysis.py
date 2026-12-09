"""Pose landmarks -> shoulder metrics + quality gate. Pure numpy, so it is tested
with synthetic landmarks (tests/test_analysis.py) without MediaPipe or videos.

ANGLE_SOURCE picks the coordinates the angle is measured in:
- "image": 2-D pixels. Accurate when the arm moves parallel to the camera (side
  view for flexion, front view for abduction); underestimates otherwise.
- "world": MediaPipe's 3-D estimate in metres. Independent of camera angle but
  depth is estimated from a single camera, so noisier.
Which is better on real recordings is the first CV experiment (docs/cv/)."""

import os
from dataclasses import dataclass, field

import numpy as np

from app import movement
from app.angles import LANDMARKS, active_side, count_reps, elevation_angle, smooth, swing_for
from app.pose import VideoPose

ANGLE_SOURCE = os.getenv("ARCTRAC_ANGLE_SOURCE", "image")
ELEVATION_EXERCISES = {"flexion", "abduction", "scaption"}

MIN_VISIBILITY = 0.5  # MediaPipe visibility below this = joint treated as hidden
MIN_DURATION_S = 3.0
MIN_TRACKED_SHARE = 0.8  # share of frames where the moving arm must be tracked
MIN_RANGE_DEG = 20.0  # less movement than this is not an exercise attempt


@dataclass
class Analysis:
    peak_angle_deg: float = 0.0
    mean_angle_deg: float = 0.0
    rep_count: int = 0
    quality_score: float = 0.0
    quality_issues: list[str] = field(default_factory=list)
    angle_series: list[float] = field(default_factory=list)
    side: str | None = None
    camera_view: str | None = None
    movement_checks: list[dict] = field(default_factory=list)  # see app/movement.py


def side_series(video: VideoPose, side: str, source: str = ANGLE_SOURCE) -> np.ndarray:
    """Elevation angle per frame for one arm; NaN where the person or any of the
    three joints was not confidently seen."""
    idx = LANDMARKS[side]
    joints = (idx["shoulder"], idx["elbow"], idx["hip"])
    out = np.full(len(video.frames), np.nan)
    for i, f in enumerate(video.frames):
        if f.image is None or min(f.image[j, 2] for j in joints) < MIN_VISIBILITY:
            continue
        pts = f.image[:, :2] if source == "image" else f.world
        if pts is None:
            continue
        out[i] = elevation_angle(pts[joints[0]], pts[joints[1]], pts[joints[2]])
    return out


def analyze(video: VideoPose, exercise: str, source: str = ANGLE_SOURCE,
            target_deg: float | None = None) -> Analysis:
    """`target_deg` is the target angle of the patient's exercise plan, when there
    is one: it sets how large a swing of the arm counts as a repetition."""
    if exercise not in ELEVATION_EXERCISES:
        return Analysis(quality_issues=[f"{exercise.replace('_', ' ')} analysis is not available yet"])
    if not video.frames:
        return Analysis(quality_issues=["the video has no readable frames"])

    issues: list[str] = []
    if video.duration_s < MIN_DURATION_S:
        issues.append("recording is too short; record all repetitions (at least a few seconds)")
    person_share = float(np.mean([f.image is not None for f in video.frames]))
    if person_share == 0:
        return Analysis(quality_issues=["no person was detected; keep your whole upper body in frame"])
    if person_share < MIN_TRACKED_SHARE:
        issues.append(
            f"you were not fully visible in {100 * (1 - person_share):.0f}% of the video; "
            "keep your whole upper body in frame"
        )

    per_side = {s: side_series(video, s, source) for s in LANDMARKS}
    side = active_side(per_side)
    raw = per_side[side]
    tracked_share = float(np.mean(~np.isnan(raw)))
    if person_share >= MIN_TRACKED_SHARE and tracked_share < MIN_TRACKED_SHARE:
        issues.append(
            f"your {side} shoulder, elbow or hip was hidden in "
            f"{100 * (1 - tracked_share):.0f}% of the video; face the camera as instructed"
        )

    series = smooth(raw)
    valid = series[~np.isnan(series)]
    if valid.size == 0:
        return Analysis(quality_issues=issues or ["no person was detected in the video"])
    if valid.max() - valid.min() < MIN_RANGE_DEG:
        issues.append("very little arm movement was detected; make sure the exercising arm is in view")

    # Score = share of frames usable for measurement; any issue caps it below the
    # backend's 0.6 gate (backend/app/core/config.py: quality_threshold).
    score = round(person_share * tracked_share, 2)
    if issues:
        score = min(score, 0.5)
    swing = swing_for(target_deg)
    form = movement.assess(video, side, series, source, MIN_VISIBILITY, swing)
    return Analysis(
        peak_angle_deg=round(float(valid.max()), 1),
        mean_angle_deg=round(float(valid.mean()), 1),
        rep_count=count_reps(series, swing),
        quality_score=score,
        quality_issues=issues,
        angle_series=[round(float(x), 1) for x in valid],
        side=side,
        camera_view=form.camera_view,
        movement_checks=form.checks,
    )
