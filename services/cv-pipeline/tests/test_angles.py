"""Angle geometry and rep counting (no MediaPipe needed)."""

import math

import numpy as np
import pytest

from app.angles import (
    active_side,
    count_reps,
    elevation_angle,
    segment_reps,
    smooth,
    swing_for,
)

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
    assert len(reps) == 2
    assert reps[-1].end is None and reps[-1].open and reps[-1].last == len(s) * 3 // 4 - 1
    assert not reps[0].open


def up_down(*peaks: float, low: float = 10.0, floor: float | None = None) -> np.ndarray:
    """The arm at `low`, then up to each peak and back (to `floor` between repetitions)."""
    out, at = [low] * 5, low
    for n, peak in enumerate(peaks):
        down_to = low if floor is None or n == len(peaks) - 1 else floor
        out += list(np.linspace(at, peak, 12)[1:]) + list(np.linspace(peak, down_to, 12)[1:])
        at = down_to
    return np.array(out + [low] * 5)


def test_a_repetition_counts_whatever_comes_after_it():
    """The rule this replaced took its thresholds from the whole recording, so two
    low repetitions before two high ones were not counted."""
    assert count_reps(up_down(70, 72)) == 2
    assert count_reps(up_down(70, 72, 140, 140)) == 4
    assert count_reps(up_down(140, 140, 70, 72)) == 4


def test_a_repetition_is_a_swing_up_and_down_of_at_least_the_given_size():
    s = up_down(35, 60)  # 25 and 50 degrees above the low point
    assert count_reps(s, swing=20) == 2
    assert count_reps(s, swing=30) == 1
    assert count_reps(s, swing=60) == 0
    assert count_reps(np.array([])) == 0


def test_a_dip_at_the_top_smaller_than_the_swing_is_one_repetition():
    s = np.array([10, 50, 90, 120, 100, 122, 80, 40, 10.0])
    reps = segment_reps(s, swing=30)
    assert len(reps) == 1 and s[reps[0].peak] == 122
    assert len(segment_reps(s, swing=20)) == 2  # with a smaller swing the dip splits it


def test_an_arm_not_lowered_all_the_way_still_makes_repetitions():
    s = up_down(120, 120, 120, floor=70)
    reps = segment_reps(s, swing=30)
    assert len(reps) == 3
    first, second, third = reps
    # 35% of the way from 10 to 120 is 48.5: the first lowering stops at 70, above it.
    assert first.end is None and s[first.last] == 70 and not first.open
    # The second starts from 70, so its own band is 87.5 to 102.5, and it comes back below that.
    assert second.start >= first.last and second.end is not None and s[second.end] < 87.5
    assert third.end is not None and s[third.end] < 87.5
    for r in reps:
        assert r.start < r.rise <= r.peak <= r.fall <= r.last


def test_the_frames_of_the_last_repetition_stop_at_the_lowest_point_after_it():
    s = np.array([10, 60, 120, 80, 62, 60, 66, 64.0])  # the arm stays up at about 60
    (rep,) = segment_reps(s, swing=30)
    assert rep.end is None and rep.last == 5 and not rep.open


def test_the_swing_follows_the_plan_within_bounds():
    assert swing_for(None) == 30
    assert swing_for(90) == pytest.approx(27)
    assert swing_for(40) == 20  # never below 20: smaller swings are not an attempt
    assert swing_for(170) == 40  # nor above 40: a patient far from the target still counts


def test_a_small_repetition_counts_once_the_arm_is_most_of_the_way_back():
    """Up 35 degrees and back to 8 above where it started: 27 down, less than the
    swing of 30, but below the repetition's low line. Waiting for the full swing
    would leave it unfinished for as long as the arm rests there."""
    s = np.array([10, 20, 30, 45, 30, 18, 18, 18.0])
    (rep,) = segment_reps(s, swing=30)
    assert not rep.open and rep.end == 5
    assert segment_reps(np.array([10, 20, 30, 45, 30, 25, 25.0]), swing=30)[0].open  # not yet
