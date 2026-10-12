"""Shoulder angles from pose landmarks: pure geometry, no MediaPipe needed.

Arm elevation is the angle at the shoulder between the trunk (shoulder -> hip)
and the upper arm (shoulder -> elbow): 0° with the arm at the side, 90° held out
horizontally, 180° straight overhead. Flexion, abduction and scaption are all arm
elevation in different planes (forward, sideways, in between), so one formula
covers all three. External rotation needs the forearm and is not handled yet."""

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


def count_reps(series: np.ndarray, low_frac: float = 0.35, high_frac: float = 0.65) -> int:
    """Count up-and-down repetitions with hysteresis: a rep is counted when the
    angle rises above `high_frac` of the session's range after having been below
    `low_frac`. Two thresholds stop jitter near a single threshold from counting
    one rep twice."""
    a = series[~np.isnan(series)]
    if a.size == 0 or a.max() - a.min() < 1e-6:
        return 0
    lo, hi = a.min(), a.max()
    low = lo + low_frac * (hi - lo)
    high = lo + high_frac * (hi - lo)
    reps, armed = 0, False
    for x in a:
        if x < low:
            armed = True
        elif x > high and armed:
            reps += 1
            armed = False
    return reps
