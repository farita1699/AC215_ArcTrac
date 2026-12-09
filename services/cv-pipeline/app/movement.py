"""Movement checks: HOW an exercise was performed, not only how far the arm went.

Each check turns pose landmarks into one number per repetition, compares it with
a fixed threshold and reports one of:

    {"check": "trunk_lean", "status": "flagged", "value": 14, "threshold": 10,
     "unit": "deg", "severity": "mild", "reps": [2, 3],
     "detail": "sideways, away from the exercising arm"}
    {"check": "bent_elbow", "status": "ok", "value": 8, "threshold": 30, "unit": "deg"}
    {"check": "shoulder_hiking", "status": "not_assessed", "reason": "needs a recording facing the camera"}

The numbers are computed here, in code, so the agent's LLM only explains them
(and its verifier can check every number it repeats). A flagged check is a
coaching point for the patient and the PT, never a red flag: escalation stays
with the backend's hard rules.

| check | measures | flagged at |
|---|---|---|
| trunk_lean | trunk tilt (other side's hip -> shoulder) during a rep vs rest, image plane | >= 12° |
| shoulder_hiking | ear-shoulder gap shrinking while the arm is below 90° (not side-on) | >= 30% |
| bent_elbow | elbow bend near the top of each rep | >= 49° |
| uneven_reps | spread of the repetition peaks (needs 3+ reps) | >= 25° |
| fast_lowering | lowering time as % of raising time through the same band (needs 2+ reps) | <= 50% |

THRESHOLDS ARE CALIBRATED FOR FALSE ALARMS ONLY (checks-0.2): eval/check_calibration.py
set each one so that at most 5% of UCO's clean flexion videos are flagged (27 healthy
volunteers, MediaPipe full, the marked arm), overall and on held-out subjects, and
never more sensitive than the first, geometry-based values. Whether real faults are
still caught is untested until recordings with deliberate faults exist
(docs/cv/README.md, experiment 6). Bump CHECKS_VERSION whenever a threshold or a
definition changes; it is part of the cv model_version stored with every session."""

from dataclasses import dataclass

import numpy as np

from app.angles import (
    LANDMARKS,
    SWING_DEFAULT_DEG,
    Rep,
    angle_between,
    segment_reps,
    smooth,
)
from app.pose import Frame, VideoPose

CHECKS_VERSION = "checks-0.2"

NOSE = 0
EARS = {"left": 7, "right": 8}

REST_FRAC = 0.2  # frames in the bottom 20% of the session's angle range = arm at rest
MIN_REST_FRAMES = 3
# Shoulder width / torso height in the image: ~0.75 facing the camera, near 0 side-on.
FRONT_MIN_RATIO = 0.5
SIDE_MAX_RATIO = 0.25
# Above this the shoulder girdle normally rises with the arm: on team recordings
# (healthy subject) the ear-shoulder gap shrank ~16-20% by 90-100° and 34% by 120°.
HIKE_MAX_ELEVATION_DEG = 90.0
UNEVEN_MIN_REPS = 3
TEMPO_MIN_REPS = 2


@dataclass(frozen=True)
class Rule:
    threshold: float  # flagged at or beyond this
    moderate: float  # severity "moderate" at or beyond this, else "mild"
    unit: str
    lower_is_worse: bool = False

    def reached(self, value: float, level: float) -> bool:
        return value <= level if self.lower_is_worse else value >= level


# Clean UCO flexion videos flagged (checks-0.1 -> 0.2): trunk_lean 9% -> 2%,
# bent_elbow 24% -> 4% (healthy volunteers bend the elbow 20° at the top, median),
# uneven_reps 8% -> 4%; shoulder_hiking (2%) and fast_lowering (0.4%) already met
# the 5% target. Moderate keeps its distance from the threshold.
RULES = {
    "trunk_lean": Rule(12, 22, "deg"),
    "shoulder_hiking": Rule(30, 50, "%"),
    "bent_elbow": Rule(49, 69, "deg"),
    "uneven_reps": Rule(25, 40, "deg"),
    "fast_lowering": Rule(50, 33, "%", lower_is_worse=True),
}


@dataclass
class Movement:
    camera_view: str  # front | side | oblique | unknown
    checks: list[dict]


@dataclass
class _Ctx:
    video: VideoPose
    side: str
    source: str
    min_visibility: float
    elevation: np.ndarray  # smoothed elevation per frame, NaN where the arm was not tracked
    tracked: np.ndarray  # frame indices that have an elevation value, in order
    reps: list[Rep]  # indices into `tracked`
    rest: np.ndarray  # bool per frame: arm at rest
    view: str

    def rep_frames(self, rep: Rep, top_only: bool = False) -> np.ndarray:
        """Frame indices of one repetition, or only of its part above its high line."""
        if top_only:
            return self.tracked[rep.rise : rep.fall + 1]
        return self.tracked[rep.start : rep.last + 1]


def _result(check: str, value: float, reps: list[int], detail: str = "") -> dict:
    rule = RULES[check]
    value = round(float(value))
    out = {"check": check, "status": "ok", "value": value, "threshold": rule.threshold,
           "unit": rule.unit}
    if rule.reached(value, rule.threshold):
        severity = "moderate" if rule.reached(value, rule.moderate) else "mild"
        out |= {"status": "flagged", "severity": severity, "reps": reps}
    if detail:
        out["detail"] = detail
    return out


def _skip(check: str, reason: str) -> dict:
    return {"check": check, "status": "not_assessed", "reason": reason}


def _landmark_series(ctx: _Ctx, joints: list[int], fn) -> np.ndarray:
    """fn(frame) for frames where every joint is visible, NaN elsewhere; smoothed
    like the elevation angle so one jittery frame cannot decide a check."""
    out = np.full(len(ctx.video.frames), np.nan)
    for i, f in enumerate(ctx.video.frames):
        if f.image is None or min(f.image[j, 2] for j in joints) < ctx.min_visibility:
            continue
        out[i] = fn(f)
    return smooth(out)


def _median(values: np.ndarray) -> float | None:
    v = values[~np.isnan(values)]
    return float(np.median(v)) if v.size else None


def _rest_median(ctx: _Ctx, series: np.ndarray) -> float | None:
    """The series' value in the resting posture (arm down), or None if too few frames."""
    v = series[ctx.rest]
    v = v[~np.isnan(v)]
    return float(np.median(v)) if v.size >= MIN_REST_FRAMES else None


def _rest_frames(ctx: _Ctx) -> list[Frame]:
    return [ctx.video.frames[i] for i in np.flatnonzero(ctx.rest)
            if ctx.video.frames[i].image is not None]


def _mean_visibility(video: VideoPose, joints: list[int]) -> float:
    vis = [min(f.image[j, 2] for j in joints) for f in video.frames if f.image is not None]
    return float(np.mean(vis)) if vis else 0.0


def camera_view(video: VideoPose, frames: np.ndarray) -> str:
    """front / side / oblique from shoulder width relative to torso height, in
    pixels, over the given (resting) frames. Positions of hidden joints are used
    too: side-on, MediaPipe places the far shoulder next to the near one, which
    is exactly the signal."""
    ls, rs = LANDMARKS["left"]["shoulder"], LANDMARKS["right"]["shoulder"]
    lh, rh = LANDMARKS["left"]["hip"], LANDMARKS["right"]["hip"]
    ratios = []
    for i in frames:
        p = video.frames[i].image
        if p is None:
            continue
        torso = abs((p[lh, 1] + p[rh, 1]) / 2 - (p[ls, 1] + p[rs, 1]) / 2)
        if torso > 0:
            ratios.append(abs(p[ls, 0] - p[rs, 0]) / torso)
    if not ratios:
        return "unknown"
    r = float(np.median(ratios))
    return "front" if r >= FRONT_MIN_RATIO else "side" if r <= SIDE_MAX_RATIO else "oblique"


# ---- checks (each function name is the check's code) ---------------------------

def trunk_lean(ctx: _Ctx) -> dict:
    """Tilt of the trunk line (hip -> shoulder) from vertical in the image,
    relative to the resting posture so a tilted camera does not count. Facing
    the camera this is leaning sideways; side-on, leaning forward or backward.

    The line runs through the NON-exercising side: the exercising shoulder's
    landmark moves with the arm (on team recordings it shifted the line by up
    to 11° with no actual lean, vs <= 4° on the other side). Only if that side
    is mostly hidden does the exercising side stand in."""
    other = "left" if ctx.side == "right" else "right"
    trunk_side = other if _mean_visibility(
        ctx.video, [LANDMARKS[other]["shoulder"], LANDMARKS[other]["hip"]]
    ) >= ctx.min_visibility else ctx.side
    shoulder, hip = LANDMARKS[trunk_side]["shoulder"], LANDMARKS[trunk_side]["hip"]

    def tilt(f: Frame) -> float:
        dx, dy = f.image[shoulder, :2] - f.image[hip, :2]
        return float(np.degrees(np.arctan2(dx, -dy)))  # y points down; + = shoulder to image right

    s = _landmark_series(ctx, [shoulder, hip], tilt)
    base = _rest_median(ctx, s)
    if base is None:
        return _skip("trunk_lean", "trunk not visible with the arm at rest")
    per_rep = []  # (rep number, |lean| rounded, signed lean)
    for n, rep in enumerate(ctx.reps, 1):
        lean = s[ctx.rep_frames(rep)] - base
        lean = lean[~np.isnan(lean)]
        if lean.size:
            k = int(np.argmax(np.abs(lean)))
            per_rep.append((n, round(abs(float(lean[k]))), float(lean[k])))
    if not per_rep:
        return _skip("trunk_lean", "trunk not visible during the repetitions")
    rule = RULES["trunk_lean"]
    _, value, signed = max(per_rep, key=lambda r: r[1])
    out = _result("trunk_lean", value, [n for n, v, _ in per_rep if rule.reached(v, rule.threshold)])
    if out["status"] == "flagged" and (direction := _lean_direction(ctx, signed)):
        out["detail"] = direction
    return out


def _lean_direction(ctx: _Ctx, signed: float) -> str:
    rest = _rest_frames(ctx)
    if not rest:
        return ""
    if ctx.view == "front":
        other = "left" if ctx.side == "right" else "right"
        me, them = LANDMARKS[ctx.side]["shoulder"], LANDMARKS[other]["shoulder"]
        arm = np.median([f.image[me, 0] - f.image[them, 0] for f in rest])
        toward = np.sign(signed) == np.sign(arm)
        return f"sideways, {'toward' if toward else 'away from'} the exercising arm"
    if ctx.view == "side":
        shoulders = [LANDMARKS[s]["shoulder"] for s in LANDMARKS]
        facing = np.median([f.image[NOSE, 0] - f.image[shoulders, 0].mean() for f in rest])
        return "forward" if np.sign(signed) == np.sign(facing) else "backward"
    return ""


def shoulder_hiking(ctx: _Ctx) -> dict:
    """How far the exercising shoulder rose toward the ear while lifting: the %
    by which the vertical ear-shoulder gap shrank from rest. Only frames with the
    arm below HIKE_MAX_ELEVATION_DEG count, because higher up the shoulder blade
    normally elevates with the arm."""
    if ctx.view == "side":
        return _skip("shoulder_hiking", "needs a recording facing the camera")
    ear, shoulder = EARS[ctx.side], LANDMARKS[ctx.side]["shoulder"]
    gap = _landmark_series(ctx, [ear, shoulder], lambda f: f.image[shoulder, 1] - f.image[ear, 1])
    base = _rest_median(ctx, gap)
    if base is None or base <= 0:
        return _skip("shoulder_hiking", "ear or shoulder not visible with the arm at rest")
    per_rep = []
    for n, rep in enumerate(ctx.reps, 1):
        frames = ctx.rep_frames(rep)
        frames = frames[ctx.elevation[frames] <= HIKE_MAX_ELEVATION_DEG]
        shrink = 100 * (1 - gap[frames] / base)
        shrink = shrink[~np.isnan(shrink)]
        if shrink.size:
            per_rep.append((n, max(0, round(float(shrink.max())))))
    if not per_rep:
        return _skip("shoulder_hiking", "ear or shoulder not visible during the repetitions")
    rule = RULES["shoulder_hiking"]
    value = max(v for _, v in per_rep)
    return _result("shoulder_hiking", value,
                   [n for n, v in per_rep if rule.reached(v, rule.threshold)])


def bent_elbow(ctx: _Ctx) -> dict:
    """Elbow bend (0° = straight arm) near the top of each repetition: the median
    over the frames above the high threshold. A straight arm projects to a
    straight line from any camera angle, so image coordinates work side-on too."""
    i = LANDMARKS[ctx.side]

    def bend(f: Frame) -> float:
        pts = f.image[:, :2] if ctx.source == "image" else f.world
        if pts is None:
            return float("nan")
        return 180.0 - angle_between(pts[i["shoulder"]] - pts[i["elbow"]],
                                     pts[i["wrist"]] - pts[i["elbow"]])

    s = _landmark_series(ctx, [i["shoulder"], i["elbow"], i["wrist"]], bend)
    per_rep = []
    for n, rep in enumerate(ctx.reps, 1):
        m = _median(s[ctx.rep_frames(rep, top_only=True)])
        if m is not None:
            per_rep.append((n, round(m)))
    if not per_rep:
        return _skip("bent_elbow", "wrist not visible at the top of the movement")
    rule = RULES["bent_elbow"]
    value = max(v for _, v in per_rep)
    return _result("bent_elbow", value, [n for n, v in per_rep if rule.reached(v, rule.threshold)])


def uneven_reps(ctx: _Ctx) -> dict:
    """Spread between the highest and lowest repetition peak."""
    if len(ctx.reps) < UNEVEN_MIN_REPS:
        return _skip("uneven_reps", f"needs at least {UNEVEN_MIN_REPS} repetitions")
    a = ctx.elevation[ctx.tracked]
    peaks = [round(float(a[r.peak])) for r in ctx.reps]
    top, rule = max(peaks), RULES["uneven_reps"]
    half = len(peaks) // 2
    fading = np.mean(peaks[:half]) - np.mean(peaks[-half:]) >= rule.threshold / 2
    detail = f"repetition peaks ranged from {min(peaks)}° to {top}°"
    if fading:
        detail += "; later repetitions were lower"
    return _result("uneven_reps", top - min(peaks),
                   [n for n, p in enumerate(peaks, 1) if rule.reached(top - p, rule.threshold)],
                   detail)


def fast_lowering(ctx: _Ctx) -> dict:
    """Lowering vs raising speed: the time to pass down through the middle band
    of the movement (fall -> end) as % of the time to pass up through the same
    band (start -> rise). Holds at the top or bottom do not count. The median
    over complete repetitions is the value; below 50% = dropping the arm."""
    done = [(n, r) for n, r in enumerate(ctx.reps, 1) if r.end is not None]
    t = np.array([ctx.video.frames[i].t_ms for i in ctx.tracked], dtype=float)
    rows = []  # (rep number, lowering % of raising, raising ms, lowering ms)
    for n, r in done:
        up, down = t[r.rise] - t[r.start], t[r.end] - t[r.fall]
        if up > 0:
            rows.append((n, round(100 * down / up), up, down))
    if len(rows) < TEMPO_MIN_REPS:
        return _skip("fast_lowering", f"needs at least {TEMPO_MIN_REPS} complete repetitions")
    rule = RULES["fast_lowering"]
    up_s = np.median([r[2] for r in rows]) / 1000
    down_s = np.median([r[3] for r in rows]) / 1000
    return _result(
        "fast_lowering", float(np.median([r[1] for r in rows])),
        [n for n, pct, _, _ in rows if rule.reached(pct, rule.threshold)],
        f"lowering took {down_s:.1f} s against {up_s:.1f} s for raising, "
        "through the middle of the movement",
    )


CHECKS = (trunk_lean, shoulder_hiking, bent_elbow, uneven_reps, fast_lowering)


def assess(
    video: VideoPose, side: str, elevation: np.ndarray, source: str = "image",
    min_visibility: float = 0.5, swing: float = SWING_DEFAULT_DEG,
) -> Movement:
    """Run every check for the exercising `side`, given its smoothed elevation
    angle per frame (NaN where not tracked; the same series rep_count uses) and
    the swing that makes a repetition (angles.swing_for)."""
    tracked = np.flatnonzero(~np.isnan(elevation))
    if tracked.size == 0:
        return Movement("unknown", [])
    lo, hi = elevation[tracked].min(), elevation[tracked].max()
    with np.errstate(invalid="ignore"):
        rest = elevation <= lo + REST_FRAC * (hi - lo)  # NaN -> False
    view = camera_view(video, np.flatnonzero(rest))
    reps = segment_reps(elevation, swing)
    if not reps:
        return Movement(view, [_skip(c.__name__, "no complete repetition was detected")
                               for c in CHECKS])
    ctx = _Ctx(video, side, source, min_visibility, elevation, tracked, reps, rest, view)
    return Movement(view, [check(ctx) for check in CHECKS])
