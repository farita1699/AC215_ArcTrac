"""Shoulder angles from pose landmarks: pure geometry, no MediaPipe needed.

Arm elevation is the angle at the shoulder between the trunk (shoulder -> hip)
and the upper arm (shoulder -> elbow): 0° with the arm at the side, 90° held out
horizontally, 180° straight overhead. Flexion, abduction and scaption are all arm
elevation in different planes (forward, sideways, in between), so one formula
covers all three. External rotation needs the forearm and is not handled yet."""

from dataclasses import dataclass

import numpy as np

# MediaPipe Pose landmark indices (33 per frame).
LANDMARKS = {
    "left": {"shoulder": 11, "elbow": 13, "wrist": 15, "hip": 23},
    "right": {"shoulder": 12, "elbow": 14, "wrist": 16, "hip": 24},
}


def angle_between(v1, v2) -> float:
    """Angle in degrees between two vectors; NaN if either has zero length."""
    v1, v2 = np.asarray(v1, dtype=float), np.asarray(v2, dtype=float)
    n1, n2 = np.linalg.norm(v1), np.linalg.norm(v2)
    if n1 == 0 or n2 == 0:
        return float("nan")
    cos = np.dot(v1, v2) / (n1 * n2)
    return float(np.degrees(np.arccos(np.clip(cos, -1.0, 1.0))))


def elevation_angle(shoulder, elbow, hip) -> float:
    """Arm elevation in degrees from three points (pixels or metres, 2-D or 3-D).
    Normalised image coordinates must be scaled to pixels first, or a 16:9 frame
    squashes the angle."""
    s = np.asarray(shoulder, dtype=float)
    return angle_between(np.asarray(hip, dtype=float) - s, np.asarray(elbow, dtype=float) - s)


def active_side(series: dict[str, np.ndarray]) -> str:
    """The arm that moved most (largest range of angles), ignoring NaN frames."""
    def spread(a: np.ndarray) -> float:
        a = a[~np.isnan(a)]
        return float(a.max() - a.min()) if a.size else -1.0

    return max(series, key=lambda side: spread(series[side]))


def smooth(series: np.ndarray, window: int = 5) -> np.ndarray:
    """Moving average that skips NaN frames (frames where the pose was lost)."""
    if series.size == 0:
        return series
    valid = ~np.isnan(series)
    kernel = np.ones(window)
    total = np.convolve(np.where(valid, series, 0.0), kernel, mode="same")
    count = np.convolve(valid.astype(float), kernel, mode="same")
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(count > 0, total / count, np.nan)


@dataclass
class Rep:
    """One repetition, as indices into the NaN-free angle array.

    start: last sample below the low threshold before the arm rose
    rise:  first sample above the high threshold
    peak:  highest sample
    fall:  last sample above the high threshold before the arm came back down
    end:   first sample back below the low threshold; None if the video ended first

    start -> rise and fall -> end cover the same band of angles, so their
    durations compare raising and lowering speed without counting holds."""

    start: int
    rise: int
    peak: int
    fall: int
    end: int | None = None


def segment_reps(series: np.ndarray, low_frac: float = 0.35, high_frac: float = 0.65) -> list[Rep]:
    """Up-and-down repetitions with hysteresis: a rep starts when the angle rises
    above `high_frac` of the session's range after having been below `low_frac`,
    and ends when it drops below `low_frac` again. Two thresholds stop jitter near
    a single threshold from counting one rep twice. NaN frames are skipped."""
    a = series[~np.isnan(series)]
    if a.size == 0 or a.max() - a.min() < 1e-6:
        return []
    lo, hi = a.min(), a.max()
    low = lo + low_frac * (hi - lo)
    high = lo + high_frac * (hi - lo)
    reps: list[Rep] = []
    last_low: int | None = None
    rep: Rep | None = None
    for i, x in enumerate(a):
        if x < low:
            if rep is not None:
                rep.end = i
                reps.append(rep)
                rep = None
            last_low = i
        elif rep is not None:
            if x > a[rep.peak]:
                rep.peak = i
            if x > high:
                rep.fall = i
        elif x > high and last_low is not None:
            rep = Rep(start=last_low, rise=i, peak=i, fall=i)
    if rep is not None:
        reps.append(rep)
    return reps


def count_reps(series: np.ndarray, low_frac: float = 0.35, high_frac: float = 0.65) -> int:
    """Number of repetitions (see segment_reps)."""
    return len(segment_reps(series, low_frac, high_frac))
