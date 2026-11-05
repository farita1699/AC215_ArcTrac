"""Angle geometry and rep counting (no MediaPipe needed)."""

import math

import numpy as np
import pytest

from app.angles import active_side, count_reps, elevation_angle, segment_reps, smooth

# Image coordinates: x right, y DOWN. Shoulder at origin, hip straight below.
SHOULDER, HIP = (0, 0), (0, 100)


@pytest.mark.parametrize(
    ("elbow", "expected"),
    [
        ((0, 50), 0),  # arm hanging at the side
        ((50, 0), 90),  # arm held out horizontally
        ((0, -50), 180),  # arm straight overhead
        ((50, -50), 135),  # halfway between horizontal and overhead
    ],
)
def test_elevation_angle_2d(elbow, expected):
    assert elevation_angle(SHOULDER, elbow, HIP) == pytest.approx(expected)


def test_elevation_angle_3d_ignores_plane_of_movement():
    # Arm forward (flexion) and arm sideways (abduction) at the same height.
    trunk = (0, -1, 0)
    assert elevation_angle((0, 0, 0), (0, 0, 1), trunk) == pytest.approx(90)
    assert elevation_angle((0, 0, 0), (1, 0, 0), trunk) == pytest.approx(90)


def test_elevation_angle_degenerate_is_nan():
    assert math.isnan(elevation_angle((0, 0), (0, 0), (0, 1)))


def test_active_side_is_the_arm_that_moved():
    still = np.array([10, 11, 10, 12.0])
    moving = np.array([10, 60, 120, 40.0])
    assert active_side({"left": still, "right": moving}) == "right"


def test_smooth_skips_lost_frames():
    out = smooth(np.array([10, np.nan, 30.0]), window=3)
    assert out[1] == pytest.approx(20)


def waves(reps: int, peak: float, noise: float = 0.0, seed: int = 0) -> np.ndarray:
    t = np.linspace(0, reps * 2 * np.pi, reps * 30)
    rng = np.random.default_rng(seed)
    return peak * (0.5 - 0.5 * np.cos(t)) + rng.normal(0, noise, t.shape)


def test_count_reps_clean_waves():
    assert count_reps(waves(8, 120)) == 8


def test_count_reps_ignores_jitter_near_threshold():
    assert count_reps(waves(10, 120, noise=4.0)) == 10


def test_count_reps_still_arm_is_zero():
    assert count_reps(np.full(50, 15.0)) == 0


def test_segment_reps_marks_each_phase():
    s = waves(3, 120)
    reps = segment_reps(s)
    assert len(reps) == count_reps(s) == 3
    for r in reps:
        assert r.start < r.rise <= r.peak <= r.fall < r.end
        assert s[r.peak] == pytest.approx(120, abs=1)


def test_segment_reps_open_last_rep_has_no_end():
    s = waves(2, 120)
    reps = segment_reps(s[: len(s) * 3 // 4])  # video stops with the arm up
    assert reps[-1].end is None
