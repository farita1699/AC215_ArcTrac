"""The quality gate against each model's confidence: why a comparison model fails
ArcTrac's gate, and what a lower visibility threshold would cost.

ArcTrac's gate (app/analysis.py) asks for a retake when the measured arm's shoulder,
elbow or hip scores below MIN_VISIBILITY (0.5, chosen for MediaPipe's visibility) on
more than a fifth of the frames. It has two jobs: pass the arm the patient was asked
to film, and stop one hidden behind the body (a recording from the wrong side). UCO's
profile cams 0-2 face the exercised arm, so the marked arm is the *near* one and the
other arm, behind the body, the *far* one. UCO volunteers raise both arms, so the far
arm stands in for a patient who filmed the wrong side: it moves too. From the side
every model scores the far shoulder and hip high, so the elbow decides whether the
gate notices the far arm. For each model and each profile flexion video
(uco_eval.gate_video):

- both elbows' scores on every frame with a person, and the AUC of near against far:
  over all those frames, the chance that the near elbow scores above the far one
  (0.5 = chance, 1 = always). The gate judges each video by its share of frames, so
  the AUC is a guide, not the gate's result;
- ArcTrac's unchanged app/analysis.analyze on each arm with the other arm's elbow
  hidden (marked_arm_only, as for the forced rows of uco_eval: the near arm is the
  forced arm), at each threshold of the sweep, above and below production's;
- a held-out check: each model's threshold is the highest of the sweep, at most
  production's, at which the gate passes `gate_target_pass` of the near-arm videos of
  the first half of the subjects; it is then tested on the second half, so a lowered
  threshold is not judged on the videos it was chosen on. It can only be one of the
  sweep's steps.

ArcTrac's threshold stays 0.5 in every other number of the report."""

from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager

import numpy as np

from app import analysis
from app.angles import LANDMARKS
from app.pose import VideoPose

ARMS = ("near", "far")


@contextmanager
def min_visibility(threshold: float) -> Iterator[None]:
    """app.analysis with its visibility threshold set to `threshold`, then put back.
    analyze reads analysis.MIN_VISIBILITY when it runs (side_series, and movement.assess
    through its argument), so nothing else changes."""
    before = analysis.MIN_VISIBILITY
    analysis.MIN_VISIBILITY = threshold
    try:
        yield
    finally:
        analysis.MIN_VISIBILITY = before


def thresholds(values: Iterable[float]) -> list[float]:
    """The sweep, highest first, always including production's threshold. Each must be
    in (0, 1]: at 0 the elbow that marked_arm_only hides (visibility 0) would count
    again, and a near or far row could measure the other arm. Two steps must differ at
    two decimals, or they would share a key()."""
    out = sorted({float(v) for v in values} | {float(analysis.MIN_VISIBILITY)}, reverse=True)
    if bad := [v for v in out if not 0 < v <= 1]:
        raise ValueError(f"gate thresholds must be in (0, 1]: {bad}")
    if len({key(v) for v in out}) < len(out):
        raise ValueError(f"gate thresholds {out} must differ at two decimals")
    return out


def key(threshold: float) -> str:
    """A JSON / W&B key for a threshold: 0.35 -> "at_0_35" (no dot, which W&B would nest)."""
    return f"at_{threshold:.2f}".replace(".", "_")


def sweep(videos: dict[str, VideoPose], steps: list[float],
          score: Callable[[analysis.Analysis], dict]) -> list[dict]:
    """ArcTrac's unchanged analyze on each arm's video at each threshold; `score` turns
    one Analysis into row fields (uco_eval: ArcTrac's outputs and their peak errors)."""
    rows = []
    for arm, video in videos.items():
        for t in steps:
            with min_visibility(t):
                a = analysis.analyze(video, "flexion", "image")
            rows.append({"arm": arm, "threshold": t} | score(a))
    return rows


def elbow_scores(image: np.ndarray, near: str, far: str) -> dict[str, np.ndarray]:
    """Both elbows' scores on every frame with a person. image: (n, 33, 3)."""
    person = ~np.isnan(image).all(axis=(1, 2))
    return {arm: image[person, LANDMARKS[side]["elbow"], 2]
            for arm, side in (("near", near), ("far", far))}


def auc(positive, negative) -> float | None:
    """The chance that a positive scores above a negative, ties counting half (the
    Mann-Whitney U statistic over both sizes); None without both."""
    pos, neg = np.asarray(positive, float), np.asarray(negative, float)
    pos, neg = pos[~np.isnan(pos)], neg[~np.isnan(neg)]
    if not len(pos) or not len(neg):
        return None
    _, inverse, counts = np.unique(np.concatenate([pos, neg]), return_inverse=True,
                                   return_counts=True)
    # A value's rank: the mean of the 1-based positions its copies take once sorted.
    ranks = (np.cumsum(counts) - (counts - 1) / 2)[inverse]
    u = ranks[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2
    return float(u / (len(pos) * len(neg)))


def _count(rows: list[dict], field: str) -> tuple[int, int]:
    """(rows where `field` is true, rows where it is known)."""
    known = [r[field] for r in rows if r.get(field) is not None]
    return sum(bool(v) for v in known), len(known)


def outcome(near: list[dict], far: list[dict]) -> dict:
    """ArcTrac's outputs on one set of videos at one threshold, as the comparison table
    counts them: every video, whether or not the gate passes it."""
    errors = [r["peak_err_marker"] for r in near if r.get("peak_err_marker") is not None]
    inside, bracketed = _count(near, "peak_in_bracket")
    exact, counted = _count(near, "rep_exact")
    return {"videos": len(near),
            "near_pass": sum(bool(r["gate_pass"]) for r in near),
            "far_pass": sum(bool(r["gate_pass"]) for r in far),
            "peak_error_vs_marker_median_deg": (round(float(np.median(errors)), 1)
                                                if errors else None),
            "peak_in_bracket": inside, "bracket_videos": bracketed,
            "reps_exact": exact, "reps_videos": counted}


def summarize(rows: list[dict], scores: dict[str, dict[str, list[np.ndarray]]],
              models: list[str], subjects: list[str], steps: list[float],
              target: float) -> dict:
    """{"setup": ..., "models": {model: ...}}: per model the elbow scores and their AUC,
    the gate passes on each arm at each threshold (all subjects), and the held-out check
    (threshold from the first half of `subjects`, outcome on the second half, at
    production's threshold and at that one)."""
    base = float(analysis.MIN_VISIBILITY)
    half = (len(subjects) + 1) // 2
    tune, test = list(subjects[:half]), list(subjects[half:])
    setup = {"thresholds": steps, "production": base, "target_pass": target,
             "tune_subjects": tune, "test_subjects": test}
    per: dict[str, dict] = {}
    for m in models:
        mine = [r for r in rows if r["model"] == m]
        if not mine:
            continue

        def pick(arm, t, who=None, mine=mine):
            return [r for r in mine if r["arm"] == arm and r["threshold"] == t
                    and (who is None or r["subject"] in who)]

        near = np.concatenate(scores[m]["near"])
        far = np.concatenate(scores[m]["far"])
        entry: dict = {
            "videos": len(pick("near", base)),
            "elbow_score_median": {arm: round(float(np.median(v)), 3) if len(v) else None
                                   for arm, v in (("near", near), ("far", far))},
            "elbow_auc_near_vs_far": None if (a := auc(near, far)) is None else round(a, 3),
            "gate_passes": {key(t): {arm: sum(bool(r["gate_pass"]) for r in pick(arm, t))
                                     for arm in ARMS} for t in steps},
        }
        if tune and test:
            chosen = None  # the highest threshold, at most production's, that passes enough
            for t in steps:
                sel = pick("near", t, tune)
                if t <= base and sel and np.mean([bool(r["gate_pass"]) for r in sel]) >= target:
                    chosen = t
                    break
            at = [t for t in dict.fromkeys([base, chosen]) if t is not None]
            entry["held_out"] = {
                "threshold": chosen,
                "test": {key(t): outcome(pick("near", t, test), pick("far", t, test))
                         for t in at}}
        per[m] = entry
    return {"setup": setup, "models": per}
