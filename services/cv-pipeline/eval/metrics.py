"""Scoring helpers for the UCO evaluation: angles against the vertical, peaks
with production smoothing, keypoint error and PCK, agreement statistics and
subject-bootstrap confidence intervals. Pure numpy (tests/test_uco_eval.py).

UCO marks no hip or trunk, so ArcTrac's hip-referenced elevation has no direct
ground truth. Both sides are therefore also compared as "arm against straight
down" (+y). UCO's p3d +y is gravity-down, and image +y is within ~5° of gravity
at the shoulder on every UCO camera. MediaPipe's world +y follows the camera, not
gravity: cam0 looks up ~18°, cam1 down ~10°, cams 2-4 are level within ~2°. So
3-D world arm-vs-vertical angles carry a per-camera pitch bias; ArcTrac's
hip-referenced angle (two vectors in one frame) does not."""

import math
from collections.abc import Callable, Sequence

import numpy as np

from app.angles import smooth

DOWN_2D = np.array([0.0, 1.0])
DOWN_3D = np.array([0.0, 1.0, 0.0])
# Fewer people than this and a subject bootstrap is not a confidence interval: n
# subjects allow only C(2n-1, n) distinct resamples (10 for 3), the percentile
# interval is just their min-max, and its coverage falls far below the nominal level.
MIN_CI_SUBJECTS = 10
REST_MAX_DEG = 25.0  # upper arm within this of straight down: hanging, at rest


def vertical_angle(start, end) -> np.ndarray:
    """Angle in degrees of each segment start -> end from straight down: 0° hanging,
    90° horizontal, 180° straight up. 2-D (pixels) or 3-D; NaN for missing points
    or zero length."""
    d = np.asarray(end, dtype=float) - np.asarray(start, dtype=float)
    down = DOWN_2D if d.shape[-1] == 2 else DOWN_3D
    length = np.linalg.norm(d, axis=-1)
    with np.errstate(invalid="ignore", divide="ignore"):
        cos = (d @ down) / length
    out = np.degrees(np.arccos(np.clip(cos, -1.0, 1.0)))
    return np.where(length > 0, out, np.nan)  # NaN length compares False


def elbow_bend(shoulder, elbow, wrist) -> np.ndarray:
    """Elbow bend in degrees per row (0° = straight arm), as movement.bent_elbow
    defines it: 180° minus the angle at the elbow. NaN for missing points."""
    a = np.asarray(shoulder, dtype=float) - np.asarray(elbow, dtype=float)
    b = np.asarray(wrist, dtype=float) - np.asarray(elbow, dtype=float)
    norm = np.linalg.norm(a, axis=-1) * np.linalg.norm(b, axis=-1)
    with np.errstate(invalid="ignore", divide="ignore"):
        cos = np.sum(a * b, axis=-1) / norm
    return np.where(norm > 0, 180.0 - np.degrees(np.arccos(np.clip(cos, -1.0, 1.0))), np.nan)


def peak(series: np.ndarray) -> float:
    """Highest value after app.angles.smooth, as ArcTrac reports peak_angle_deg."""
    s = smooth(np.asarray(series, dtype=float))
    return float(np.nanmax(s)) if np.any(~np.isnan(s)) else math.nan


def rep_top_indices(series: np.ndarray, frames: np.ndarray, reps: Sequence,
                    hole: np.ndarray | None = None, reach: int = 3) -> list[int | None]:
    """Index of the highest value of `series` (one per sampled video frame in
    `frames`) within each repetition's [init_frame, final_frame]. None for a rep with
    no value, or whose highest value lies within `reach` samples of a `hole` sample
    (truth missing there): the real top may be inside the hole. `reach` 3 covers the
    2 samples app.angles.smooth spills into a hole, plus one."""
    out: list[int | None] = []
    for r in reps:
        idx = np.flatnonzero((frames >= r.init_frame) & (frames <= r.final_frame)
                            & ~np.isnan(series))
        if not idx.size:
            out.append(None)
            continue
        i = int(idx[np.argmax(series[idx])])
        censored = hole is not None and bool(hole[max(0, i - reach): i + reach + 1].any())
        out.append(None if censored else i)
    return out


def rep_tops(series: np.ndarray, frames: np.ndarray, reps: Sequence,
             hole: np.ndarray | None = None, reach: int = 3) -> list[float]:
    """Highest value within each repetition (rep_top_indices); NaN where there is none."""
    return [math.nan if i is None else float(series[i])
            for i in rep_top_indices(series, frames, reps, hole, reach)]


def long_runs(mask: np.ndarray, min_len: int) -> np.ndarray:
    """mask, keeping only runs of at least min_len consecutive True values."""
    m = np.asarray(mask, dtype=bool)
    edges = np.flatnonzero(np.diff(np.r_[0, m.astype(np.int8), 0]))
    out = np.zeros_like(m)
    for a, b in zip(edges[::2], edges[1::2], strict=True):
        if b - a >= min_len:
            out[a:b] = True
    return out


def frame_errors(pred: np.ndarray, truth: np.ndarray) -> tuple[float, float, int]:
    """(MAE, mean signed error, frames) over frames where both are known."""
    d = np.asarray(pred, dtype=float) - np.asarray(truth, dtype=float)
    d = d[~np.isnan(d)]
    if not d.size:
        return math.nan, math.nan, 0
    return float(np.mean(np.abs(d))), float(np.mean(d)), int(d.size)


def keypoint_errors(pred: np.ndarray, truth: np.ndarray) -> dict[str, np.ndarray]:
    """pred, truth: (frames, joints, 2) pixels on usable frames. Per joint: the
    median error (accuracy), plus two DIAGNOSTICS that are not model accuracy: the
    per-clip constant offset (median of pred - truth, fitted on the same ground
    truth it is scored against, so it absorbs any constant model bias as well as
    marker placement) and the median error left once it is removed (which cannot
    see constant model error)."""
    d = np.asarray(pred, dtype=float) - np.asarray(truth, dtype=float)
    err = np.linalg.norm(d, axis=2)
    offset = np.median(d, axis=0)
    return {
        "error": err,
        "median": np.median(err, axis=0),
        "offset": np.linalg.norm(offset, axis=1),
        "residual": np.median(np.linalg.norm(d - offset, axis=2), axis=0),
    }


def rest_length(shoulder: np.ndarray, elbow: np.ndarray, max_deg: float = REST_MAX_DEG,
                min_rows: int = 5) -> float:
    """PCK scale: the upper arm's 2-D length at rest, the median shoulder -> elbow
    distance over the rows where that segment is within `max_deg` of image-down (the
    arm hanging); NaN with fewer than `min_rows` such rows. A rest-pose length is
    steady: the marker upper arm shortens 12-15% at the top of a raise (the shoulder
    marker sits off the joint), while at rest it is the same pose for every camera,
    movement and person; on UCO it agrees with a 3-D-defined rest within ~3%. (The
    rigid forearm is no alternative: in external rotation it points at the camera,
    and its 2-D length is 0.55-0.95x the upper arm's, depending on the camera.)"""
    d = np.asarray(elbow, dtype=float) - np.asarray(shoulder, dtype=float)
    rest = vertical_angle(np.zeros_like(d), d) <= max_deg  # NaN compares False
    if int(rest.sum()) < min_rows:
        return math.nan
    return float(np.median(np.linalg.norm(d[rest], axis=-1)))


def pck(errors: np.ndarray, length: float, fraction: float) -> float:
    """Share of keypoints within fraction x length of the ground truth."""
    e = np.asarray(errors, dtype=float).ravel()
    return float(np.mean(e < fraction * length)) if e.size and length > 0 else math.nan


def agreement(diff: np.ndarray) -> dict[str, float]:
    """Bland-Altman summary of prediction - truth: bias, 95% limits of agreement,
    share within ±5° and ±10°."""
    d = np.asarray(diff, dtype=float)
    d = d[~np.isnan(d)]
    if d.size < 2:
        return {}
    sd = float(np.std(d, ddof=1))
    bias = float(np.mean(d))
    return {"bias": bias, "loa_low": bias - 1.96 * sd, "loa_high": bias + 1.96 * sd,
            "within_5": float(np.mean(np.abs(d) <= 5)),
            "within_10": float(np.mean(np.abs(d) <= 10))}


STATS: dict[str, Callable[[np.ndarray], np.ndarray]] = {
    "mean": lambda a: np.nanmean(a, axis=-1),
    "median": lambda a: np.nanmedian(a, axis=-1),
}


def bootstrap_ci(values: Sequence[float], subjects: Sequence[str], stat: str = "median",
                 n_boot: int = 1000, seed: int = 0, level: float = 0.95,
                 min_subjects: int = 2) -> tuple[float, float, float]:
    """(statistic, CI low, CI high) with the interval from resampling SUBJECTS with
    replacement: frames and cameras of one person are not independent, so the
    person is the unit. Deterministic for a given seed and number of subjects. With
    fewer than `min_subjects` people the interval is NaN (see MIN_CI_SUBJECTS)."""
    v = np.asarray(values, dtype=float)
    s = np.asarray(subjects)
    keep = ~np.isnan(v)
    v, s = v[keep], s[keep]
    if not v.size:
        return math.nan, math.nan, math.nan
    fn = STATS[stat]
    value = float(fn(v))
    people = sorted(set(s.tolist()), key=lambda x: (len(x), x))
    if len(people) < max(2, min_subjects) or n_boot <= 0:
        return value, math.nan, math.nan
    # One row per person, NaN-padded, so a whole resample is one fancy index.
    per = [v[s == p] for p in people]
    table = np.full((len(people), max(len(x) for x in per)), np.nan)
    for i, x in enumerate(per):
        table[i, : len(x)] = x
    draws = np.random.default_rng(seed).integers(0, len(people), size=(n_boot, len(people)))
    stats = fn(table[draws].reshape(n_boot, -1))
    lo, hi = np.percentile(stats, [50 * (1 - level), 50 * (1 + level)])
    return value, float(lo), float(hi)
