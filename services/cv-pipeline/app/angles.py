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


# A repetition is a swing of the arm: up by at least this many degrees from its
# last low point, then down by at least as many from the top. The size of the swing
# follows the exercise plan's target (30% of it), within these bounds; without a
# plan it is the default. Chosen on REHAB24-6 abduction (docs/cv/README.md,
# "Counting repetitions"): a swing of 30-40 degrees found every labelled
# repetition, and 20 still finds small movements. Live coaching uses the same
# numbers (frontend/src/live/reps.ts). Bump REPS_VERSION when the rule changes.
REPS_VERSION = "reps-0.2"
SWING_TARGET_FRAC = 0.3
SWING_MIN_DEG = 20.0
SWING_MAX_DEG = 40.0
SWING_DEFAULT_DEG = 30.0
# Each repetition has a middle band, 35% to 65% of the way from the low point it
# started at to its top. The movement checks use it: frames above the band are
# "the top", and the times to pass through it compare raising with lowering.
LOW_FRAC = 0.35
HIGH_FRAC = 0.65


def swing_for(target_deg: float | None) -> float:
    """How far the arm must travel up and down to count as a repetition, given the
    target angle of the exercise plan (None: no plan)."""
    if target_deg is None:
        return SWING_DEFAULT_DEG
    return float(min(SWING_MAX_DEG, max(SWING_MIN_DEG, SWING_TARGET_FRAC * target_deg)))


@dataclass
class Rep:
    """One repetition, as indices into the NaN-free angle array.

    start: last sample below the repetition's low line before the arm rose
    rise:  first sample above its high line
    peak:  highest sample
    fall:  last sample above the high line
    end:   first sample back below the low line; None if the arm went up again, or
           the video ended, before it came that far down
    last:  last sample that belongs to the repetition: `end`, else the low point
           before the next repetition, else the last sample of the video
    open:  the video ended before the arm had come down by the swing

    start -> rise and fall -> end cover the same band of angles, so their
    durations compare raising and lowering speed without counting holds."""

    start: int
    rise: int
    peak: int
    fall: int
    end: int | None
    last: int
    open: bool = False


def segment_reps(series: np.ndarray, swing: float = SWING_DEFAULT_DEG) -> list[Rep]:
    """Up-and-down repetitions: the angle rises by at least `swing` from its last
    low point and then comes down again, by at least `swing` from the top or below
    the repetition's low line (most of the way back to where it started), whichever
    happens first. Nothing about the rule depends on what comes later in the
    recording, so a repetition counts the same whatever follows it, and live
    coaching can apply it frame by frame. A rise the video ends in is counted too
    (`open`). NaN frames are skipped."""
    a = series[~np.isnan(series)]
    if a.size == 0:
        return []
    turns: list[tuple[int, int, bool]] = []  # (low point before, top, open)
    valley, peak = 0, None
    for i, x in enumerate(a):
        if peak is None:
            if x < a[valley]:
                valley = i
            elif x - a[valley] >= swing:
                peak = i
        else:
            if x > a[peak]:
                peak = i
            elif a[peak] - x >= swing or x < a[valley] + LOW_FRAC * (a[peak] - a[valley]):
                turns.append((valley, peak, False))
                valley, peak = i, None
    # Where the frames of the last repetition stop: the lowest point after it, or
    # the end of the video when the arm was still up.
    after = valley
    if peak is not None:
        turns.append((valley, peak, True))
        after = len(a) - 1
    reps: list[Rep] = []
    for n, (v, p, is_open) in enumerate(turns):
        # A repetition's frames stop at the low point the next one starts from.
        limit = turns[n + 1][0] if n + 1 < len(turns) else after
        low = a[v] + LOW_FRAC * (a[p] - a[v])
        high = a[v] + HIGH_FRAC * (a[p] - a[v])
        start = v + int(np.flatnonzero(a[v : p + 1] < low)[-1])
        rise = start + 1 + int(np.flatnonzero(a[start + 1 : p + 1] > high)[0])
        below = np.flatnonzero(a[p : limit + 1] < low)
        end = p + int(below[0]) if below.size else None
        last = end if end is not None else limit
        fall = p + int(np.flatnonzero(a[p : last + 1] > high)[-1])
        reps.append(Rep(start, rise, p, fall, end, last, is_open))
    return reps


def count_reps(series: np.ndarray, swing: float = SWING_DEFAULT_DEG) -> int:
    """Number of repetitions (see segment_reps)."""
    return len(segment_reps(series, swing))
