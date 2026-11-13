"""Score pose models on UCO Physical Rehabilitation: ArcTrac's own outputs
(app/analysis.analyze, unchanged) and the raw landmarks against motion capture and the
UCOPhyRehab++ repetition labels. Nothing is trained here. The models are MediaPipe Pose
Landmarker (ArcTrac's) and, for comparison, YOLO26-pose and MoveNet (eval/pose_models.py),
all pretrained; those two have no 3-D world landmarks, so only image rows. One
YOLO26-pose fine-tuned on UCO is scored as well, apart from them (below).

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/uco_eval.py [--subjects 0,1,2] [--wandb]

Reads the landmark cache of uco_poses.py (no video is decoded here) and writes

- data/processed/uco-phyrehab/eval/per_clip.csv: one row per model x angle source
  x arm selection (side_mode) x video, plus "perfect" rows: the same angle code on
  UCO's own 2-D points, i.e. what the camera view costs each marker segment;
- data/processed/uco-phyrehab/eval/aggregate.csv: those metrics by model x source
  x side_mode x exercise x camera or view, with 95% CIs from resampling subjects
  (none for groups of fewer than metrics.MIN_CI_SUBJECTS people);
- data/processed/uco-phyrehab/eval/gate_sweep.csv: the gate check (uco_gate.py), one row
  per model x profile flexion video x arm (near = marked, far = behind the body) x
  visibility threshold;
- data/processed/uco-phyrehab/eval/finetune_aggregate.csv: every model and the fine-tuned
  one on the subjects the fine-tuned model never saw (the split's test subjects), as
  aggregate.csv (header only when it is not scored);
- metrics/uco_pose_eval.json: headline numbers per model (DVC metrics), with each model's
  CPU speed from metrics/uco_speed.json (uco_speed.py) when it exists and its gate check,
  and the fine-tuned comparison under `finetune`;
- docs/cv/eval_uco.md: the report (uco_report.py).

Arm selection (side_mode): UCO volunteers raise BOTH arms, ArcTrac's patients one.
"as_is" scores ArcTrac as deployed, picking the arm itself; "forced" hides the
other arm's elbow so the unchanged code measures the prescribed (marked) arm.
Metrics that do not depend on that choice (marked-arm tracking, arm vs vertical,
per-frame and keypoint errors, perfect keypoints, external rotation) are on the
as_is rows only.

The fine-tuned model (<base>_uco from params `uco.finetune`, eval/uco_finetune.py) is
scored when its training record metrics/uco_finetune.json exists (else it is skipped
with a note; --no-finetune skips it too), its base is among the models and the selection
has subjects it was neither trained nor validated on. It is scored on those subjects
only, beside every pretrained model on the same videos, and is in none of the
all-subject outputs (aggregate.csv, the headline, the gate check, every existing table of
the report): its rows are in per_clip.csv and gate_sweep.csv after the pretrained
models', and the test-subject comparison of all models in finetune_aggregate.csv, the
`finetune` entry of the metrics and its own section of the report.

With --wandb or `wandb.enabled` in params.yaml the results are also logged to
Weights & Biases, one run per model plus one for the perfect keypoints, so W&B's
charts compare the models, and one for the fine-tuned model, its numbers under
`unseen/`; with the fine-tuned model, every run also gets its own numbers on those
subjects under `test_set/`, so a chart of a test_set/ metric compares all of them: numbers and tables only, never frames (the videos show identifiable people
and may not be redistributed)."""

import argparse
import csv
import json
import math
import subprocess
import sys
import uuid
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import analysis  # noqa: E402
from app.angles import LANDMARKS, count_reps, smooth  # noqa: E402
from eval import metrics, pose_models, uco, uco_gate, uco_report  # noqa: E402
from eval.uco_poses import finetune_record, finetune_split, load_params, runtime_stamp  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
SOURCES = ("image", "world")  # world: MediaPipe only (pose_models.PoseModel.sources)
SIDE_MODES = ("as_is", "forced")  # ArcTrac picks the arm / the marked arm is measured
BOUNDS = ("marker", "forearm")  # lower and upper bound of the true peak (gt_peaks)
PERFECT = "perfect"  # model name of the perfect-keypoints rows
GATE = 0.6  # backend/app/core/config.py quality_threshold
MIN_GAP_ROWS = 5  # p3d "0" rows (0.2 s); shorter dropouts are bridged by the smoothing
CHECKS = ("trunk_lean", "shoulder_hiking", "bent_elbow", "uneven_reps", "fast_lowering")
# Files this stage writes or DVC rewrites around it; they do not make the code "dirty".
GENERATED = ("docs/cv/eval_uco.md", "metrics/uco_pose_eval.json", "metrics/uco_speed.json",
             "metrics/uco_finetune.json", "dvc.lock", "params.yaml")

COLUMNS = [
    # side_mode: as_is (ArcTrac picks the arm) or forced (the marked arm); rows that do
    # not depend on it are as_is
    "model", "source", "side_mode", "exercise", "movement", "side", "subject", "camera", "view",
    # data available for the video
    "sampled_frames", "p2d_rows", "p2d_hand_rows", "p3d_rows", "p3d_missing_rows", "gt_reps",
    # tracking of the marked arm and runtime (as_is rows)
    "person_share", "tracked_share", "ms_per_frame",
    # ArcTrac's response (app.analysis.analyze, production code unchanged). as_is: the
    # arm ArcTrac picks; forced: the marked arm (side_correct is then blank)
    "arctrac_side", "side_correct", "peak_deg", "mean_deg", "rep_count", "rep_error",
    "rep_exact", "quality_score", "gate_pass", "issues", "camera_view",
    *[f"{c}_{k}" for c in CHECKS for k in ("status", "value")],
    # ground truth (the same for all cameras of a clip): lower and upper bound of the
    # peak, repetitions left out for a motion-capture gap at the top, the marker elbow
    # bend at rest and at the tops
    "gt_marker_peak", "gt_forearm_peak", "gt_censored_reps", "gt_count_reps",
    "gt_bend_rest", "gt_bend_top",
    # arm against straight down, marked arm, same landmarks and frames as ArcTrac (as_is rows)
    "vertical_peak_deg",
    # peak minus each bound, and the signed distance outside the bracket between them
    # (0 inside, < 0 below the marker, > 0 above the forearm)
    "peak_err_marker", "peak_err_forearm", "peak_err_bracket", "peak_in_bracket",
    "vertical_err_marker", "vertical_err_forearm", "vertical_err_bracket", "vertical_in_bracket",
    # perfect rows: UCO's 2-D forearm vs image-down at the ++ tops, and minus the 3-D forearm peak
    "forearm_peak_deg", "forearm_peak_err",
    # per frame, against the 3-D marker upper arm vs straight down (marked arm)
    "frame_mae", "frame_bias", "hip_frame_mae", "hip_frame_bias", "frames_3d",
    # keypoints only: the model's 2-D arm vs UCO's 2-D arm, same view and reference
    # (image): on frames with the marked shoulder, elbow and hip visible (as ArcTrac
    # measures), and on every frame with a person (independent of the visibility
    # threshold, like PCK; what the model comparison uses)
    "kp_angle_mae", "kp_angle_bias", "kp_angle_mae_all", "kp_angle_bias_all",
    # 2-D keypoints of the marked arm (image rows; decimal annotation rows only)
    "kp_frames", "pck_scale_px", *[f"kp_median_px_{j}" for j in uco.JOINTS],
    "pck_0_2", "pck_0_5", *[f"pck_0_2_{j}" for j in uco.JOINTS], "swap_share",
    # DIAGNOSTICS, not accuracy: the per-video offset is fitted on the scored ground truth
    *[f"kp_diag_{k}_px_{j}" for k in ("offset", "resid") for j in uco.JOINTS],
    # lag sensitivity: a diagnostic only; every reported number uses the fixed lag
    "lag_best", "ew_px_lag", "ew_px_lag_best",
]
# gate_sweep.csv (uco_gate.py): ArcTrac on the near (marked) or far arm of a profile
# flexion video at one visibility threshold. Ground truth and peak errors are the
# marked arm's on far rows too (both arms rise together in UCO; the report uses only
# the far arm's gate result).
GATE_COLUMNS = ["model", "exercise", "subject", "camera", "arm", "threshold",
                "quality_score", "gate_pass", "issues", "arctrac_side", "peak_deg", "rep_count",
                "rep_exact", "gt_reps", "gt_marker_peak", "gt_forearm_peak", "peak_err_marker",
                "peak_err_forearm", "peak_in_bracket"]

# Aggregates: (metric, column, statistic, transform, accepted videos only).
# Videos the gate rejects still produce numbers, so "all measured videos" is the
# default and *_accepted is what reaches a patient (the backend asks for a retake).
SPECS = [
    ("gate_pass", "gate_pass", "mean", None, False),
    ("reps_exact", "rep_exact", "mean", None, False),
    ("reps_abs_error", "rep_error", "mean", "abs", False),
    ("side_correct", "side_correct", "mean", None, False),
    ("person_share", "person_share", "mean", None, False),
    ("tracked_share", "tracked_share", "mean", None, False),
    # Peak errors against BOTH ground-truth bounds (marker = lower, forearm = upper);
    # neither is primary.
    *[spec for b in BOUNDS for spec in (
        (f"peak_error_{b}", f"peak_err_{b}", "median", None, False),
        (f"peak_abs_error_{b}", f"peak_err_{b}", "median", "abs", False),
        (f"peak_within_10_{b}", f"peak_err_{b}", "mean", "within10", False),
        (f"peak_bias_{b}", f"peak_err_{b}", "mean", None, False),
        (f"peak_error_{b}_accepted", f"peak_err_{b}", "median", None, True),
        (f"peak_abs_error_{b}_accepted", f"peak_err_{b}", "median", "abs", True),
        (f"vertical_peak_error_{b}", f"vertical_err_{b}", "median", None, False),
        (f"vertical_peak_abs_error_{b}", f"vertical_err_{b}", "median", "abs", False))],
    # The bracket between the bounds: share of videos inside, below the marker, above
    # the forearm, and the mean distance outside it (0 inside).
    ("peak_in_bracket", "peak_err_bracket", "mean", "inside", False),
    ("peak_below_bracket", "peak_err_bracket", "mean", "below", False),
    ("peak_above_bracket", "peak_err_bracket", "mean", "above", False),
    ("peak_outside_bracket", "peak_err_bracket", "mean", "abs", False),
    ("peak_in_bracket_accepted", "peak_err_bracket", "mean", "inside", True),
    ("vertical_in_bracket", "vertical_err_bracket", "mean", "inside", False),
    ("forearm_peak_error", "forearm_peak_err", "median", None, False),  # perfect rows
    ("frame_mae", "frame_mae", "median", None, False),
    ("frame_bias", "frame_bias", "median", None, False),
    ("hip_frame_mae", "hip_frame_mae", "median", None, False),
    ("kp_angle_mae", "kp_angle_mae", "median", None, False),
    ("kp_angle_mae_all", "kp_angle_mae_all", "median", None, False),
    *[(f"kp_median_px_{j}", f"kp_median_px_{j}", "median", None, False) for j in uco.JOINTS],
    ("pck_0_2", "pck_0_2", "mean", None, False),
    ("pck_0_5", "pck_0_5", "mean", None, False),
    *[(f"pck_0_2_{j}", f"pck_0_2_{j}", "mean", None, False) for j in uco.JOINTS],
    ("swap_rate", "swap_share", "mean", None, False),
    *[(f"kp_diag_{k}_px_{j}", f"kp_diag_{k}_px_{j}", "median", None, False)
      for k in ("offset", "resid") for j in uco.JOINTS],
    ("ms_per_frame", "ms_per_frame", "median", None, False),
]
TRANSFORMS = {None: lambda x: x, "abs": abs, "within10": lambda x: float(abs(x) <= 10),
              "inside": lambda x: float(x == 0), "below": lambda x: float(x < 0),
              "above": lambda x: float(x > 0)}
AGG_COLUMNS = ["model", "source", "side_mode", "exercise", "view", "metric", "videos",
               "subjects", "value", "ci_low", "ci_high"]


@dataclass
class Truth:
    """Ground truth of one camera's view of a clip."""

    p2d: np.ndarray | None  # (rows, 3, 2) px
    hand: np.ndarray | None  # (rows,) hand-labelled rows
    p3d: np.ndarray | None  # (rows, 3, 3) m, +y down, mirrored frame (uco.read_p3d)
    reps: list[uco.Rep] | None  # UCOPhyRehab++; None when the clip has no entry


def gt_holes(p3d: np.ndarray, frames: np.ndarray, lag: int) -> np.ndarray:
    """Per sampled frame: inside a motion-capture gap (a run of >= MIN_GAP_ROWS "0" rows)."""
    rows = uco.annotation_rows(frames, len(p3d), lag)
    gap = metrics.long_runs(np.isnan(p3d).all(axis=(1, 2)), MIN_GAP_ROWS)
    hole = np.zeros(len(frames), dtype=bool)
    hole[rows >= 0] = gap[rows[rows >= 0]]
    return hole


def gt_series(p3d: np.ndarray, frames: np.ndarray, lag: int) -> dict[str, np.ndarray]:
    """Marker upper arm and forearm against straight down, and the marker elbow bend,
    per sampled frame (unsmoothed; NaN where p3d has no row)."""
    g3 = uco.at_frames(p3d, frames, lag)
    return {"marker": metrics.vertical_angle(g3[:, 0], g3[:, 1]),
            "forearm": metrics.vertical_angle(g3[:, 1], g3[:, 2]),
            "bend": metrics.elbow_bend(g3[:, 0], g3[:, 1], g3[:, 2])}


def observed_tops(p3d: np.ndarray, reps: list[uco.Rep], frames: np.ndarray,
                  lag: int) -> list[tuple[int, int, int]]:
    """(repetition, forearm top index, marker top index) for each ++ repetition whose
    tops are observed: a top that borders a motion-capture gap may lie inside it, so
    that repetition is left out of both bounds rather than taking the gap's edge."""
    g, hole = gt_series(p3d, frames, lag), gt_holes(p3d, frames, lag)
    fore = metrics.rep_top_indices(smooth(g["forearm"]), frames, reps, hole)
    mark = metrics.rep_top_indices(smooth(g["marker"]), frames, reps, hole)
    return [(k, f, m) for k, (f, m) in enumerate(zip(fore, mark, strict=True))
            if f is not None and m is not None]


def gt_peaks(p3d: np.ndarray | None, reps: list[uco.Rep] | None, step: int, lag: int) -> dict:
    """Clip-level ground truth on ArcTrac's sampling grid, smoothed like production.
    Two BOUNDS on the humeral peak, neither of them primary:
    - marker (lower bound): upper arm (shoulder -> elbow marker) against straight down.
      The UCO shoulder is a marker behind/above the joint, so it reads low.
    - forearm (upper bound): elbow -> wrist marker against straight down. Subjects bend
      the elbow at the top (the marker elbow angle closes ~20° from rest), so it reads
      high by that bend.
    Each is the highest value within each ++ repetition, then the highest repetition;
    repetitions whose top borders a motion-capture gap are left out (gt_censored_reps),
    and a clip with no observed top has no peak. Without ++ labels the marker peak is
    the clip's highest value. gt_bend_rest / gt_bend_top: the marker elbow bend with the
    arm hanging and at the forearm tops (it includes the off-joint marker, so it
    estimates the real bend at the top rather than measuring it)."""
    out: dict = {"gt_reps": len(reps) if reps is not None else None}
    if p3d is None:
        return out
    frames = np.arange(0, len(p3d) + lag, step)
    g = gt_series(p3d, frames, lag)
    out["gt_count_reps"] = count_reps(smooth(g["marker"]))  # ArcTrac's counter on the truth
    rest = (g["marker"] <= metrics.REST_MAX_DEG) & ~np.isnan(g["bend"])  # NaN compares False
    if rest.any():
        out["gt_bend_rest"] = float(np.median(g["bend"][rest]))
    if not reps:
        out["gt_marker_peak"] = metrics.peak(g["marker"])
        return out
    tops = observed_tops(p3d, reps, frames, lag)
    fore, mark, bend = smooth(g["forearm"]), smooth(g["marker"]), smooth(g["bend"])
    out["gt_forearm_peak"] = max((float(fore[f]) for _, f, _ in tops), default=None)
    out["gt_marker_peak"] = max((float(mark[m]) for _, _, m in tops), default=None)
    out["gt_censored_reps"] = len(reps) - len(tops)
    at_top = [bend[f] for _, f, _ in tops if not np.isnan(bend[f])]
    if at_top:
        out["gt_bend_top"] = float(np.median(at_top))
    return out


def arctrac_fields(a: analysis.Analysis, clip: uco.Clip, gt_reps: int | None) -> dict:
    measured = bool(a.angle_series)
    checks = {c["check"]: c for c in (getattr(a, "movement_checks", None) or [])}
    row = {
        "arctrac_side": a.side or "",
        "side_correct": a.side == clip.side,
        "peak_deg": a.peak_angle_deg if measured else None,
        "mean_deg": a.mean_angle_deg if measured else None,
        "rep_count": a.rep_count,
        "rep_error": None if gt_reps is None else a.rep_count - gt_reps,
        "rep_exact": None if gt_reps is None else a.rep_count == gt_reps,
        "quality_score": a.quality_score,
        "gate_pass": a.quality_score >= GATE,
        "issues": " | ".join(a.quality_issues),
        "camera_view": getattr(a, "camera_view", None) or "",
    }
    for name in CHECKS:
        row[f"{name}_status"] = checks.get(name, {}).get("status", "")
        row[f"{name}_value"] = checks.get(name, {}).get("value")
    return row


def peak_errors(row: dict) -> dict:
    """Peak minus each ground-truth bound (marker = lower, forearm = upper), whether
    the peak lies between them, and its signed distance outside them (0 inside)."""
    out: dict = {}
    lo, hi = row.get("gt_marker_peak"), row.get("gt_forearm_peak")
    for pred, prefix in (("peak_deg", "peak"), ("vertical_peak_deg", "vertical")):
        v = row.get(pred)
        if missing(v):
            continue
        for b in BOUNDS:
            if not missing(row.get(f"gt_{b}_peak")):
                out[f"{prefix}_err_{b}"] = v - row[f"gt_{b}_peak"]
        if not (missing(lo) or missing(hi)):
            low, high = min(lo, hi), max(lo, hi)
            out[f"{prefix}_err_bracket"] = v - min(max(v, low), high)
            out[f"{prefix}_in_bracket"] = low <= v <= high
    return out


def usable_rows(frames: np.ndarray, truth: Truth, lag: int, person: np.ndarray | None = None):
    """(sample indices, annotation rows) where a frame has a projected (decimal) 2-D
    row and, if given, a detected person."""
    rows = uco.annotation_rows(frames, len(truth.p2d), lag)
    ok = rows >= 0 if person is None else person & (rows >= 0)
    ok[ok] = ~truth.hand[rows[ok]] & ~np.isnan(truth.p2d[rows[ok]]).any(axis=(1, 2))
    return np.flatnonzero(ok), rows[ok]


def pck_scale(truth: Truth) -> float:
    """The PCK length of a video: its upper arm's 2-D length at rest (metrics.rest_length)
    over all projected (decimal) rows."""
    dec = ~truth.hand & ~np.isnan(truth.p2d).any(axis=(1, 2))
    return metrics.rest_length(truth.p2d[dec, 0], truth.p2d[dec, 1])


def keypoint_fields(frames, image, truth: Truth, side: str, prm: dict) -> dict:
    """2-D error of the marked arm's shoulder, elbow and wrist, at the fixed lag."""
    arm, other = uco.arm_landmarks(side), uco.arm_landmarks(uco.other_side(side))
    person = ~np.isnan(image).all(axis=(1, 2))
    k, r = usable_rows(frames, truth, prm["lag"], person)
    out: dict = {"kp_frames": len(k)}
    if len(k) < prm["min_keypoint_frames"]:
        return out
    gt = truth.p2d[r]
    m = metrics.keypoint_errors(image[k][:, arm, :2], gt)
    scale = pck_scale(truth)
    out["pck_scale_px"] = scale
    for j, joint in enumerate(uco.JOINTS):
        out[f"kp_median_px_{joint}"] = float(m["median"][j])
        out[f"pck_0_2_{joint}"] = metrics.pck(m["error"][:, j], scale, 0.2)
        out[f"kp_diag_offset_px_{joint}"] = float(m["offset"][j])
        out[f"kp_diag_resid_px_{joint}"] = float(m["residual"][j])
    out["pck_0_2"] = metrics.pck(m["error"], scale, 0.2)
    out["pck_0_5"] = metrics.pck(m["error"], scale, 0.5)
    # Left/right swap: the other arm's elbow AND wrist landmarks are nearer the truth.
    other_err = np.linalg.norm(image[k][:, other, :2] - gt, axis=2)
    out["swap_share"] = float(np.mean((other_err[:, 1:] < m["error"][:, 1:]).all(axis=1)))
    # Lag sensitivity on elbow and wrist (the shoulder marker sits off the joint): a
    # DIAGNOSTIC only. Choosing the lag by the model's own error would tune on the test
    # data, so nothing reported uses lag_best; every metric uses the fixed prm["lag"].
    scan = {}
    lo, hi = prm["lag_scan"]
    for lag in range(int(lo), int(hi) + 1):
        k2, r2 = usable_rows(frames, truth, lag, person)
        if len(k2) >= prm["min_keypoint_frames"]:
            d = image[k2][:, arm[1:], :2] - truth.p2d[r2][:, 1:]
            scan[lag] = float(np.median(np.linalg.norm(d, axis=2)))
    if scan:
        best = min(scan, key=lambda lag: (scan[lag], abs(lag - prm["lag"])))
        out |= {"lag_best": best, "ew_px_lag": scan.get(prm["lag"]), "ew_px_lag_best": scan[best]}
    return out


def gt_vertical_2d(frames, truth: Truth, lag: int, joints=(0, 1)) -> np.ndarray:
    """A UCO 2-D segment (default the marker upper arm; (1, 2) = forearm) against
    image-down per sampled frame, decimal rows only."""
    k, r = usable_rows(frames, truth, lag)
    out = np.full(len(frames), np.nan)
    out[k] = metrics.vertical_angle(truth.p2d[r][:, joints[0]], truth.p2d[r][:, joints[1]])
    return out


def marker_vertical(frames, truth: Truth, lag: int) -> np.ndarray | None:
    if truth.p3d is None:
        return None
    return gt_series(truth.p3d, frames, lag)["marker"]


def data_fields(truth: Truth) -> dict:
    out = {}
    if truth.p2d is not None:
        out |= {"p2d_rows": len(truth.p2d), "p2d_hand_rows": int(truth.hand.sum())}
    if truth.p3d is not None:
        out |= {"p3d_rows": len(truth.p3d),
                "p3d_missing_rows": int(np.isnan(truth.p3d).all(axis=(1, 2)).sum())}
    return out


def identity(clip: uco.Clip, model: str, source: str, side_mode: str = "as_is") -> dict:
    return {"model": model, "source": source, "side_mode": side_mode, "exercise": clip.exercise,
            "movement": clip.movement, "side": clip.side, "subject": clip.subject,
            "camera": clip.camera, "view": clip.view}


def marked_arm_only(cache: dict, side: str) -> dict:
    """The cached landmarks with the OTHER arm's elbow hidden (visibility 0) on every
    frame with a person, so the unchanged analysis.analyze measures the marked arm:
    side_series has no value for the other arm, so active_side cannot pick it. UCO
    volunteers raise both arms; ArcTrac's patients move one. Only that elbow changes:
    no movement check reads it (trunk_lean reads the other shoulder and hip,
    camera_view both shoulders and hips). Visibility 0, not NaN: a NaN never compares
    below the threshold in side_series. Person frames only: video_pose treats any row
    that is not all-NaN as a person, so no-person rows must stay all-NaN."""
    image = cache["image"].copy()
    person = ~np.isnan(image).all(axis=(1, 2))
    image[person, LANDMARKS[uco.other_side(side)]["elbow"], 2] = 0.0
    return cache | {"image": image}


def score_video(clip: uco.Clip, model: str, cache: dict, truth: Truth, gt: dict,
                prm: dict) -> list[dict]:
    """Rows for one model on one video. Flexion: per angle source, ArcTrac as deployed
    (side_mode as_is: it picks the arm) and with the marked arm forced. Metrics of the
    marked arm that do not depend on that choice (tracking, arm vs vertical, per-frame,
    keypoints) are on the as_is rows only. External rotation (no ArcTrac angle yet):
    one row with tracking and keypoints. Models without world landmarks get image rows
    only."""
    frames, image, world = cache["frame"], cache["image"], cache["world"]
    s, e, h = (LANDMARKS[clip.side][j] for j in ("shoulder", "elbow", "hip"))
    person = ~np.isnan(image).all(axis=(1, 2))
    # The frames ArcTrac measures on the marked arm: shoulder, elbow and hip visible
    # (analysis.side_series).
    tracked = np.min(image[:, [s, e, h], 2], axis=1) >= analysis.MIN_VISIBILITY
    base = identity(clip, model, "") | data_fields(truth) | gt
    marked = {
        "sampled_frames": len(frames),
        "person_share": float(person.mean()) if len(frames) else None,
        "tracked_share": float(tracked.mean()) if len(frames) else None,
        "ms_per_frame": 1000 * cache["seconds"] / len(frames) if len(frames) else None,
    }
    kp = keypoint_fields(frames, image, truth, clip.side, prm) if truth.p2d is not None else {}
    if clip.movement != "flexion":
        return [base | marked | {"source": "image"} | kp]

    videos = {"as_is": uco.video_pose(cache),
              "forced": uco.video_pose(marked_arm_only(cache, clip.side))}
    marker = marker_vertical(frames, truth, prm["lag"])
    gt2 = gt_vertical_2d(frames, truth, prm["lag"]) if truth.p2d is not None else None
    rows = []
    for source in pose_models.get(model).sources:
        pts = image[:, :, :2] if source == "image" else world
        vertical = np.where(tracked, metrics.vertical_angle(pts[:, s], pts[:, e]), np.nan)
        for mode in SIDE_MODES:
            row = base | {"source": source, "side_mode": mode}
            row |= arctrac_fields(analysis.analyze(videos[mode], "flexion", source), clip,
                                  gt.get("gt_reps"))
            if mode == "forced":
                row["side_correct"] = None  # true by construction
            else:
                row |= marked
                row["vertical_peak_deg"] = metrics.peak(vertical) if np.any(tracked) else None
                if marker is not None:
                    # Production's hip-referenced angle, on the marked arm.
                    hip = analysis.side_series(videos[mode], clip.side, source)
                    mae, bias, n = metrics.frame_errors(vertical, marker)
                    row |= {"frame_mae": mae, "frame_bias": bias, "frames_3d": n}
                    row["hip_frame_mae"], row["hip_frame_bias"], _ = metrics.frame_errors(
                        hip, marker)
                if source == "image":
                    if gt2 is not None:
                        row["kp_angle_mae"], row["kp_angle_bias"], _ = metrics.frame_errors(
                            vertical, gt2)
                        # Every frame with a person (no-person rows are NaN already).
                        every = metrics.vertical_angle(pts[:, s], pts[:, e])
                        row["kp_angle_mae_all"], row["kp_angle_bias_all"], _ = \
                            metrics.frame_errors(every, gt2)
                    row |= kp
            row |= peak_errors(row)
            rows.append(row)
    return rows


def gate_video(clip: uco.Clip, model: str, cache: dict, gt: dict,
               steps: list[float]) -> tuple[list[dict], dict[str, np.ndarray]]:
    """The gate check of one profile flexion video (uco_gate.py): ArcTrac on the near
    (marked) arm and on the far arm at each visibility threshold, and both elbows'
    scores. Profile cams face the exercised arm, so the marked arm is the near one; the
    far arm is measured the way the forced rows measure the marked one, with the other
    elbow hidden (marked_arm_only)."""
    near, far = clip.side, uco.other_side(clip.side)
    videos = {"near": uco.video_pose(marked_arm_only(cache, near)),
              "far": uco.video_pose(marked_arm_only(cache, far))}
    ident = {"model": model, "exercise": clip.exercise, "subject": clip.subject,
             "camera": clip.camera}

    def score(a: analysis.Analysis) -> dict:
        row = gt | arctrac_fields(a, clip, gt.get("gt_reps"))
        return row | peak_errors(row)

    rows = [ident | r for r in uco_gate.sweep(videos, steps, score)]
    return rows, uco_gate.elbow_scores(cache["image"], near, far)


def check_gate_sweep(rows: list[dict], gate_rows: list[dict]) -> None:
    """At production's threshold the gate check's near arm IS the forced image row of
    the same video: stop if the two ever disagree, rather than report both."""
    forced = {(r["model"], r["exercise"], r["subject"], r["camera"]): r for r in rows
              if r["side_mode"] == "forced" and r["source"] == "image"}
    for g in gate_rows:
        if g["arm"] != "near" or g["threshold"] != analysis.MIN_VISIBILITY:
            continue
        f = forced.get((g["model"], g["exercise"], g["subject"], g["camera"]))
        if f is None or any(f[k] != g[k] for k in ("gate_pass", "quality_score", "peak_deg",
                                                    "rep_count")):
            sys.exit(f"gate check and forced rows disagree for {g['model']} "
                     f"{g['exercise']}_{g['subject']}_cam{g['camera']}")


def score_perfect(clip: uco.Clip, truth: Truth, gt: dict, prm: dict, step: int) -> dict | None:
    """ArcTrac's sampling and smoothing on UCO's own 2-D points as keypoints. What is
    left is the camera view's cost for each UCO segment: the marker upper arm (against
    the 3-D marker peak and per frame) and the forearm at the ++ tops (against the 3-D
    forearm peak). The cost depends on the segment, and ArcTrac's joint-centre arm is
    neither, so this is not the camera's share of ArcTrac's error."""
    if truth.p2d is None or clip.movement != "flexion":
        return None
    frames = np.arange(0, len(truth.p2d) + prm["lag"], step)
    vertical = gt_vertical_2d(frames, truth, prm["lag"])
    row = identity(clip, PERFECT, "image") | data_fields(truth) | gt | {
        "sampled_frames": len(frames), "kp_frames": int(np.sum(~np.isnan(vertical)))}
    if row["kp_frames"] < prm["min_keypoint_frames"]:
        return row
    row["vertical_peak_deg"] = metrics.peak(vertical)
    row |= peak_errors(row)
    if truth.p3d is not None and truth.reps and not missing(gt.get("gt_forearm_peak")):
        # The 3-D forearm peak's repetitions, so both sides use the same tops.
        reps = [truth.reps[k] for k, _, _ in observed_tops(truth.p3d, truth.reps, frames,
                                                           prm["lag"])]
        fore = smooth(gt_vertical_2d(frames, truth, prm["lag"], joints=(1, 2)))
        tops = [t for t in metrics.rep_tops(fore, frames, reps) if not math.isnan(t)]
        if tops:
            row["forearm_peak_deg"] = max(tops)
            row["forearm_peak_err"] = max(tops) - gt["gt_forearm_peak"]
    marker = marker_vertical(frames, truth, prm["lag"])
    if marker is not None:
        mae, bias, n = metrics.frame_errors(vertical, marker)
        row |= {"frame_mae": mae, "frame_bias": bias, "frames_3d": n}
    return row


# ---- aggregation ----------------------------------------------------------------

def exercise_groups(rows: list[dict]) -> list[tuple[str, set[str]]]:
    present = sorted({r["exercise"] for r in rows})
    groups = [(e, {e}) for e in present]
    for movement in ("flexion", "external_rotation"):
        members = {e for e in present if uco.EXERCISES[e][0] == movement}
        if len(members) > 1:
            groups.append((movement, members))
    return groups


def view_groups(rows: list[dict]) -> list[tuple[str, Callable[[dict], bool]]]:
    cams = sorted({r["camera"] for r in rows})
    groups = [(f"cam{c}", lambda r, c=c: r["camera"] == c) for c in cams]
    for v in uco.VIEWS:
        if any(r["view"] == v for r in rows):
            groups.append((v, lambda r, v=v: r["view"] == v))
    return groups + [("all", lambda r: True)]


def missing(v) -> bool:
    return (v is None or (isinstance(v, str) and not v)
            or (isinstance(v, float | np.floating) and math.isnan(v)))


def aggregate(rows: list[dict], n_boot: int, seed: int) -> list[dict]:
    by_group = defaultdict(list)
    for r in rows:
        by_group[(r["model"], r["source"], r["side_mode"])].append(r)
    out = []
    for (model, source, mode), rs in by_group.items():
        for ex_name, ex_set in exercise_groups(rs):
            ex_rows = [r for r in rs if r["exercise"] in ex_set]
            for view_name, pick in view_groups(ex_rows):
                sel = [r for r in ex_rows if pick(r)]
                key = {"model": model, "source": source, "side_mode": mode,
                       "exercise": ex_name, "view": view_name}
                for metric, column, stat, transform, accepted in SPECS:
                    vals, subj = [], []
                    for r in sel:
                        if accepted and not r.get("gate_pass"):
                            continue
                        if not missing(r.get(column)):
                            vals.append(float(TRANSFORMS[transform](r[column])))
                            subj.append(r["subject"])
                    if not vals:
                        continue
                    value, lo, hi = metrics.bootstrap_ci(vals, subj, stat, n_boot, seed,
                                                         min_subjects=metrics.MIN_CI_SUBJECTS)
                    out.append(key | {"metric": metric, "videos": len(vals),
                                      "subjects": len(set(subj)), "value": value,
                                      "ci_low": lo, "ci_high": hi})
                for b in BOUNDS:  # Bland-Altman limits of agreement against each bound
                    measured = [r for r in sel if not missing(r.get(f"peak_err_{b}"))]
                    ba = metrics.agreement(np.array([r[f"peak_err_{b}"] for r in measured]))
                    for name in ("loa_low", "loa_high"):
                        if name in ba:
                            out.append(key | {"metric": f"peak_{name}_{b}", "videos": len(measured),
                                              "subjects": len({r["subject"] for r in measured}),
                                              "value": ba[name], "ci_low": None, "ci_high": None})
    return out


def agg_cell(agg: dict, model: str, metric: str, view: str = "all", mode: str = "as_is",
             source: str = "image") -> dict | None:
    """One flexion aggregate: both flexion exercises pooled, else the one selected."""
    for ex in ("flexion", "09", "13"):  # one flexion exercise has no "flexion" group
        c = agg.get((model, source, mode, ex, view, metric))
        if c is not None:
            return c
    return None


def headline(agg: dict, models: list[str], speed: dict | None = None) -> dict:
    """Per model, ArcTrac in production mode (image angles) on all flexion videos and on
    the profile cameras 0-2 (side-on, as patients film flexion): with the arm ArcTrac
    picks (as_is) and with the marked arm forced. Peak errors against both ground-truth
    bounds, neither primary. PCK, the arm angle error on every frame with a person and
    CPU speed do not depend on the arm selection. Speed comes from the back-to-back
    benchmark (metrics/uco_speed.json), not from extraction timings, which were taken in
    different sessions and do not compare models."""
    def get(model, metric, view="all", mode="as_is", digits=3):
        c = agg_cell(agg, model, metric, view, mode)
        return None if c is None else round(c["value"], digits)

    out: dict = {}
    for m in models:
        videos = agg_cell(agg, m, "gate_pass")
        timing = ((speed or {}).get("models") or {}).get(m) or {}
        entry: dict = {"videos": videos["videos"] if videos else 0,
                       "pck_0_2": get(m, "pck_0_2"),
                       "arm_angle_error_deg": get(m, "kp_angle_mae_all", digits=1),
                       "cpu_model_ms_per_frame": timing.get("model_ms_per_frame"),
                       "cpu_total_ms_per_frame": timing.get("total_ms_per_frame")}
        for mode in SIDE_MODES:
            d = {"gate_pass_rate": get(m, "gate_pass", mode=mode),
                 "rep_exact_rate": get(m, "reps_exact", mode=mode)}
            if mode == "as_is":
                d["side_correct_rate"] = get(m, "side_correct")
            for prefix, view in (("", "all"), ("profile_", "profile")):
                for b in BOUNDS:
                    d[f"{prefix}peak_error_vs_{b}_median_deg"] = get(
                        m, f"peak_error_{b}", view, mode, digits=1)
                    d[f"{prefix}peak_abs_error_vs_{b}_median_deg"] = get(
                        m, f"peak_abs_error_{b}", view, mode, digits=1)
                d[f"{prefix}peak_in_bracket_rate"] = get(m, "peak_in_bracket", view, mode)
            entry[mode] = d
        out[m] = entry
    # UCO's own 2-D points against the 3-D markers: what the view costs each segment.
    out[PERFECT] = {
        name: {f"{v.replace('-', '_')}_peak_error_deg": get(PERFECT, metric, v, digits=1)
               for v in uco.VIEWS}
        for name, metric in (("marker_segment", "vertical_peak_error_marker"),
                             ("forearm_segment", "forearm_peak_error"))}
    out[PERFECT]["marker_segment"]["profile_frame_mae_deg"] = get(
        PERFECT, "frame_mae", "profile", digits=1)
    return out


# ---- output -----------------------------------------------------------------

def fmt(v) -> str:
    """Stable CSV text: rounded floats, 1/0 booleans, blanks for missing values."""
    if missing(v):
        return ""
    if isinstance(v, bool | np.bool_):
        return "1" if v else "0"
    if isinstance(v, float | np.floating):
        return str(round(float(v), 3))
    return str(v)


def write_csv(path: Path, rows: list[dict], columns: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(columns)
        for r in rows:
            w.writerow([fmt(r.get(c)) for c in columns])


def sort_key(models: list[str]):
    order = {m: i for i, m in enumerate([*models, PERFECT])}
    return lambda r: (r["exercise"], int(r["subject"]), r["camera"], order[r["model"]],
                      SOURCES.index(r["source"]), SIDE_MODES.index(r["side_mode"]))


def git_version() -> str:
    """The commit of the code, with "-dirty" if a tracked file other than GENERATED
    differs from it. `git describe --dirty` cannot be used: DVC deletes a stage's
    outputs before running it, so inside `dvc repro` the tree always looked dirty."""
    def git(*args: str) -> str:
        return subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True,
                              check=True).stdout.strip()

    try:
        head = git("describe", "--always", "--abbrev=7")
        changed = git("status", "--porcelain", "--untracked-files=no", "--", ".",
                      *(f":(exclude){p}" for p in GENERATED))
    except (OSError, subprocess.CalledProcessError):
        return "unknown"
    return head + ("-dirty" if changed else "")


def dvc_md5(pointer: Path) -> str | None:
    """md5 of a .dvc pointer's output (a folder hash ends in .dir)."""
    if not pointer.is_file():
        return None
    import yaml

    outs = yaml.safe_load(pointer.read_text()).get("outs") or [{}]
    return outs[0].get("md5")


def expected_stamps(models: list[str], trained: dict[str, str] | None = None
                    ) -> dict[str, dict[str, str]]:
    """Per model, what its cache files must have been made with (uco_poses.stamp): the
    pinned model file (a fine-tuned model's: the sha256 in `trained`, from its training
    record), the installed mediapipe, the current app/pose.py and, for a comparison
    model, the installed runtime libraries and the current eval/coco_pose.py."""
    out = {}
    for m in models:
        spec = pose_models.get(m)
        sha = (trained or {}).get(m) if spec.finetuned else spec.sha256
        if sha is None:
            raise ValueError(f"{m} is fine-tuned: its training record gives its sha256")
        out[m] = {"model_sha256": sha} | runtime_stamp(spec)
    return out


def provenance(models: list[str], poses: Path, labels: Path, data: Path,
               stamps: dict[str, dict[str, str]]) -> dict:
    """Where every number came from. Model hashes and library versions come from the
    stamps every scored cache file matched; the rest from the folders' manifest.json."""
    from app import main  # MODEL_VERSION as the service reports it (imports FastAPI)

    manifests = {}
    for m in models:
        path = poses / m / "manifest.json"
        manifests[m] = json.loads(path.read_text()) if path.is_file() else {}
    default = main.MODEL_VERSION
    first = next((x for x in manifests.values() if x), {})
    mediapipe_models = [m for m in models if pose_models.get(m).family == "mediapipe"]
    runtimes = defaultdict(set)  # comparison models' libraries
    for m in models:
        for key, value in stamps[m].items():
            if key not in ("model_sha256", "mediapipe", "pose_py_sha256", "adapter_sha256"):
                runtimes[key].add(value)
    return {
        "git": git_version(),
        "data_md5": dvc_md5(data.parent.with_suffix(".dvc")),
        "labels_md5": dvc_md5(labels.with_name(labels.name + ".dvc")),
        "model_sha256": {m: stamps[m]["model_sha256"] for m in models},
        "mediapipe": ", ".join(sorted({stamps[m]["mediapipe"] for m in models})),
        "pose_py_sha256": ", ".join(sorted({stamps[m]["pose_py_sha256"] for m in models})),
        "runtimes": {k: ", ".join(sorted(v)) for k, v in sorted(runtimes.items())},
        "adapter_sha256": ", ".join(sorted({stamps[m]["adapter_sha256"] for m in models
                                            if "adapter_sha256" in stamps[m]})) or None,
        "opencv": first.get("opencv"),
        "numpy": first.get("numpy"),
        "python": first.get("python"),
        "machine": first.get("machine"),
        "workers": sorted({w for x in manifests.values() for w in x.get("workers", [])}),
        "model_version_default": default,
        # The string main.py builds from env vars, rebuilt for each MediaPipe model and
        # angle source (the service runs MediaPipe only).
        "model_versions": {
            f"{m}/{s}": default.replace(main.pose.model_name(), f"pose_landmarker_{m}", 1)
            .replace(f"+{analysis.ANGLE_SOURCE}-angles", f"+{s}-angles", 1)
            for m in mediapipe_models for s in SOURCES},
    }


def training_facts(record: dict) -> dict:
    """How the fine-tuned model was trained, from its metrics/uco_finetune.json: the
    subjects, the epochs run, how the unmarked arm and the other keypoints were labelled,
    the device, where (a `vertex` block's region, machine type, accelerator and job, else
    the training machine), the code version and the W&B run. Missing facts are left out."""
    settings, vertex = record.get("settings") or {}, record.get("vertex") or {}
    epochs = record.get("epochs")
    accelerator = (f"{vertex.get('accelerator_count', 1)} x {vertex['accelerator_type']}"
                   if vertex.get("accelerator_type") else None)
    out = {"train_subjects": uco.subject_list(settings.get("train_subjects", [])),
           "val_subjects": uco.subject_list(settings.get("val_subjects", [])),
           "epochs": len(epochs) if isinstance(epochs, list) and epochs else settings.get("epochs"),
           "far_arm_side_on": settings.get("far_arm_side_on", "pseudo"),
           "pseudo_conf": settings.get("pseudo_conf"),
           "device": record.get("device"),
           "vertex_ai": bool(vertex),
           "region": vertex.get("region"),
           "machine": vertex.get("machine_type") or (record.get("versions") or {}).get("machine"),
           "accelerator": accelerator,
           "job": vertex.get("job_id"),
           "git": record.get("git"),
           "wandb_run": record.get("wandb_run")}
    return {k: v for k, v in out.items() if v is not None}


def finetune_plan(prm: dict, models: list[str], subjects: list[str],
                  metrics_path: Path) -> dict | None:
    """The fine-tuned model params `uco.finetune` makes, if it is scored in this run: when
    its base is among `models`, the selection has subjects it was neither trained nor
    validated on, and its training record (metrics_path) exists. Otherwise None, with a
    note why. A record that does not match params stops the run (finetune_record).
    Returns {"model", "base", "unseen" (those subjects), "sha256", "weights",
    "base_sha256", "trained" (training_facts)}."""
    name = pose_models.finetuned_name(prm)
    if name is None:
        return None
    spec = pose_models.get(name)
    chosen = finetune_split(prm["finetune"])
    seen = set(chosen["train"]) | set(chosen["val"])
    # With a split, only its test subjects (never trained on or validated with).
    unseen = [s for s in subjects if s not in seen
              and (chosen["test"] is None or s in chosen["test"])]
    skip = (f"its base {spec.base} is not among the models" if spec.base not in models else
            "every selected subject trained or validated it (params uco.finetune)"
            if not unseen else
            f"{metrics_path} is missing (`make finetune-yolo`, or `dvc pull` the uco-finetune "
            "outputs)" if not metrics_path.is_file() else None)
    if skip is not None:
        print(f"note: {name} not scored: {skip}", flush=True)
        return None
    found = finetune_record(spec, prm, metrics_path)  # its subjects are params' (or it stops)
    record = found["record"]
    return {"model": name, "base": spec.base, "unseen": unseen, "sha256": found["sha256"],
            "weights": record["weights"], "base_sha256": record.get("base_sha256"),
            "trained": training_facts(record)}


def check_finetune_gate(outcome: dict, gate: dict | None, base: str, unseen: list[str]) -> None:
    """When the gate check's test subjects are the unseen ones, its held-out outcome of
    the base model at production's threshold counts the same videos as the base row of
    the fine-tuned comparison: stop if the two ever disagree, rather than report both."""
    if not gate or set(gate["setup"]["test_subjects"]) != set(unseen):
        return
    held = (gate["models"].get(base) or {}).get("held_out")
    if not held:
        return
    want = held["test"][uco_gate.key(gate["setup"]["production"])]
    if {k: outcome.get(k) for k in want} != want:
        sys.exit(f"the fine-tuned comparison and the gate check disagree for {base} on "
                 f"subjects {', '.join(unseen)}: {outcome} vs {want}")


def finetune_summary(plan: dict, rows: list[dict], gate_rows: list[dict],
                     scores: dict[str, dict[str, list[np.ndarray]]], n_boot: int, seed: int,
                     gate: dict | None = None, models: list[str] | None = None) -> dict:
    """Every pretrained model (`models`, its base among them; default the base only)
    and the fine-tuned one on the subjects the fine-tuned model never saw (plan: from
    finetune_plan), from the same per-video rows as every other number: their aggregate
    (aggregate(), so the same metrics, keys and subject-bootstrap CIs as aggregate.csv)
    and, per model, ArcTrac's gate at production's threshold on the near and far arm of
    the side-on videos (uco_gate.outcome) with both elbows' scores and their AUC.
    scores: per model and arm, the elbow scores of those videos only. With the gate
    check (`gate`) each pretrained model is checked against it (check_finetune_gate).
    Returns {"agg_rows", "agg", "gate": {model: ...}, "models": the compared models in
    order, "head": the metrics entry}."""
    base, model = plan["base"], plan["model"]
    compare = [*(m for m in (models or [base]) if m != model), model]
    if base not in compare:
        raise ValueError(f"the fine-tuned model's base {base} is not among {compare}")
    unseen = set(plan["unseen"])
    agg_rows = aggregate([r for r in rows if r["model"] in compare and r["subject"] in unseen],
                         n_boot, seed)
    agg_rows.sort(key=lambda r: (compare.index(r["model"]), SOURCES.index(r["source"]),
                                 SIDE_MODES.index(r["side_mode"]), r["exercise"], r["view"],
                                 r["metric"]))
    agg = {(r["model"], r["source"], r["side_mode"], r["exercise"], r["view"], r["metric"]): r
           for r in agg_rows}
    production = float(analysis.MIN_VISIBILITY)
    stats = {}
    for m in compare:
        at = [g for g in gate_rows if g["model"] == m and g["subject"] in unseen
              and g["threshold"] == production]
        elbows = {arm: np.concatenate(scores[m][arm]) if scores.get(m, {}).get(arm)
                  else np.array([]) for arm in uco_gate.ARMS}
        found = uco_gate.auc(elbows["near"], elbows["far"])
        stats[m] = uco_gate.outcome([g for g in at if g["arm"] == "near"],
                                    [g for g in at if g["arm"] == "far"]) | {
            "elbow_score_median": {arm: round(float(np.median(v)), 3) if len(v) else None
                                   for arm, v in elbows.items()},
            "elbow_auc_near_vs_far": None if found is None else round(found, 3)}
    for m in compare[:-1]:
        check_finetune_gate(stats[m], gate, m, plan["unseen"])
    numbers = headline(agg, compare)

    def entry(m: str) -> dict:
        out = {k: v for k, v in numbers[m].items() if not k.startswith("cpu_")}
        px = {j: agg_cell(agg, m, f"kp_median_px_{j}") for j in uco.JOINTS}
        out["kp_median_px"] = {j: None if c is None else round(c["value"], 1)
                               for j, c in px.items()}
        tracked = agg_cell(agg, m, "tracked_share", "profile")
        out["profile_tracked_share"] = None if tracked is None else round(tracked["value"], 3)
        return out | {"gate_check": stats[m]}

    head = {"model": model, "base": base, "subjects": len(plan["unseen"]),
            "subject_ids": list(plan["unseen"]), "weights_sha256": plan["sha256"],
            "trained": plan["trained"],
            "unseen": {"base": entry(base), "finetuned": entry(model)},
            "test_set": {m: entry(m) for m in compare}}
    return {"agg_rows": agg_rows, "agg": agg, "gate": stats, "models": compare, "head": head}


def flatten(d: dict, prefix: str = "") -> dict:
    """{"lite": {"as_is": {"x": 1}}} -> {"lite/as_is/x": 1}, dropping None values."""
    out = {}
    for k, v in d.items():
        if isinstance(v, dict):
            out |= flatten(v, f"{prefix}{k}/")
        elif v is not None:
            out[f"{prefix}{k}"] = v
    return out


def log_wandb(project: str, entity: str | None, config: dict, head: dict,
              agg_rows: list[dict], clip_rows: list[dict], models: list[str],
              gate_rows: list[dict] | None = None, finetune: dict | None = None) -> None:
    """One W&B run per model, plus one for the perfect keypoints. W&B draws one bar per
    run, so a single run holding every model gave one-bar charts; with a run each and
    the same metric names, every chart compares the models side by side. The runs of
    one evaluation share `eval_id` in their config (not a W&B group: the UI would merge
    a group into one averaged bar). finetune: {"head": the metrics' `finetune` entry,
    "aggregate", "per_clip", "gate_sweep": its rows}; the fine-tuned model gets one more
    run whose numbers and tables sit under unseen/base/... and unseen/finetuned/...: they
    cover fewer subjects, so they stay out of the charts above. With it, every model's run
    (the fine-tuned one's too) also logs its own numbers on those subjects under
    test_set/... (the head's `test_set`), the same keys in every run, so a test_set/ chart
    compares all models on the test subjects. Numbers and tables only: no frames, crops
    or videos ever leave the machine."""
    try:
        import wandb
    except ImportError:
        print("warning: wandb is not installed (use `--extra eval`); not logging to W&B",
              file=sys.stderr)
        return
    try:
        mode = wandb.setup().settings.mode
        online = mode not in ("offline", "dryrun", "disabled")
        if online and not wandb.login(prompt=False, verify=False):  # never prompts
            print("warning: not logged in to W&B (run `wandb login`, or set WANDB_MODE=offline); "
                  "not logging", file=sys.stderr)
            return
    except Exception as exc:  # network, auth, ...: the evaluation itself is done
        print(f"warning: could not reach W&B ({exc}); not logging", file=sys.stderr)
        return

    def cell(v):
        if missing(v):
            return None
        return float(v) if isinstance(v, float | np.floating) else v

    eval_id = uuid.uuid4().hex[:8]
    test_set = (finetune or {}).get("head", {}).get("test_set") or {}
    runs = []  # (model, numbers, tables, run name, config entries, tags)
    for name in [*models, PERFECT]:
        tables = {"aggregate": ([r for r in agg_rows if r["model"] == name], AGG_COLUMNS),
                  "per_clip": ([r for r in clip_rows if r["model"] == name], COLUMNS),
                  "gate_sweep": ([r for r in gate_rows or [] if r["model"] == name],
                                 GATE_COLUMNS)}
        family = PERFECT if name == PERFECT else pose_models.get(name).family
        numbers = flatten(head.get(name) or {})  # no model prefix: the same keys
        if name in test_set:
            numbers |= flatten({"test_set": test_set[name]})
        runs.append((name, numbers,
                     tables, "perfect-keypoints" if name == PERFECT else name,
                     {"model": name, "family": family, "subjects": head["subjects"]},
                     ["uco-phyrehab", name, family]))
    if finetune:
        ft = finetune["head"]
        name, family = ft["model"], pose_models.get(ft["model"]).family
        runs.append((name, flatten({"unseen": ft["unseen"]}
                                   | ({"test_set": test_set[name]} if name in test_set else {})),
                     {f"unseen/{k}": (finetune[k], columns) for k, columns in (
                         ("aggregate", AGG_COLUMNS), ("per_clip", COLUMNS),
                         ("gate_sweep", GATE_COLUMNS))}, name,
                     {"model": name, "family": family, "subjects": ft["subjects"],
                      "subject_ids": ft["subject_ids"], "finetuned": True, "base": ft["base"],
                      "weights_sha256": ft["weights_sha256"], "trained": ft["trained"]},
                     ["uco-phyrehab", name, family, "fine-tuned", ft["base"]]))
    for name, data, tables, run_name, entries, tags in runs:
        if not any(rows for rows, _ in tables.values()):
            continue
        for key, (rows, columns) in tables.items():
            if not rows:  # e.g. no gate check for the perfect keypoints
                continue
            # run.log silently keeps only the first Table.MAX_ROWS rows: skip, never cut.
            if len(rows) > wandb.Table.MAX_ROWS:
                print(f"warning: W&B table {key} for {name} has {len(rows)} rows, over W&B's "
                      f"{wandb.Table.MAX_ROWS}; not logged (the CSV has every row)",
                      file=sys.stderr)
                continue
            data[key] = wandb.Table(columns=columns, allow_mixed_types=True,
                                    data=[[cell(r.get(c)) for c in columns] for r in rows])
        try:
            run = wandb.init(project=project, entity=entity or None, job_type="evaluation",
                             name=run_name, config=config | entries | {"eval_id": eval_id},
                             tags=tags)
        except Exception as exc:  # network, auth, ...: the evaluation itself is done
            print(f"warning: could not start a W&B run ({exc}); not logging", file=sys.stderr)
            return
        try:
            run.log(data)
            print(f"W&B: logged {name} as run {run.name or run.id} ({mode})", flush=True)
        finally:
            run.finish()


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, default=REPO / "data/raw/uco-phyrehab/clips_mp4")
    p.add_argument("--labels", type=Path, default=REPO / "data/raw/ucophyrehab2_data.jsonl")
    p.add_argument("--poses", type=Path, default=REPO / "data/processed/uco-phyrehab/poses")
    p.add_argument("--out", type=Path, default=REPO / "data/processed/uco-phyrehab/eval")
    p.add_argument("--metrics", type=Path, default=REPO / "metrics/uco_pose_eval.json")
    p.add_argument("--speed", type=Path, default=REPO / "metrics/uco_speed.json",
                   help="uco_speed.py's benchmark (optional: without it, no speed is reported)")
    p.add_argument("--report", type=Path, default=REPO / "docs/cv/eval_uco.md")
    p.add_argument("--models", help="comma-separated, e.g. lite,full,yolo26n (default: params "
                   "models + yolo + movenet)")
    p.add_argument("--exercises", help="comma-separated, e.g. 09,13 (default: params)")
    p.add_argument("--subjects", help="comma-separated or 'all' (default: params)")
    p.add_argument("--cameras", help="comma-separated (default: params)")
    p.add_argument("--wandb", action="store_true", help="log to W&B even if params say no")
    p.add_argument("--finetune-metrics", type=Path, default=REPO / "metrics/uco_finetune.json",
                   help="the fine-tuned model's training record (eval/uco_finetune.py); "
                   "without it the fine-tuned model is not scored")
    p.add_argument("--no-finetune", action="store_true",
                   help="score the pretrained models only")
    args = p.parse_args()

    params = load_params(args.params)
    prm = dict(params["uco"])

    def pick(flag, key):
        if flag is None:
            return prm[key]
        return flag if flag == "all" else [t.strip() for t in flag.split(",") if t.strip()]

    models = pose_models.selected(prm) if args.models is None else pick(args.models, "models")
    for m in models:
        if pose_models.get(m).finetuned:  # an unknown name stops here too
            sys.exit(f"{m} is fine-tuned: it is scored beside {pose_models.get(m).base}, on the "
                     "subjects it never saw, when params uco.finetune names it")
    requested = pick(args.subjects, "subjects")
    if gone := uco.missing_subjects(args.data, requested):
        sys.exit(f"subject folder(s) {', '.join(gone)} missing under {args.data}: run make "
                 "data-pull (a partial copy would be scored as if it were the whole dataset)")
    exercises, subjects, cameras = uco.normalize(
        pick(args.exercises, "exercises"), requested, pick(args.cameras, "cameras"), args.data)
    prm |= {"models": models, "exercises": exercises, "subjects": subjects, "cameras": cameras}
    plan = None if args.no_finetune else finetune_plan(prm, models, subjects,
                                                       args.finetune_metrics)
    tuned, unseen = (plan["model"], set(plan["unseen"])) if plan else (None, set())

    def scored(clip: uco.Clip) -> list[str]:
        """The models scored on a clip: the fine-tuned one on its unseen subjects only."""
        return [*models, tuned] if tuned and clip.subject in unseen else models

    clips = uco.clips(args.data, exercises, subjects, cameras)
    absent = [str(uco.pose_file(args.poses, m, c)) for m in models for c in clips
              if not uco.pose_file(args.poses, m, c).is_file()]
    if absent:
        sys.exit(f"{len(absent)} landmark file(s) missing, e.g. {absent[0]}; run uco_poses.py "
                 "for each model with the same selection first")
    absent = [str(uco.pose_file(args.poses, tuned, c)) for c in clips if tuned in scored(c)
              and not uco.pose_file(args.poses, tuned, c).is_file()]
    if absent:
        sys.exit(f"{len(absent)} landmark file(s) of {tuned} missing, e.g. {absent[0]}; run "
                 f"uco_poses.py --model {tuned} (it runs on subjects {', '.join(unseen)} only), "
                 "or pass --no-finetune")

    reps_db = uco.read_reps(args.labels)
    step = uco.sample_step(uco.FPS, float(prm["target_fps"]))
    lag = int(prm["lag"])
    want = expected_stamps([*models, tuned] if tuned else models,
                           {tuned: plan["sha256"]} if plan else None)
    steps = uco_gate.thresholds(prm["gate_thresholds"])
    gate_rows: list[dict] = []
    gate_scores: dict = defaultdict(lambda: {arm: [] for arm in uco_gate.ARMS})
    # The fine-tuned model's gate rows, and every model's elbow scores on the unseen
    # subjects: kept apart from the all-subject gate check.
    tuned_gate_rows: list[dict] = []
    tuned_scores: dict = defaultdict(lambda: {arm: [] for arm in uco_gate.ARMS})
    p3d_cache, gt_cache, rows = {}, {}, []
    for clip in clips:
        key = (clip.subject, clip.exercise)
        if key not in p3d_cache:
            p3d_cache[key] = uco.read_p3d(clip.p3d) if clip.p3d.is_file() else None
            if clip.movement == "flexion":
                gt_cache[key] = gt_peaks(p3d_cache[key], reps_db.get(key), step, lag)
            else:
                gt_cache[key] = {"gt_reps": len(reps_db[key]) if key in reps_db else None}
        p2d, hand = uco.read_p2d(clip.p2d) if clip.p2d.is_file() else (None, None)
        truth = Truth(p2d, hand, p3d_cache[key], reps_db.get(key))
        for m in scored(clip):
            cache = uco.load_pose(uco.pose_file(args.poses, m, clip))
            # The ground truth is sampled on the grid the cache must have been made on.
            if (abs(cache["fps"] - uco.FPS) > 0.01
                    or float(cache["target_fps"]) != float(prm["target_fps"])):
                sys.exit(f"{clip.name} ({m}): cached at {cache['target_fps']} fps from a "
                         f"{cache['fps']} fps video; params want {prm['target_fps']} fps from "
                         f"{uco.FPS}; rerun uco_poses.py")
            made = {k: str(cache.get(k)) for k in want[m]}
            if made != want[m]:
                diff = "; ".join(f"{k} {made[k][:12]} (this checkout: {want[m][k][:12]})"
                                 for k in want[m] if made[k] != want[m][k])
                sys.exit(f"{clip.name} ({m}): cached with {diff}; rerun uco_poses.py")
            rows += score_video(clip, m, cache, truth, gt_cache[key], prm)
            if clip.movement == "flexion" and clip.view == "profile":
                found, elbows = gate_video(clip, m, cache, gt_cache[key], steps)
                if m == tuned:
                    tuned_gate_rows += found
                else:
                    gate_rows += found
                    for arm in uco_gate.ARMS:
                        gate_scores[m][arm].append(elbows[arm])
                if plan and clip.subject in unseen:
                    for arm in uco_gate.ARMS:
                        tuned_scores[m][arm].append(elbows[arm])
        if (perfect := score_perfect(clip, truth, gt_cache[key], prm, step)) is not None:
            rows.append(perfect)
        print(f"scored {clip.name}", flush=True)
    rows.sort(key=sort_key([*models, tuned] if tuned else models))

    agg_rows = aggregate([r for r in rows if r["model"] != tuned], int(prm["bootstrap"]),
                         int(prm["seed"]))
    agg_rows.sort(key=lambda r: ([*models, PERFECT].index(r["model"]), SOURCES.index(r["source"]),
                                 SIDE_MODES.index(r["side_mode"]), r["exercise"], r["view"],
                                 r["metric"]))
    agg = {(r["model"], r["source"], r["side_mode"], r["exercise"], r["view"], r["metric"]): r
           for r in agg_rows}
    speed = json.loads(args.speed.read_text(encoding="utf-8")) if args.speed.is_file() else {}
    # How many people the numbers cover: a quick --subjects run must not pass for the full table.
    head = {"subjects": len(subjects)} | headline(agg, models, speed)
    prov = provenance(models, args.poses, args.labels, args.data, want)  # every file matched it
    check_gate_sweep(rows, gate_rows + tuned_gate_rows)
    gate = uco_gate.summarize(gate_rows, gate_scores, models, subjects, steps,
                              float(prm["gate_target_pass"]))
    if gate["models"]:
        setup = gate["setup"]
        head["gate_check"] = {"production_threshold": setup["production"],
                              "target_pass": setup["target_pass"],
                              "tune_subjects": len(setup["tune_subjects"]),
                              "test_subjects": len(setup["test_subjects"])}
        for m, entry in gate["models"].items():
            head[m]["gate_check"] = entry
    summary = None
    if plan:
        summary = finetune_summary(plan, rows, gate_rows + tuned_gate_rows, tuned_scores,
                                   int(prm["bootstrap"]), int(prm["seed"]), gate, models)
        head["finetune"] = summary["head"]
        # Every fine-tuned landmark file matched this sha256 (want), like the models' above.
        prov["finetune"] = {k: plan[k] for k in ("model", "base", "weights", "base_sha256",
                                                 "unseen", "trained")} | {
            "weights_sha256": want[tuned]["model_sha256"]}

    write_csv(args.out / "per_clip.csv", rows, COLUMNS)
    write_csv(args.out / "aggregate.csv", agg_rows, AGG_COLUMNS)
    write_csv(args.out / "gate_sweep.csv", gate_rows + tuned_gate_rows, GATE_COLUMNS)
    write_csv(args.out / "finetune_aggregate.csv", summary["agg_rows"] if summary else [],
              AGG_COLUMNS)
    # UTF-8 and LF on every OS: DVC hashes these bytes, and the report has non-ASCII text.
    args.metrics.parent.mkdir(parents=True, exist_ok=True)
    args.metrics.write_text(json.dumps(head, indent=2) + "\n", encoding="utf-8", newline="\n")
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(uco_report.render(
        rows=[r for r in rows if r["model"] != tuned], agg=agg, head=head, prov=prov, prm=prm,
        models=models, all_subjects=list(uco.SUBJECTS), clips=clips, speed=speed, gate=gate,
        finetune=plan | {k: summary[k] for k in ("agg", "gate", "models")} if summary
        else None),
        encoding="utf-8", newline="\n")
    print(f"wrote {args.out / 'per_clip.csv'} ({len(rows)} rows), {args.out / 'aggregate.csv'}, "
          f"{args.out / 'gate_sweep.csv'} ({len(gate_rows) + len(tuned_gate_rows)} rows), "
          f"{args.out / 'finetune_aggregate.csv'}, {args.metrics}, {args.report}")

    wb = params.get("wandb") or {}
    if args.wandb or wb.get("enabled"):
        # The pretrained runs' config stays as it was: the fine-tuned run carries its own.
        config = {"params": {"uco": prm, "wandb": wb},
                  "provenance": {k: v for k, v in prov.items() if k != "finetune"},
                  "speed_benchmark": {k: v for k, v in speed.items() if k != "models"}}
        pair = (plan["base"], tuned) if plan else ()
        log_wandb(wb.get("project", "arctrac-cv-eval"), wb.get("entity"), config, head,
                  agg_rows, rows, models, gate_rows + tuned_gate_rows, finetune={
                      "head": head["finetune"], "aggregate": summary["agg_rows"],
                      "per_clip": [r for r in rows if r["model"] in pair
                                   and r["subject"] in unseen],
                      "gate_sweep": [g for g in gate_rows + tuned_gate_rows
                                     if g["model"] in pair and g["subject"] in unseen]}
                  if summary else None)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
