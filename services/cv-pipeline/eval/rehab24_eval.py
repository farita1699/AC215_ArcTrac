"""Score pretrained pose models on REHAB24-6 arm abduction: ArcTrac's own outputs
(app/analysis.analyze, unchanged) and the raw landmarks against the motion-capture
skeleton and the physiotherapist's per-repetition correctness labels. Nothing is
trained. The models are MediaPipe Pose Landmarker (ArcTrac's) and, if asked,
YOLO26-pose and MoveNet (eval/pose_models.py; image rows only).

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/rehab24_eval.py [--subjects 1,2] [--wandb]

Reads the landmark cache of rehab24_poses.py (no video is decoded here) and writes

- data/processed/rehab24-6/eval/per_clip.csv: one row per model x angle source x
  video, plus "perfect" rows: the same angle code on the dataset's own projected 2-D
  joints, i.e. what the camera view alone costs ArcTrac's angle;
- data/processed/rehab24-6/eval/per_rep.csv: one row per model x source x video x
  labelled repetition: ArcTrac's peak inside that repetition against the truth, and
  which movement checks flagged it, next to the physiotherapist's correct/incorrect label;
- data/processed/rehab24-6/eval/aggregate.csv: those metrics by model x source x camera
  view, with 95% CIs from resampling subjects where there are enough people
  (metrics.MIN_CI_SUBJECTS; the abduction set has 9, so none);
- metrics/rehab24_pose_eval.json: headline numbers per model (DVC metrics);
- docs/cv/eval_rehab24.md: the report (rehab24_report.py).

Unlike UCO, REHAB24-6 gives the full skeleton, hip included, so ArcTrac's
hip-referenced angle has a DIRECT ground truth: the same formula on the skeleton's
shoulder, elbow and hip, on ArcTrac's sampling grid and with ArcTrac's smoothing. The
subjects raise one arm, as patients do, so ArcTrac is scored as deployed (it picks the
arm) and `side_correct` says how often it picked the right one.

With --wandb or `wandb.enabled` in params.yaml the results are also logged to
Weights & Biases, one run per model plus one for the perfect keypoints: numbers and
tables only, never frames (the videos show identifiable people)."""

import argparse
import json
import math
import sys
import uuid
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import analysis  # noqa: E402
from app.angles import LANDMARKS, count_reps, segment_reps, smooth  # noqa: E402
from eval import metrics, pose_models, rehab24, rehab24_report, uco  # noqa: E402
from eval.uco_eval import (  # noqa: E402
    CHECKS, PERFECT, arctrac_fields, dvc_md5, expected_stamps, git_version, missing, write_csv,
)
from eval.uco_poses import load_params  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
SOURCES = ("image", "world")  # world: MediaPipe only
DATASET = "rehab24-6"

COLUMNS = [
    "model", "source", "exercise", "movement", "side", "subject", "video_id", "camera", "view",
    # data available for the video
    "sampled_frames", "gt_rows", "gt_reps", "gt_incorrect_reps", "lights_on", "extra_person",
    # tracking of the exercising arm and runtime
    "person_share", "tracked_share", "ms_per_frame",
    # ArcTrac's response (app.analysis.analyze, production code unchanged)
    "arctrac_side", "side_correct", "peak_deg", "mean_deg", "rep_count", "rep_error",
    "rep_exact", "quality_score", "gate_pass", "issues", "camera_view", "view_correct",
    *[f"{c}_{k}" for c in CHECKS for k in ("status", "value")],
    # ground truth: the 3-D skeleton (the same for both cameras) and that camera's 2-D
    # projection of it, both through ArcTrac's sampling and smoothing
    "gt_peak", "gt_rest", "gt_count_reps", "gt2d_peak", "gt2d_count_reps",
    # peak minus the 3-D truth and minus the 2-D projection (same camera)
    "peak_err", "peak_err_2d",
    # per sampled frame, ArcTrac's angle on the arm it measured vs the truth
    "frame_mae", "frame_bias", "frame_mae_2d", "frames_compared",
    # per labelled repetition (see per_rep.csv): median absolute error of ArcTrac's peak
    # inside each repetition, and how many repetitions ArcTrac matched a rep of its own to
    "rep_peak_mae", "rep_peak_bias", "reps_matched",
    # 2-D keypoints of the exercising arm and hip (image rows; every frame with a person)
    "kp_frames", "pck_scale_px", *[f"kp_median_px_{j}" for j in rehab24.JOINT_NAMES],
    "pck_0_2", "pck_0_5", *[f"pck_0_2_{j}" for j in rehab24.JOINT_NAMES],
]
REP_COLUMNS = [
    "model", "source", "subject", "video_id", "camera", "view", "rep", "correct",
    "mocap_erroneous", "first_frame", "last_frame",
    "gt_peak", "gt_bend_top", "gt2d_peak", "peak_deg", "rep_peak_err", "rep_peak_err_2d",
    "arctrac_reps", "flagged", "flags", *[f"flag_{c}" for c in CHECKS],
]
# Aggregates over per-clip rows: (metric, column, statistic, transform, accepted only).
SPECS = [
    ("gate_pass", "gate_pass", "mean", None, False),
    ("side_correct", "side_correct", "mean", None, False),
    ("view_correct", "view_correct", "mean", None, False),
    ("reps_exact", "rep_exact", "mean", None, False),
    ("reps_abs_error", "rep_error", "mean", "abs", False),
    ("person_share", "person_share", "mean", None, False),
    ("tracked_share", "tracked_share", "mean", None, False),
    ("peak_error", "peak_err", "median", None, False),
    ("peak_abs_error", "peak_err", "median", "abs", False),
    ("peak_within_10", "peak_err", "mean", "within10", False),
    ("peak_bias", "peak_err", "mean", None, False),
    ("peak_error_accepted", "peak_err", "median", None, True),
    ("peak_abs_error_accepted", "peak_err", "median", "abs", True),
    ("peak_error_2d", "peak_err_2d", "median", None, False),
    ("peak_abs_error_2d", "peak_err_2d", "median", "abs", False),
    ("frame_mae", "frame_mae", "median", None, False),
    ("frame_bias", "frame_bias", "median", None, False),
    ("frame_mae_2d", "frame_mae_2d", "median", None, False),
    ("rep_peak_mae", "rep_peak_mae", "median", None, False),
    ("pck_0_2", "pck_0_2", "mean", None, False),
    ("pck_0_5", "pck_0_5", "mean", None, False),
    *[(f"pck_0_2_{j}", f"pck_0_2_{j}", "mean", None, False) for j in rehab24.JOINT_NAMES],
    *[(f"kp_median_px_{j}", f"kp_median_px_{j}", "median", None, False)
      for j in rehab24.JOINT_NAMES],
    ("ms_per_frame", "ms_per_frame", "median", None, False),
]
# Aggregates over per-rep rows.
REP_SPECS = [
    ("rep_peak_error", "rep_peak_err", "median", None, False),
    ("rep_peak_abs_error", "rep_peak_err", "median", "abs", False),
    ("rep_peak_within_10", "rep_peak_err", "mean", "within10", False),
    ("rep_peak_abs_error_2d", "rep_peak_err_2d", "median", "abs", False),
    ("rep_matched", "matched", "mean", None, False),
]
TRANSFORMS = {None: lambda x: x, "abs": abs, "within10": lambda x: float(abs(x) <= 10)}
AGG_COLUMNS = ["model", "source", "view", "metric", "videos", "subjects", "value", "ci_low",
               "ci_high"]
FAULT_COLUMNS = ["model", "source", "view", "label", "reps", "flagged", "flag_rate",
                 *[f"flag_{c}" for c in CHECKS]]


@dataclass
class Truth:
    """Ground truth of one camera's view of a recording, on ArcTrac's sampling grid."""

    frames: np.ndarray  # sampled video frames (every `step`-th)
    p3d: np.ndarray  # (rows, 26, 3) metres
    p2d: np.ndarray | None  # (rows, 26, 2) pixels in this camera's frame
    reps: tuple[rehab24.Rep, ...]
    side: str

    @property
    def elevation(self) -> np.ndarray:
        """3-D hip-referenced elevation per sampled frame, smoothed like production."""
        return smooth(rehab24.at_frames(rehab24.elevation_series(self.p3d, self.side),
                                        self.frames))

    @property
    def elevation_2d(self) -> np.ndarray | None:
        if self.p2d is None:
            return None
        return smooth(rehab24.at_frames(rehab24.elevation_series(self.p2d, self.side),
                                        self.frames))

    def bend_at_top(self, k: int) -> float:
        """3-D elbow bend at the top of repetition k (median over its top 20% of frames)."""
        j = rehab24.JOINTS[self.side]
        r = self.reps[k]
        rows = np.arange(r.init_frame, min(r.final_frame + 1, len(self.p3d)))
        if not rows.size:
            return math.nan
        elev = rehab24.elevation_series(self.p3d[rows], self.side)
        bend = metrics.elbow_bend(self.p3d[rows, j["shoulder"]], self.p3d[rows, j["elbow"]],
                                  self.p3d[rows, j["wrist"]])
        top = elev >= np.nanmax(elev) - 0.2 * (np.nanmax(elev) - np.nanmin(elev))
        v = bend[top & ~np.isnan(bend)]
        return float(np.median(v)) if v.size else math.nan


def scored_reps(truth: Truth) -> list[rehab24.Rep]:
    """Repetitions with usable motion capture (mocap_erroneous rows are left out)."""
    return [r for r in truth.reps if not r.mocap_erroneous]


def gt_fields(truth: Truth) -> dict:
    """Clip-level truth: the peak (highest repetition top), the resting angle, and
    ArcTrac's own rep counter on the true angle (does the counter work on perfect data?)."""
    reps = scored_reps(truth)
    elev = truth.elevation
    tops = [t for t in metrics.rep_tops(elev, truth.frames, reps) if not math.isnan(t)]
    out = {"gt_rows": len(truth.p3d), "gt_reps": len(truth.reps),
           "gt_incorrect_reps": sum(not r.correct for r in truth.reps),
           "gt_peak": max(tops) if tops else None,
           "gt_count_reps": count_reps(elev)}
    valid = elev[~np.isnan(elev)]
    if valid.size:
        out["gt_rest"] = float(np.percentile(valid, 5))
    e2 = truth.elevation_2d
    if e2 is not None:
        tops2 = [t for t in metrics.rep_tops(e2, truth.frames, reps) if not math.isnan(t)]
        out["gt2d_peak"] = max(tops2) if tops2 else None
        out["gt2d_count_reps"] = count_reps(e2)
    return out


def identity(clip: rehab24.Clip, model: str, source: str) -> dict:
    return {"model": model, "source": source, "exercise": clip.exercise,
            "movement": clip.movement, "side": clip.side, "subject": clip.subject,
            "video_id": clip.video_id, "camera": clip.camera, "view": clip.view}


def arctrac_series(video, side: str, source: str) -> np.ndarray:
    """The smoothed elevation series analysis.analyze works from, per sampled frame
    (NaN where the arm was not tracked)."""
    return smooth(analysis.side_series(video, side, source))


def match_reps(series: np.ndarray, frames: np.ndarray, reps) -> dict[int, list[int]]:
    """Labelled repetition index -> ArcTrac repetition numbers (1-based, as the movement
    checks list them) whose peak frame falls inside it. ArcTrac's own segmentation
    (app/angles.segment_reps) runs on the same series analyze used."""
    tracked = np.flatnonzero(~np.isnan(series))
    out: dict[int, list[int]] = defaultdict(list)
    for n, r in enumerate(segment_reps(series), 1):
        k = rehab24.rep_of_frame(reps, int(frames[tracked[r.peak]]))
        if k is not None:
            out[k].append(n)
    return out


def rep_rows(clip: rehab24.Clip, model: str, source: str, a: analysis.Analysis,
             series: np.ndarray | None, truth: Truth) -> list[dict]:
    """One row per labelled repetition: ArcTrac's peak inside it against the truth, and
    the movement checks that flagged an ArcTrac repetition matched to it."""
    gt_tops = metrics.rep_tops(truth.elevation, truth.frames, truth.reps)
    e2 = truth.elevation_2d
    gt2_tops = metrics.rep_tops(e2, truth.frames, truth.reps) if e2 is not None else None
    tops, matched, flags = [], {}, defaultdict(set)
    if series is not None:
        # The video may end a frame before the skeleton: score the sampled frames both have.
        n = min(len(series), len(truth.frames))
        tops = metrics.rep_tops(series[:n], truth.frames[:n], truth.reps)
        matched = match_reps(series[:n], truth.frames[:n], truth.reps)
        for check in a.movement_checks:
            if check.get("status") != "flagged":
                continue
            for k, numbers in matched.items():
                if any(n in check.get("reps", []) for n in numbers):
                    flags[k].add(check["check"])
    rows = []
    for k, r in enumerate(truth.reps):
        row = {"model": model, "source": source, "subject": clip.subject,
               "video_id": clip.video_id, "camera": clip.camera, "view": clip.view,
               "rep": r.number, "correct": r.correct, "mocap_erroneous": r.mocap_erroneous,
               "first_frame": r.init_frame, "last_frame": r.final_frame,
               "gt_peak": gt_tops[k], "gt_bend_top": truth.bend_at_top(k),
               "gt2d_peak": gt2_tops[k] if gt2_tops else None,
               "arctrac_reps": len(matched.get(k, [])), "matched": bool(matched.get(k)),
               "flagged": bool(flags.get(k)), "flags": " ".join(sorted(flags.get(k, ())))}
        for c in CHECKS:
            row[f"flag_{c}"] = c in flags.get(k, ())
        if tops and not math.isnan(tops[k]):
            row["peak_deg"] = tops[k]
            if not missing(gt_tops[k]) and not r.mocap_erroneous:
                row["rep_peak_err"] = tops[k] - gt_tops[k]
            if gt2_tops and not missing(gt2_tops[k]):
                row["rep_peak_err_2d"] = tops[k] - gt2_tops[k]
        rows.append(row)
    return rows


def keypoint_fields(frames: np.ndarray, image: np.ndarray, truth: Truth, prm: dict) -> dict:
    """2-D error of the exercising arm's shoulder, elbow, wrist and hip on every sampled
    frame with a person. PCK is scaled by the upper arm's 2-D length at rest."""
    j = rehab24.JOINTS[truth.side]
    lm = [LANDMARKS[truth.side][n] for n in rehab24.JOINT_NAMES]
    sk = [j[n] for n in rehab24.JOINT_NAMES]
    gt = rehab24.at_frames(truth.p2d, frames)[:, sk]
    person = ~np.isnan(image).all(axis=(1, 2)) & ~np.isnan(gt).any(axis=(1, 2))
    out: dict = {"kp_frames": int(person.sum())}
    if out["kp_frames"] < prm["min_keypoint_frames"]:
        return out
    m = metrics.keypoint_errors(image[person][:, lm, :2], gt[person])
    scale = metrics.rest_length(truth.p2d[:, j["shoulder"]], truth.p2d[:, j["elbow"]])
    out["pck_scale_px"] = scale
    for i, name in enumerate(rehab24.JOINT_NAMES):
        out[f"kp_median_px_{name}"] = float(m["median"][i])
        out[f"pck_0_2_{name}"] = metrics.pck(m["error"][:, i], scale, 0.2)
    out["pck_0_2"] = metrics.pck(m["error"], scale, 0.2)
    out["pck_0_5"] = metrics.pck(m["error"], scale, 0.5)
    return out


def score_video(clip: rehab24.Clip, model: str, cache: dict, truth: Truth, gt: dict,
                prm: dict) -> tuple[list[dict], list[dict]]:
    """(per-clip rows, per-rep rows) for one model on one video: one per angle source
    (image; world too for MediaPipe). ArcTrac picks the arm, as deployed."""
    frames, image = cache["frame"], cache["image"]
    s, e, h = (LANDMARKS[clip.side][n] for n in ("shoulder", "elbow", "hip"))
    person = ~np.isnan(image).all(axis=(1, 2))
    tracked = np.min(image[:, [s, e, h], 2], axis=1) >= analysis.MIN_VISIBILITY
    base = identity(clip, model, "") | {
        "sampled_frames": len(frames),
        "lights_on": clip.rec.lights_on, "extra_person": clip.rec.extra_person.get(clip.camera),
        "person_share": float(person.mean()) if len(frames) else None,
        "tracked_share": float(tracked.mean()) if len(frames) else None,
        "ms_per_frame": 1000 * cache["seconds"] / len(frames) if len(frames) else None,
    } | gt
    kp = keypoint_fields(frames, image, truth, prm) if truth.p2d is not None else {}
    video = uco.video_pose(cache)
    gt_elev, gt2 = truth.elevation, truth.elevation_2d
    clip_rows, reps = [], []
    for source in pose_models.get(model).sources:
        a = analysis.analyze(video, clip.movement, source)
        row = base | {"source": source} | arctrac_fields(a, clip, gt.get("gt_reps"))
        row["view_correct"] = (a.camera_view == clip.view) if a.camera_view else None
        series = arctrac_series(video, a.side, source) if a.side else None
        if series is not None and not missing(row.get("peak_deg")):
            if not missing(gt.get("gt_peak")):
                row["peak_err"] = row["peak_deg"] - gt["gt_peak"]
            if not missing(gt.get("gt2d_peak")):
                row["peak_err_2d"] = row["peak_deg"] - gt["gt2d_peak"]
            # 8 of the 13 REHAB24-6 recordings have one mocap row more than video frames,
            # so the truth grid can carry one sample the video lacks (main checks the
            # cache's frames are a prefix of it): score the sampled frames both have.
            m = min(len(series), len(gt_elev))
            mae, bias, n = metrics.frame_errors(series[:m], gt_elev[:m])
            row |= {"frame_mae": mae, "frame_bias": bias, "frames_compared": n}
            if gt2 is not None:
                row["frame_mae_2d"] = metrics.frame_errors(series[:m], gt2[:m])[0]
        rr = rep_rows(clip, model, source, a, series, truth)
        errs = [r["rep_peak_err"] for r in rr if not missing(r.get("rep_peak_err"))]
        if errs:
            row["rep_peak_mae"] = float(np.median(np.abs(errs)))
            row["rep_peak_bias"] = float(np.mean(errs))
        row["reps_matched"] = sum(r["matched"] for r in rr)
        if source == "image":
            row |= kp
        clip_rows.append(row)
        reps += rr
    return clip_rows, reps


def score_perfect(clip: rehab24.Clip, truth: Truth, gt: dict) -> tuple[dict, list[dict]] | None:
    """ArcTrac's sampling, smoothing, peak and rep counter on the dataset's own projected
    2-D joints: what the camera view alone costs ArcTrac's angle, with perfect keypoints."""
    e2 = truth.elevation_2d
    if e2 is None:
        return None
    row = identity(clip, PERFECT, "image") | gt | {"sampled_frames": len(truth.frames)}
    valid = e2[~np.isnan(e2)]
    if not valid.size:
        return row, []
    row["peak_deg"] = gt.get("gt2d_peak")
    row["rep_count"] = gt.get("gt2d_count_reps")
    if not missing(gt.get("gt_reps")):
        row["rep_error"] = row["rep_count"] - gt["gt_reps"]
        row["rep_exact"] = row["rep_count"] == gt["gt_reps"]
    if not missing(row.get("peak_deg")) and not missing(gt.get("gt_peak")):
        row["peak_err"] = row["peak_deg"] - gt["gt_peak"]
    mae, bias, n = metrics.frame_errors(e2, truth.elevation)
    row |= {"frame_mae": mae, "frame_bias": bias, "frames_compared": n}
    reps = []
    gt_tops = metrics.rep_tops(truth.elevation, truth.frames, truth.reps)
    tops = metrics.rep_tops(e2, truth.frames, truth.reps)
    for k, r in enumerate(truth.reps):
        rep = {"model": PERFECT, "source": "image", "subject": clip.subject,
               "video_id": clip.video_id, "camera": clip.camera, "view": clip.view,
               "rep": r.number, "correct": r.correct, "mocap_erroneous": r.mocap_erroneous,
               "first_frame": r.init_frame, "last_frame": r.final_frame,
               "gt_peak": gt_tops[k], "gt2d_peak": tops[k], "peak_deg": tops[k],
               "arctrac_reps": None, "matched": None, "flagged": None, "flags": ""}
        if not (math.isnan(tops[k]) or missing(gt_tops[k]) or r.mocap_erroneous):
            rep["rep_peak_err"] = tops[k] - gt_tops[k]
        reps.append(rep)
    errs = [x["rep_peak_err"] for x in reps if not missing(x.get("rep_peak_err"))]
    if errs:
        row["rep_peak_mae"] = float(np.median(np.abs(errs)))
    return row, reps


# ---- aggregation ----------------------------------------------------------------

def view_groups(rows: list[dict]) -> list[tuple[str, set[str]]]:
    present = [v for v in rehab24.VIEWS if any(r["view"] == v for r in rows)]
    return [(v, {v}) for v in present] + [("all", set(rehab24.VIEWS) | {""})]


def aggregate(rows: list[dict], specs: list, n_boot: int, seed: int) -> list[dict]:
    """Per (model, source, view): each spec's statistic with a subject-bootstrap interval."""
    by_group = defaultdict(list)
    for r in rows:
        by_group[(r["model"], r["source"])].append(r)
    out = []
    for (model, source), rs in by_group.items():
        for view, views in view_groups(rs):
            sel = [r for r in rs if r["view"] in views]
            key = {"model": model, "source": source, "view": view}
            for metric, column, stat, transform, accepted in specs:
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
    return out


def fault_table(rep_rows_: list[dict]) -> list[dict]:
    """Movement checks against the physiotherapist's labels: per model, source and view,
    how many correct and how many incorrect repetitions got at least one flag, and which
    checks fired. Only repetitions ArcTrac matched a repetition of its own to can carry a
    flag; unmatched ones count as not flagged (the checks never saw them)."""
    by_group = defaultdict(list)
    for r in rep_rows_:
        if r["model"] != PERFECT:
            by_group[(r["model"], r["source"])].append(r)
    out = []
    for (model, source), rs in by_group.items():
        for view, views in view_groups(rs):
            for label, want in (("incorrect", False), ("correct", True)):
                sel = [r for r in rs if r["view"] in views and r["correct"] == want]
                if not sel:
                    continue
                flagged = sum(bool(r["flagged"]) for r in sel)
                row = {"model": model, "source": source, "view": view, "label": label,
                       "reps": len(sel), "flagged": flagged, "flag_rate": flagged / len(sel)}
                for c in CHECKS:
                    row[f"flag_{c}"] = sum(bool(r.get(f"flag_{c}")) for r in sel)
                out.append(row)
    return out


def headline(agg: dict, faults: list[dict], models: list[str], rep_rows_: list[dict]) -> dict:
    """Per model: ArcTrac in production mode (image angles) on all abduction videos and on
    the front-view ones (the view patients are asked to film abduction from), plus the
    movement checks against the labels."""
    def get(model, metric, view="all", source="image", digits=3):
        c = agg.get((model, source, view, metric))
        return None if c is None else round(c["value"], digits)

    def fault(model, label, view="all"):
        f = next((x for x in faults if x["model"] == model and x["source"] == "image"
                  and x["view"] == view and x["label"] == label), None)
        return None if f is None else {"reps": f["reps"], "flagged": f["flagged"],
                                       "flag_rate": round(f["flag_rate"], 3)}

    out: dict = {}
    for m in [*models, PERFECT]:
        videos = agg.get((m, "image", "all", "peak_error")) or agg.get(
            (m, "image", "all", "gate_pass"))
        entry: dict = {"videos": videos["videos"] if videos else 0}
        for prefix, view in (("", "all"), ("front_", "front")):
            d = {"peak_error_median_deg": get(m, "peak_error", view, digits=1),
                 "peak_abs_error_median_deg": get(m, "peak_abs_error", view, digits=1),
                 "peak_within_10_rate": get(m, "peak_within_10", view),
                 "rep_peak_abs_error_median_deg": get(m, "rep_peak_abs_error", view, digits=1),
                 "rep_peak_within_10_rate": get(m, "rep_peak_within_10", view),
                 "frame_mae_deg": get(m, "frame_mae", view, digits=1),
                 "rep_exact_rate": get(m, "reps_exact", view)}
            if m != PERFECT:
                d |= {"gate_pass_rate": get(m, "gate_pass", view),
                      "side_correct_rate": get(m, "side_correct", view),
                      "view_correct_rate": get(m, "view_correct", view),
                      "pck_0_2": get(m, "pck_0_2", view),
                      "faults": {label: fault(m, label, view) for label in ("incorrect", "correct")}}
            entry |= {f"{prefix}{k}": v for k, v in d.items()}
        out[m] = entry
    out["reps"] = len({(r["video_id"], r["rep"]) for r in rep_rows_})
    return out


# ---- provenance and W&B -----------------------------------------------------------

def provenance(models: list[str], poses: Path, data: Path, stamps: dict) -> dict:
    from app import main  # MODEL_VERSION as the service reports it (imports FastAPI)

    manifests = {}
    for m in models:
        path = poses / m / "manifest.json"
        manifests[m] = json.loads(path.read_text()) if path.is_file() else {}
    first = next((x for x in manifests.values() if x), {})
    default = main.MODEL_VERSION
    return {
        "git": git_version(),
        "data_md5": dvc_md5(data.with_name(data.name + ".dvc")),
        "model_sha256": {m: stamps[m]["model_sha256"] for m in models},
        "mediapipe": ", ".join(sorted({stamps[m]["mediapipe"] for m in models})),
        "pose_py_sha256": ", ".join(sorted({stamps[m]["pose_py_sha256"] for m in models})),
        "opencv": first.get("opencv"), "numpy": first.get("numpy"),
        "python": first.get("python"), "machine": first.get("machine"),
        "workers": sorted({w for x in manifests.values() for w in x.get("workers", [])}),
        "model_version_default": default,
        "model_versions": {
            f"{m}/{s}": default.replace(main.pose.model_name(), f"pose_landmarker_{m}", 1)
            .replace(f"+{analysis.ANGLE_SOURCE}-angles", f"+{s}-angles", 1)
            for m in models if pose_models.get(m).family == "mediapipe" for s in SOURCES},
    }


def flatten(d: dict, prefix: str = "") -> dict:
    out = {}
    for k, v in d.items():
        if isinstance(v, dict):
            out |= flatten(v, f"{prefix}{k}/")
        elif v is not None:
            out[f"{prefix}{k}"] = v
    return out


def log_wandb(project: str, entity: str | None, config: dict, head: dict,
              tables: dict[str, tuple[list[dict], list[str]]], models: list[str]) -> None:
    """One W&B run per model plus one for the perfect keypoints (same metric names, so
    the charts compare them), tagged rehab24-6; the runs share an eval_id. Numbers and
    tables only: no frames ever leave the machine."""
    try:
        import wandb
    except ImportError:
        print("warning: wandb is not installed (use `--extra eval`); not logging to W&B",
              file=sys.stderr)
        return
    try:
        mode = wandb.setup().settings.mode
        online = mode not in ("offline", "dryrun", "disabled")
        if online and not wandb.login(prompt=False, verify=False):
            print("warning: not logged in to W&B (run `wandb login`, or set WANDB_MODE=offline); "
                  "not logging", file=sys.stderr)
            return
    except Exception as exc:
        print(f"warning: could not reach W&B ({exc}); not logging", file=sys.stderr)
        return

    def cell(v):
        if missing(v):
            return None
        return float(v) if isinstance(v, float | np.floating) else v

    eval_id = uuid.uuid4().hex[:8]
    for name in [*models, PERFECT]:
        own = {k: ([r for r in rows if r["model"] == name], cols) for k, (rows, cols) in tables.items()}
        if not any(rows for rows, _ in own.values()):
            continue
        data = flatten(head.get(name) or {})
        for key, (rows, columns) in own.items():
            if not rows:
                continue
            if len(rows) > wandb.Table.MAX_ROWS:
                print(f"warning: W&B table {key} for {name} has {len(rows)} rows, over W&B's "
                      f"{wandb.Table.MAX_ROWS}; not logged (the CSV has every row)",
                      file=sys.stderr)
                continue
            data[key] = wandb.Table(columns=columns, allow_mixed_types=True,
                                    data=[[cell(r.get(c)) for c in columns] for r in rows])
        family = PERFECT if name == PERFECT else pose_models.get(name).family
        try:
            run = wandb.init(project=project, entity=entity or None, job_type="evaluation",
                             name=f"{DATASET}-{'perfect-keypoints' if name == PERFECT else name}",
                             config=config | {"model": name, "family": family, "dataset": DATASET,
                                              "eval_id": eval_id, "subjects": head["subjects"]},
                             tags=[DATASET, name, family])
        except Exception as exc:
            print(f"warning: could not start a W&B run ({exc}); not logging", file=sys.stderr)
            return
        try:
            run.log(data)
            print(f"W&B: logged {name} as run {run.name or run.id} ({mode})", flush=True)
        finally:
            run.finish()


# ---- main ---------------------------------------------------------------------------

def sort_key(models: list[str]):
    order = {m: i for i, m in enumerate([*models, PERFECT])}
    return lambda r: (r["video_id"], r["camera"], order[r["model"]], SOURCES.index(r["source"]),
                      r.get("rep", 0))


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, default=REPO / "data/raw/rehab24-6")
    p.add_argument("--poses", type=Path, default=REPO / "data/processed/rehab24-6/poses")
    p.add_argument("--out", type=Path, default=REPO / "data/processed/rehab24-6/eval")
    p.add_argument("--metrics", type=Path, default=REPO / "metrics/rehab24_pose_eval.json")
    p.add_argument("--report", type=Path, default=REPO / "docs/cv/eval_rehab24.md")
    p.add_argument("--models", help="comma-separated, e.g. lite,full,yolo26n (default: params "
                   "models + yolo + movenet)")
    p.add_argument("--exercises", help="comma-separated (default: params)")
    p.add_argument("--subjects", help="comma-separated or 'all' (default: params)")
    p.add_argument("--cameras", help="comma-separated (default: params)")
    p.add_argument("--wandb", action="store_true", help="log to W&B even if params say no")
    args = p.parse_args()

    params = load_params(args.params)
    prm = dict(params["rehab24"])

    def pick(flag, key):
        if flag is None:
            return prm[key]
        return flag if flag == "all" else [t.strip() for t in flag.split(",") if t.strip()]

    models = pose_models.selected(prm) if args.models is None else list(pick(args.models, "models"))
    for m in models:
        pose_models.get(m)  # an unknown name stops here
    seg = rehab24.read_segmentation(args.data / "Segmentation.csv")
    exercises, subjects, cameras = rehab24.normalize(
        pick(args.exercises, "exercises"), pick(args.subjects, "subjects"),
        pick(args.cameras, "cameras"), seg)
    not_elevation = [e for e in exercises if e not in rehab24.ELEVATION]
    if not_elevation:
        sys.exit(f"exercise(s) {not_elevation} are not arm elevation; ArcTrac measures only "
                 f"{sorted(rehab24.ELEVATION)} (arm abduction)")
    prm |= {"models": models, "exercises": exercises, "subjects": subjects, "cameras": cameras}
    prm.pop("yolo", None)  # folded into prm["models"] (every model, in report order)
    prm.pop("movenet", None)

    clips = rehab24.clips(args.data, seg, exercises, subjects, cameras)
    if gone := rehab24.missing_videos(clips):
        sys.exit(f"{len(gone)} video(s) missing, e.g. {gone[0]}: run make data-pull")
    absent = [str(uco.pose_file(args.poses, m, c)) for m in models for c in clips
              if not uco.pose_file(args.poses, m, c).is_file()]
    if absent:
        sys.exit(f"{len(absent)} landmark file(s) missing, e.g. {absent[0]}; run "
                 "rehab24_poses.py for each model with the same selection first")

    step = uco.sample_step(rehab24.FPS, float(prm["target_fps"]))
    want = expected_stamps(models)
    p3d_cache, rows, reps = {}, [], []
    for clip in clips:
        if clip.video_id not in p3d_cache:
            p3d_cache[clip.video_id] = rehab24.load_p3d(clip.p3d) if clip.p3d.is_file() else None
        p3d = p3d_cache[clip.video_id]
        if p3d is None:
            print(f"{clip.name}: no 3-D joints; skipped", flush=True)
            continue
        p2d = rehab24.load_p2d(clip.p2d) if clip.p2d.is_file() else None
        truth = Truth(np.arange(0, len(p3d), step), p3d, p2d, clip.rec.reps, clip.side)
        gt = gt_fields(truth)
        for m in models:
            cache = uco.load_pose(uco.pose_file(args.poses, m, clip))
            if (abs(cache["fps"] - rehab24.FPS) > 0.01
                    or float(cache["target_fps"]) != float(prm["target_fps"])):
                sys.exit(f"{clip.name} ({m}): cached at {cache['target_fps']} fps from a "
                         f"{cache['fps']} fps video; params want {prm['target_fps']} fps from "
                         f"{rehab24.FPS}; rerun rehab24_poses.py")
            made = {k: str(cache.get(k)) for k in want[m]}
            if made != want[m]:
                diff = "; ".join(f"{k} {made[k][:12]} (this checkout: {want[m][k][:12]})"
                                 for k in want[m] if made[k] != want[m][k])
                sys.exit(f"{clip.name} ({m}): cached with {diff}; rerun rehab24_poses.py")
            if len(cache["frame"]) and not np.array_equal(
                    cache["frame"][: len(truth.frames)], truth.frames[: len(cache["frame"])]):
                sys.exit(f"{clip.name} ({m}): the cache's sampled frames do not match the "
                         "truth grid; rerun rehab24_poses.py")
            cr, rr = score_video(clip, m, cache, truth, gt, prm)
            rows += cr
            reps += rr
        if (perfect := score_perfect(clip, truth, gt)) is not None:
            rows.append(perfect[0])
            reps += perfect[1]
        print(f"scored {clip.name}", flush=True)
    rows.sort(key=sort_key(models))
    reps.sort(key=sort_key(models))

    n_boot, seed = int(prm["bootstrap"]), int(prm["seed"])
    agg_rows = aggregate(rows, SPECS, n_boot, seed) + aggregate(reps, REP_SPECS, n_boot, seed)
    agg_rows.sort(key=lambda r: ([*models, PERFECT].index(r["model"]),
                                 SOURCES.index(r["source"]), r["view"], r["metric"]))
    agg = {(r["model"], r["source"], r["view"], r["metric"]): r for r in agg_rows}
    faults = fault_table(reps)
    head = {"subjects": len(subjects)} | headline(agg, faults, models, reps)
    prov = provenance(models, args.poses, args.data, want)

    write_csv(args.out / "per_clip.csv", rows, COLUMNS)
    write_csv(args.out / "per_rep.csv", reps, REP_COLUMNS)
    write_csv(args.out / "aggregate.csv", agg_rows, AGG_COLUMNS)
    write_csv(args.out / "faults.csv", faults, FAULT_COLUMNS)
    args.metrics.parent.mkdir(parents=True, exist_ok=True)
    args.metrics.write_text(json.dumps(head, indent=2) + "\n", encoding="utf-8", newline="\n")
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(rehab24_report.render(
        rows=rows, reps=reps, agg=agg, faults=faults, head=head, prov=prov, prm=prm,
        models=models, clips=clips), encoding="utf-8", newline="\n")
    print(f"wrote {args.out / 'per_clip.csv'} ({len(rows)} rows), per_rep.csv ({len(reps)} rows), "
          f"aggregate.csv, faults.csv, {args.metrics}, {args.report}")

    wb = params.get("wandb") or {}
    if args.wandb or wb.get("enabled"):
        config = {"params": {"rehab24": prm, "wandb": wb}, "provenance": prov}
        log_wandb(wb.get("project", "arctrac-cv-eval"), wb.get("entity"), config, head,
                  {"aggregate": (agg_rows, AGG_COLUMNS), "per_clip": (rows, COLUMNS),
                   "per_rep": (reps, REP_COLUMNS), "faults": (faults, FAULT_COLUMNS)}, models)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
