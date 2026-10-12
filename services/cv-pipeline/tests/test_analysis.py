"""Landmarks -> metrics + quality gate, using synthetic poses (no MediaPipe)."""

import numpy as np
import pytest

from app.analysis import analyze
from app.angles import LANDMARKS
from app.pose import Frame, VideoPose

FPS = 15


def pose_at(angle_deg: float, side: str = "right", visibility: float = 0.99) -> Frame:
    """A standing person in pixels with one arm raised to `angle_deg`."""
    pts = np.zeros((33, 3))
    pts[:, 2] = visibility
    for s in ("left", "right"):
        i = LANDMARKS[s]
        sx = 300 if s == "right" else 400
        pts[i["shoulder"]] = (sx, 200, visibility)
        pts[i["hip"]] = (sx, 400, visibility)
        pts[i["elbow"]] = (sx, 300, visibility)  # arm hanging down
    i = LANDMARKS[side]
    a = np.radians(angle_deg)
    # Angle from "straight down" (0°) towards "straight up" (180°), in image coords (y down).
    pts[i["elbow"]] = (pts[i["shoulder"], 0] - 100 * np.sin(a), 200 + 100 * np.cos(a), visibility)
    return Frame(t_ms=0, image=pts)


def video(angles, **kw) -> VideoPose:
    frames = []
    for n, a in enumerate(angles):
        f = pose_at(a, **kw) if a is not None else Frame(t_ms=0)
        f.t_ms = int(n * 1000 / FPS)
        frames.append(f)
    return VideoPose(fps=FPS, width=640, height=480, frames=frames)


def reps(n: int, peak: float) -> list[float]:
    t = np.linspace(0, n * 2 * np.pi, n * 45)  # 3 s per rep at 15 fps
    return list(peak * (0.5 - 0.5 * np.cos(t)))


def test_good_recording_measures_peak_and_reps():
    r = analyze(video(reps(5, 120)), "flexion")
    assert r.quality_issues == []
    assert r.quality_score >= 0.6
    assert r.side == "right"
    assert r.rep_count == 5
    assert r.peak_angle_deg == pytest.approx(120, abs=2)  # smoothing trims the tip slightly


def test_left_arm_is_detected():
    assert analyze(video(reps(4, 100), side="left"), "abduction").side == "left"


def test_short_clip_fails_quality_gate():
    r = analyze(video(reps(1, 120)[:20]), "flexion")
    assert any("too short" in i for i in r.quality_issues)
    assert r.quality_score < 0.6


def test_person_missing_in_many_frames_fails():
    angles = reps(5, 120)
    angles = [a if n % 2 else None for n, a in enumerate(angles)]  # lost every other frame
    r = analyze(video(angles), "flexion")
    assert any("not fully visible" in i for i in r.quality_issues)
    assert r.quality_score < 0.6


def test_hidden_joints_fail():
    r = analyze(video(reps(5, 120), visibility=0.2), "flexion")
    assert r.quality_score < 0.6


def test_no_movement_fails():
    r = analyze(video([10.0] * 150), "flexion")
    assert any("little arm movement" in i for i in r.quality_issues)


def test_external_rotation_not_supported_yet():
    r = analyze(video(reps(5, 60)), "external_rotation")
    assert r.quality_score == 0
    assert "not available yet" in r.quality_issues[0]
