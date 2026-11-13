"""Markdown report of the UCO evaluation (docs/cv/eval_uco.md), from the per-video
rows and subject-bootstrap aggregates of uco_eval.py. Numbers only: no frames.

Aggregates are keyed (model, source, side_mode, exercise, view, metric); the
helpers below take the first five as one `key` tuple."""

import math
from collections import Counter

import numpy as np

from app import analysis
from eval import metrics, pose_models, uco, uco_gate

VIEWS = (*uco.VIEWS, "all")
ARM = {"as_is": "as-is", "forced": "forced"}  # side_mode -> table label
NAMES = {"perfect": "perfect keypoints (marker upper arm)"}
CHECKS = ("trunk_lean", "shoulder_hiking", "bent_elbow", "uneven_reps", "fast_lowering")
FAMILY = {"mediapipe": "MediaPipe", "yolo": "YOLO26-pose", "movenet": "MoveNet"}


def family(model: str) -> str | None:
    spec = pose_models.MODELS.get(model)
    return spec.family if spec else None


def sources(model: str) -> tuple[str, ...]:
    """Angle sources a model has rows for: world only for MediaPipe."""
    spec = pose_models.MODELS.get(model)
    return spec.sources if spec else ("image",)


def _missing(v) -> bool:
    return (v is None or (isinstance(v, str) and not v)
            or (isinstance(v, float | np.floating) and math.isnan(v)))


def deg(agg, key, metric, ci=True, signed=True) -> str:
    c = agg.get((*key, metric))
    if c is None:
        return "–"
    f = "{:+.1f}" if signed else "{:.1f}"
    out = f.format(c["value"])
    if ci and not _missing(c.get("ci_low")):
        out += f" [{f.format(c['ci_low'])}, {f.format(c['ci_high'])}]"
    return out


def rate(agg, key, metric, ci=True) -> str:
    c = agg.get((*key, metric))
    if c is None:
        return "–"
    hits = round(c["value"] * c["videos"])
    out = f"{hits}/{c['videos']}"
    if ci and not _missing(c.get("ci_low")):
        out += f" ({100 * c['value']:.0f}% [{100 * c['ci_low']:.0f}–{100 * c['ci_high']:.0f}])"
    return out


def num(agg, key, metric, f="{:.1f}") -> str:
    c = agg.get((*key, metric))
    return "–" if c is None else f.format(c["value"])


def cpu_ms(speed, model, which="model") -> str:
    """A model's median CPU ms per sampled frame from uco_speed.py's benchmark."""
    v = (((speed or {}).get("models") or {}).get(model) or {}).get(f"{which}_ms_per_frame")
    return "–" if v is None else f"{v:.1f}"


def speed_text(speed) -> str:
    if not (speed or {}).get("models"):
        return ("No CPU speed: metrics/uco_speed.json is missing (run "
                "`services/cv-pipeline/eval/uco_speed.py`).")
    return (f"CPU ms/frame: median over {len(speed.get('videos', []))} videos of one volunteer "
            f"(`metrics/uco_speed.json`), {speed.get('cpu', '?')}, one process with one "
            "inference thread, the models run back to back. *Model* is the time inside the pose "
            "model per sampled frame, measured the same way for every model (its own pre- and "
            "post-processing included); *total* adds video decoding and each model's per-video "
            "set-up (MediaPipe builds and closes its landmarker for every video, as the service "
            "does). The extraction timings in per_clip.csv come from separate sessions with "
            "several processes sharing the CPU and do not compare models.")


def deg_n(agg, key, metric) -> str:
    """deg() plus the number of videos behind it."""
    c = agg.get((*key, metric))
    return "–" if c is None else f"{deg(agg, key, metric)}, {c['videos']} videos"


def frac(agg, key, metric) -> str:
    """A share as 0.xx [95% CI]."""
    c = agg.get((*key, metric))
    if c is None:
        return "–"
    out = f"{c['value']:.2f}"
    if not _missing(c.get("ci_low")):
        out += f" [{c['ci_low']:.2f}, {c['ci_high']:.2f}]"
    return out


def arrow(before: str, after: str) -> str:
    """as-is → forced, or one dash when neither exists."""
    return "–" if before == after == "–" else f"{before} → {after}"


def table(header: list[str], rows: list[list[str]]) -> list[str]:
    return ["| " + " | ".join(header) + " |", "|" + "---|" * len(header),
            *("| " + " | ".join(r) + " |" for r in rows), ""]


def short(h: str | None) -> str:
    return f"`{h[:12]}…`" if h else "unknown"


def _median(values) -> float | None:
    v = [float(x) for x in values if not _missing(x)]
    return float(np.median(v)) if v else None


def selection_text(prm, all_subjects, clips, finetune=None) -> list[str]:
    """The selection line; with `finetune`, also the fine-tuned model's smaller one."""
    subj = prm["subjects"]
    who = (f"all {len(all_subjects)} subjects" if list(subj) == list(all_subjects)
           else f"subjects {', '.join(subj)} ({len(subj)} of {len(all_subjects)})")
    ex = ", ".join(f"{e} ({uco.EXERCISES[e][0].replace('_', ' ')}, {uco.EXERCISES[e][1]} arm)"
                   for e in prm["exercises"])
    cams = ", ".join(str(c) for c in prm["cameras"])
    tuned = ""
    if finetune:
        n = sum(c.subject in set(finetune["unseen"]) for c in clips)
        tuned = (f"; the fine-tuned {finetune['model']}: subjects "
                 f"{subject_ranges(finetune['unseen'])} only, {n} videos")
    return [f"- Selection: exercises {ex}; {who}; cameras {cams}: {len(clips)} videos per model"
            + tuned]


def render(*, rows, agg, head, prov, prm, models, all_subjects, clips, speed=None,
           gate=None, finetune=None) -> str:
    """The report. models: the pretrained models, the only ones in every table but one.
    finetune: the fine-tuned model scored on the subjects it never saw (uco_eval's
    finetune_plan plus "agg", its and its base's aggregate on those subjects, and "gate",
    per model the gate outcome at production's threshold), shown in its own section."""
    flexion = any(uco.EXERCISES[e][0] == "flexion" for e in prm["exercises"])
    fx = "flexion" if {"09", "13"} <= set(prm["exercises"]) else next(
        (e for e in prm["exercises"] if uco.EXERCISES[e][0] == "flexion"), None)
    subset = list(prm["subjects"]) != list(all_subjects)
    few = len(prm["subjects"]) < metrics.MIN_CI_SUBJECTS
    clip_keys = {(r["subject"], r["exercise"]) for r in rows}
    with_3d = {(r["subject"], r["exercise"]) for r in rows if not _missing(r.get("p3d_rows"))}
    cam_rows = {(r["subject"], r["exercise"], r["camera"]): r for r in rows}
    hand = sum(int(r.get("p2d_hand_rows") or 0) for r in cam_rows.values())
    p2d_rows = sum(int(r.get("p2d_rows") or 0) for r in cam_rows.values())
    per_clip = {(r["subject"], r["exercise"]): r for r in rows}  # clip-level fields
    no3d = sum(int(r.get("p3d_missing_rows") or 0) for r in per_clip.values())
    mediapipe = [m for m in models if family(m) == "mediapipe"]
    others = [m for m in models if family(m) != "mediapipe"]
    shas = "; ".join(
        f"{pose_models.FAMILIES[f]} "
        + ", ".join(f"{m} {short(prov['model_sha256'].get(m))}" for m in models if family(m) == f)
        for f in pose_models.FAMILIES if any(family(m) == f for m in models))
    runtimes = ", ".join(f"{k} {v}" for k, v in (prov.get("runtimes") or {}).items())
    version = prov["model_versions"].get(f"{mediapipe[0]}/image", "?") if mediapipe else None
    other_families = _and(list(dict.fromkeys(FAMILY[family(m)] for m in others))) if others \
        else ""
    # The gate check's section (only with comparison models and profile flexion videos):
    # other sections point to it only when it is there.
    gate_shown = bool(flexion and fx and others and gate
                      and any(m in gate["models"] for m in models))
    # The fine-tuned model's section: only beside its base, on flexion videos.
    ft_shown = bool(flexion and fx and finetune and finetune["base"] in models
                    and any(k[0] == finetune["model"] for k in finetune["agg"]))
    ft_title = (f"Test subjects {subject_ranges(finetune['unseen'])}: every model and the "
                f"fine-tuned {finetune['base']}") if ft_shown else ""
    if others and mediapipe:
        models_text = (
            "Pretrained pose models, run through ArcTrac's unchanged CV code (`app/pose.py` → "
            "`app/analysis.py`, including the movement checks) and scored against motion capture "
            "and the UCOPhyRehab++ repetition labels: MediaPipe Pose Landmarker, ArcTrac's model, "
            f"and for comparison {other_families}, which run inside the same `app/pose.py` with "
            "only its landmarker swapped (`eval/coco_pose.py`).")
    elif others:
        models_text = (
            f"Pretrained {other_families} models, run through ArcTrac's unchanged CV code "
            "(`app/pose.py` with its MediaPipe landmarker swapped for them, `eval/coco_pose.py`, "
            "→ `app/analysis.py`, including the movement checks) and scored against motion "
            "capture and the UCOPhyRehab++ repetition labels. ArcTrac's own model, MediaPipe, "
            "is not in this run.")
    else:
        models_text = (
            "Pretrained MediaPipe Pose Landmarker models, run through ArcTrac's unchanged CV code "
            "(`app/pose.py` → `app/analysis.py`, including the movement checks), scored against "
            "motion capture and the UCOPhyRehab++ repetition labels.")

    out = [
        "# Pose-model evaluation on UCO Physical Rehabilitation",
        "",
        models_text + " Nothing is trained or fine-tuned"
        + (f" except the model in *{ft_title}*, scored only on subjects it never saw"
           if ft_shown else "")
        + ("; only *The gate and each model's confidence* tries visibility thresholds other "
           f"than ArcTrac's {analysis.MIN_VISIBILITY:g}" if gate_shown else "")
        + ". Generated by `services/cv-pipeline/eval/uco_eval.py` (`make eval-cv`); do not "
        "edit by hand.",
        "",
        *selection_text(prm, all_subjects, clips, finetune if ft_shown else None),
        f"- Data: `data/raw/uco-phyrehab.dvc` md5 `{prov.get('data_md5')}`; "
        f"{len(with_3d)} of {len(clip_keys)} clips have 3-D ground truth",
        f"- Repetition labels: UCOPhyRehab++ `ucophyrehab2_data.jsonl` (CC BY 4.0, Zenodo "
        f"10.5281/zenodo.17935737) md5 `{prov.get('labels_md5')}`",
        f"- Models (sha256 of each file): {shas}",
        finetune_provenance(finetune) if ft_shown else None,
        f"- Libraries: mediapipe {prov.get('mediapipe')}, opencv-contrib-python "
        f"{prov.get('opencv')}, numpy {prov.get('numpy')}, Python {prov.get('python')} on "
        f"{prov.get('machine')}"
        + (f"; comparison runtimes {runtimes} through `eval/coco_pose.py` sha256 "
           f"{short(prov.get('adapter_sha256'))}" if runtimes else ""),
        (f"- ArcTrac version (`app/main.py` MODEL_VERSION): `{version}` and the same per "
         "MediaPipe model and angle source; the service default is "
         f"`{prov.get('model_version_default')}`" if mediapipe else None),
        f"- Code: git `{prov.get('git')}`",
        f"- Parameters: target_fps {prm['target_fps']}, lag {prm['lag']} (fixed; the scan "
        f"{prm['lag_scan'][0]}–{prm['lag_scan'][1]} is a sensitivity check only), min keypoint "
        f"frames {prm['min_keypoint_frames']}, {prm['bootstrap']} subject resamples (seed "
        f"{prm['seed']}; no interval for a group of fewer than {metrics.MIN_CI_SUBJECTS} "
        "subjects), quality gate `quality_score >= 0.6`",
        "",
    ]
    if subset:
        out += [f"> **Subset run.** {len(prm['subjects'])} of {len(all_subjects)} subjects: the "
                "numbers check the pipeline end to end and are indicative only; "
                + ("too few people for confidence intervals, so none are given"
                   if few else "confidence intervals are wide")
                + ". `make eval-cv` scores everyone.", ""]

    if flexion and fx:
        if mediapipe:
            out += headline_section(agg, head, mediapipe, fx, speed)
        if others:
            out += comparison_section(agg, models, fx, speed, gate_shown)
            if gate_shown:
                out += gate_section(gate, models)
        if ft_shown:
            out += finetune_section(finetune, fx, ft_title, gate_shown)

    out += ["## What is compared", ""]
    if flexion:
        out += ground_truth_section(rows, mediapipe, per_clip)
    censored = sum(int(r.get("gt_censored_reps") or 0) for r in per_clip.values())
    no_top = sum(1 for r in per_clip.values() if r["movement"] == "flexion"
                 and not _missing(r.get("p3d_rows")) and r.get("gt_reps")
                 and _missing(r.get("gt_forearm_peak")))
    out += [
        f"**Alignment and exclusions.** Annotation row i belongs to video frame i + {prm['lag']} "
        "(every annotation file is exactly 5 lines shorter than its video). Rows written as "
        f"integers were labelled by hand and differ ~5 px from the projection: {hand} of "
        f"{p2d_rows} 2-D rows here, all left out of 2-D metrics. Rows written as `0` have no "
        f"3-D value ({no3d} rows) and are left out of 3-D metrics. Where such a gap (≥ 5 rows) "
        "borders a repetition's top, that repetition is left out of both ground-truth peaks "
        f"({censored} repetitions here; {no_top} clip(s) had no observed top and get no peak "
        "error); a clip that keeps some repetitions takes its peak from those, which can read "
        f"low. Videos with fewer than {prm['min_keypoint_frames']} usable 2-D rows get no "
        "keypoint metrics; videos without annotation files count only for tracking, the gate, "
        "side and runtime.",
        "",
    ]
    if flexion and fx:
        out += [
            "**Camera views.** Cams 0–2 share one horizontal angle (15, 180 and 100 cm high) and "
            "face the exercised arm: they are near-profile (*side-on*) views of flexion, the "
            "view ArcTrac asks patients to film from, and the cameras most square-on to the "
            "elbow and wrist paths. Cam3 and cam4 stand about 45° either side: for the left arm "
            "(09) cam3 is *front-oblique* and cam4 *rear-oblique* (it films the subject from "
            "behind); for the right arm (13) the reverse.",
            "",
            "**Perfect keypoints** run the same arm-vs-vertical code on UCO's own 2-D points, so "
            "their error is the camera view's cost for that UCO segment only. It depends on the "
            "segment: the marker upper arm sweeps a plane tilted ~20° from the elbow path, "
            "towards the rear-oblique camera, so that camera looks best for it, while the "
            "forearm costs a few degrees on every camera. ArcTrac's joint-centre arm is "
            "neither, so these rows are not the camera's share of ArcTrac's error, nor a "
            "ranking of views.",
            "",
        ]
        out += by_view_section(agg, models, fx)
        out += per_frame_section(agg, models, fx)
    out += keypoint_section(agg, models, prm, rows)
    if flexion and fx:
        out += per_camera_section(agg, mediapipe or models, prm, rows,
                                  others if mediapipe else ())
        out += movement_section(rows, models, per_clip)
        out += stability_section(rows, models)
    out += lag_section(rows, mediapipe or models, prm, others if mediapipe else ())
    out += [
        "## Limits",
        "",
        "- Healthy volunteers, seated, in one lab with fixed 1280×720 cameras: not post-surgery "
        "patients filming on phones at home (portrait video, other lighting and distances).",
        "- UCO volunteers raise **both** arms in 09/13; ArcTrac's patients exercise one. As-is "
        "side, gate and rep numbers therefore mostly measure which arm ArcTrac picks; the "
        "forced numbers measure the prescribed arm"
        + (". For MoveNet the gate also fails on many forced-arm videos, mostly because its "
           "elbow confidence falls below the visibility threshold chosen for MediaPipe on too "
           "many frames" + (" (*The gate and each model's confidence*)" if gate_shown else "")
           + "." if any(family(m) == "movenet" for m in models) else "."),
        "- No hip or trunk marker: ArcTrac's trunk-referenced angle is compared with the arm "
        "against straight down, so trunk lean mixes into its error.",
        "- *Arm vs straight down* uses the camera's down axis, not gravity (cam0 is pitched up "
        "~18°, cam1 down ~10°), and MediaPipe's world coordinates follow the camera, so "
        "world-mode arm-vs-vertical numbers, including the per-camera cells in aggregate.csv and "
        "W&B, carry a per-camera pitch bias. Image +y is within ~5° of gravity.",
        "- The ground truth is a bracket, not a peak: the shoulder is a skin marker off the "
        "joint centre (marker = lower bound) and subjects bend the elbow at the top (forearm = "
        "upper bound).",
        "- Flexion only for angles: UCO has no abduction or scaption, and external rotation "
        "(11/15) has no ArcTrac angle yet (only tracking and keypoints are scored for it). "
        "UCO's 3-D frame is mirrored (left-handed), so a signed rotation angle must flip one axis.",
        "- No deliberate faults: the movement checks can only be tested for false flags here.",
        f"- {len(prm['subjects'])} subjects: "
        + ("differences between models here may be chance." if few else
           "differences of a few degrees between models are often within the intervals "
           "(the peak errors of every model here overlap); the keypoint and arm-angle "
           "columns separate some models, so read each table's intervals."),
        "- Model outputs can differ slightly between machines and library versions; the "
        "versions above produced these numbers.",
        *([
            "- The comparison models are judged through ArcTrac's code as it stands: their "
            "keypoint confidence meets a visibility threshold (0.5) chosen for MediaPipe's "
            "visibility, and the movement checks' thresholds were set with MediaPipe's "
            "landmarks. Tuned for them, their gate and check numbers could change"
            + (" (*The gate and each model's confidence* tries other thresholds)"
               if gate_shown else "") + "; their keypoint accuracy would not.",
        ] if others else []),
        *([
            f"- *{ft_title}* is one training run, scored on "
            f"{len(finetune['unseen'])} subjects: part of any keypoint gain is UCO's marker "
            "convention (the shoulder marker sits off the joint), the unmarked arm's labels "
            f"come partly from {finetune['base']} itself, and training is not bit-reproducible, "
            "so a retrain moves its numbers. Its numbers do not compare with the all-subject "
            "tables.",
        ] if ft_shown else []),
        "",
        "## Reproduce",
        "",
        "```bash",
        "make data-pull     # UCO videos (private bucket), model files, ++ labels (missing model",
        "                   # files or labels: docs/DATA_VERSIONING.md, dvc update)",
        *([f"make finetune-yolo # fine-tunes {finetune['base']} in a Vertex AI job and records it",
           "                   # (dvc commit uco-finetune, a frozen stage); only to retrain:",
           "                   # make eval-cv pulls the weights (the run: its own section)"]
          if ft_shown else []),
        "make eval-cv       # dvc repro uco-eval: landmarks per model, then this report",
        "# quick look on 3 subjects, in a scratch folder (not the DVC-tracked outputs):",
        "uv run --locked --project services/cv-pipeline --extra eval \\",
        "    python services/cv-pipeline/eval/uco_poses.py --model full --subjects 0,1,2 "
        "--out /tmp/uco/poses   # or yolo26n, movenet_thunder, ...",
        "uv run --locked --project services/cv-pipeline --extra eval \\",
        "    python services/cv-pipeline/eval/uco_eval.py --models full --subjects 0,1,2 \\",
        "    --poses /tmp/uco/poses --out /tmp/uco --metrics /tmp/uco/m.json "
        "--report /tmp/uco/r.md",
        "```",
        "",
        "After a full `make eval-cv`, run `make data-push` (landmarks and CSVs: numbers only"
        + (", and the fine-tuned weights" if ft_shown else "") + ") before committing "
        "`dvc.lock` with this report and `metrics/uco_pose_eval.json`"
        + (" and `metrics/uco_finetune.json`" if ft_shown else "")
        + ", so nobody pulls a lock whose outputs are missing.",
        "",
        "Data: Aguilar-Ortega et al., UCO Physical Rehabilitation, *Sensors* 23(21):8862, 2023, "
        "doi:10.3390/s23218862 (videos on request from the authors; not redistributed). "
        "UCOPhyRehab++ labels: Zenodo 10.5281/zenodo.17935737, CC BY 4.0.",
        "",
    ]
    return "\n".join(line for line in out if line is not None)


def headline_section(agg, head, models, fx, speed) -> list[str]:
    body = []
    for m in models:
        for mode in ARM:
            key = (m, "image", mode, fx, "all")
            body.append([m, ARM[mode], str(head[m]["videos"]),
                         rate(agg, key, "gate_pass"), rate(agg, key, "reps_exact"),
                         rate(agg, key, "side_correct") if mode == "as_is" else "–",
                         num(agg, (m, "image", "as_is", fx, "all"), "pck_0_2", "{:.2f}"),
                         cpu_ms(speed, m)])
    peaks = []
    for m in models:
        for mode in ARM:
            for label, view in (("all", "all"), ("profile 0–2", "profile")):
                key = (m, "image", mode, fx, view)
                peaks.append([m, ARM[mode], label, deg(agg, key, "peak_error_marker"),
                              deg(agg, key, "peak_error_forearm"),
                              rate(agg, key, "peak_in_bracket")])
    return [
        "## Headline: ArcTrac as deployed (image angles), shoulder flexion",
        "",
        "UCO volunteers raise **both** arms; ArcTrac's patients exercise one. Every ArcTrac "
        "number is therefore given twice: *as-is*, with ArcTrac picking the arm itself (the one "
        "with the larger range of angles), as in production; and *forced*, measuring the "
        "prescribed (marked) arm: the other arm's elbow is hidden from the unchanged "
        "`app/analysis.analyze`, so it cannot be picked. On this dataset the as-is gate, rep "
        "and side numbers mostly measure the arm picker.",
        "",
        *table(["Model", "Arm", "Videos", "Gate pass", "Reps exact", "Side correct", "PCK@0.2",
                "CPU ms/frame, model"], body),
        "Rates count all videos, including ones the gate would send back for a retake. PCK@0.2 "
        "(2-D keypoints of the marked arm, below) and speed do not depend on the arm. "
        + speed_text(speed),
        "",
        "**Peak angle**: ArcTrac's `peak_angle_deg` minus each ground-truth bound, median over "
        "videos in degrees [95% CI]. The true peak lies between the bounds (*What is compared*, "
        "below), so a "
        "peak is consistent with it when its error is ≥ 0 against the marker and ≤ 0 against "
        "the forearm (*within bounds*). The profile cams 0–2 are the side-on views ArcTrac asks "
        "patients to film flexion from.",
        "",
        *table(["Model", "Arm", "Cameras", "vs marker (lower bound)", "vs forearm (upper bound)",
                "Within bounds"], peaks),
    ]


def comparison_section(agg, models, fx, speed, gate_shown=False) -> list[str]:
    """One row per model: keypoint accuracy and speed on every video, and ArcTrac's
    outputs on the marked arm (forced) from the profile cams 0-2, i.e. one arm filmed
    side-on, as patients are asked to film. gate_shown: the gate check's section follows,
    so the text points to it."""
    body = []
    for m in models:
        spec = pose_models.MODELS[m]
        every = (m, "image", "as_is", fx, "all")
        side_on = (m, "image", "forced", fx, "profile")
        body.append([
            m, FAMILY[spec.family], f"{spec.size / 1e6:.1f}", frac(agg, every, "pck_0_2"),
            "/".join(num(agg, every, f"kp_median_px_{j}", "{:.0f}") for j in uco.JOINTS),
            deg(agg, every, "kp_angle_mae_all", signed=False),
            deg(agg, side_on, "peak_error_marker"), deg(agg, side_on, "peak_error_forearm"),
            rate(agg, side_on, "peak_in_bracket", ci=False),
            num(agg, (m, "image", "as_is", fx, "profile"), "tracked_share", "{:.2f}"),
            rate(agg, side_on, "gate_pass", ci=False), rate(agg, side_on, "reps_exact", ci=False),
            cpu_ms(speed, m), cpu_ms(speed, m, "total")])
    present = list(dict.fromkeys(pose_models.MODELS[m].family for m in models))
    compared = [f for f in present if f != "mediapipe"]
    described = {"yolo": "YOLO26-pose (Ultralytics' newest YOLO)",
                 "movenet": "MoveNet single-pose (Google)"}
    how = {"yolo": "YOLO26 with Ultralytics' defaults (640-pixel input, people with box "
                   "confidence ≥ 0.25; the most confident one), each frame on its own",
           "movenet": "MoveNet with the video loop of Google's tutorial, a square crop that "
                      "follows the body from frame to frame (a frame has a person when a "
                      "shoulder and a hip score above 0.2)"}
    licence = {"yolo": "YOLO26 (code and weights) is AGPL-3.0: fine for this evaluation, but "
                       "serving it from ArcTrac would mean releasing the service under the AGPL "
                       "or buying an Ultralytics licence",
               "movenet": "MoveNet is Apache-2.0, like MediaPipe"}
    return [
        "## Model comparison: " + _and([FAMILY[f] for f in present]),
        "",
        "ArcTrac runs MediaPipe Pose Landmarker. For comparison the same videos also go through "
        + _and([described[f] for f in compared]) + ", inside ArcTrac's unchanged "
        "`app/pose.py` with only the landmarker swapped (`eval/coco_pose.py`): the same "
        "frames, then the same angle code, quality gate, rep counter and movement checks. "
        "Every model runs on the CPU with one inference thread per process.",
        "",
        *table(["Model", "Family", "File MB", "PCK@0.2 [95% CI]", "Median px S/E/W",
                "Arm angle error, °", "Peak error vs marker", "Peak error vs forearm",
                "Within bounds", "Marked arm tracked", "Gate pass", "Reps exact",
                "CPU ms/frame, model", "CPU ms/frame, total"],
               body),
        "PCK, pixel and arm-angle errors use every flexion video with projected 2-D "
        "annotations and every frame in which the model found a person, whatever confidence it "
        "gave the joints; *arm angle error* is the median over videos of the mean absolute "
        "difference between the model's 2-D upper arm and UCO's, both against image-down in "
        "the same picture: no camera-view or reference difference, so the most direct angle "
        "accuracy here (the shoulder marker's offset from the joint is still in it). The other "
        "columns are ArcTrac's outputs on the marked arm (forced) from the profile cams 0–2, "
        "one arm filmed side-on as patients are asked to: peak errors as median [95% CI] "
        "against each ground-truth bound (*What is compared*, below), within bounds, the share "
        "of frames with the marked arm's shoulder, elbow and hip visible, the gate and exact "
        "rep counts. " + speed_text(speed),
        "",
        "- The comparison models predict the 17 COCO keypoints, placed at MediaPipe's "
        "indices. Each model's own keypoint confidence stands in for MediaPipe's visibility "
        "against ArcTrac's unchanged threshold of 0.5, chosen for MediaPipe: a model whose "
        "confidences run lower loses more frames to it (*marked arm tracked*). That costs "
        "gate passes, and its peak, within-bounds and rep columns rest only on the frames it is "
        "confident on, but the keypoint columns use every frame with a person. The confidences "
        "also differ in how far they drop for an elbow hidden behind the body"
        + (" (*The gate and each model's confidence*, below)" if gate_shown else "")
        + ", so as-is arm choice, the gate and the movement checks do not see the same "
        "\"visible\" joints across models: compare models on the forced peak, within-bounds "
        "and rep columns and the keypoint columns"
        + (", and read the gate column with that section." if gate_shown else "."),
        "- They have no 3-D world landmarks, so they are scored on image angles only, "
        "ArcTrac's production setting; world rows below are MediaPipe's.",
        "- How each runs, as its authors ship it: " + "; ".join(how[f] for f in compared)
        + ". MediaPipe, in VIDEO mode, follows the person and runs its detector only when it "
        "loses them.",
        "- Licences: MediaPipe is Apache-2.0. " + "; ".join(licence[f] for f in compared) + ".",
        "",
    ]


def subject_ranges(ids: list[str]) -> str:
    """["0", "1", "2", "5"] -> "0–2, 5"."""
    nums, parts = sorted(int(s) for s in ids), []
    for n in nums:
        if parts and n == parts[-1][1] + 1:
            parts[-1][1] = n
        else:
            parts.append([n, n])
    return ", ".join(str(a) if a == b else f"{a}–{b}" for a, b in parts)


def gate_section(gate: dict, models: list[str]) -> list[str]:
    """Each model's confidence against the gate's two jobs (eval/uco_gate.py): the elbow
    scores of the near and the far arm and how well they separate, the gate on each arm
    as the visibility threshold is raised and lowered, and a lower threshold chosen on
    half the subjects and tested on the other half."""
    setup, per = gate["setup"], gate["models"]
    shown = [m for m in models if m in per]
    if not shown:
        return []
    steps, base = setup["thresholds"], setup["production"]

    def two(v) -> str:
        return "–" if v is None else f"{v:.2f}"

    sweep = []
    for m in shown:
        e, passes = per[m], per[m]["gate_passes"]
        med = e["elbow_score_median"]
        sweep.append([m, f"{two(med['near'])} / {two(med['far'])}",
                      two(e["elbow_auc_near_vs_far"]),
                      *[f"{passes[uco_gate.key(t)]['near']} / {passes[uco_gate.key(t)]['far']}"
                        for t in steps]])
    out = [
        "### The gate and each model's confidence",
        "",
        "ArcTrac's gate asks for a retake when the measured arm's shoulder, elbow or hip "
        f"scores below the visibility threshold ({base:g}, chosen for MediaPipe) on more than "
        f"{1 - analysis.MIN_TRACKED_SHARE:.0%} of the frames. It has two jobs: pass the arm "
        "the patient was asked to film, and stop one hidden behind the body, as in a "
        "recording from the wrong side. The profile cams 0–2 face the exercised arm, so the "
        "marked arm is the *near* one and the other arm, behind the body, the *far* one. UCO "
        "volunteers raise both arms, so the far arm stands in for a patient who filmed the "
        f"wrong side. Each arm of the {per[shown[0]]['videos']} profile videos per model goes "
        "through ArcTrac's unchanged code with the other arm's elbow hidden, as for the "
        "*forced* rows (the near arm is the *forced* arm of the tables above), at each "
        "threshold of the sweep. Only the elbow is shown: from the side every model scores "
        "the far shoulder and hip above 0.5 on nearly every frame, so the elbow decides "
        "whether the gate notices the far arm. *Elbow score*: the model's confidence for "
        "each elbow on every frame with a person. *AUC*: over all those frames, the chance "
        "that the near elbow scores above the far one (0.5 = chance, 1 = always); the gate "
        "judges each video by its share of frames, so the AUC is a guide, not the gate's "
        "result.",
        "",
        *table(["Model", "Elbow score, near / far (median)", "AUC, near vs far",
                *[("Gate pass, near / far, at " if i == 0 else "at ") + f"{t:g}"
                  + (" (ArcTrac)" if t == base else "") for i, t in enumerate(steps)]], sweep),
    ]
    tune, test = setup["tune_subjects"], setup["test_subjects"]
    held = [m for m in shown if per[m].get("held_out")]
    if not (tune and test and held):
        return out
    rows, n_test = [], None
    for m in held:
        h = per[m]["held_out"]
        t = h["threshold"]
        before = h["test"][uco_gate.key(base)]
        after = h["test"].get(uco_gate.key(t)) if t is not None and t != base else None
        n_test = before["videos"]

        def cell(show, before=before, after=after) -> str:
            return show(before) if after is None else arrow(show(before), show(after))

        rows.append([
            m, f"none reaches {setup['target_pass']:.0%}" if t is None else f"{t:g}",
            cell(lambda o: f"{o['near_pass']}/{o['videos']}"),
            cell(lambda o: f"{o['far_pass']}/{o['videos']}"),
            cell(lambda o: "–" if o["peak_error_vs_marker_median_deg"] is None
                 else f"{o['peak_error_vs_marker_median_deg']:+.1f}"),
            cell(lambda o: f"{o['peak_in_bracket']}/{o['bracket_videos']}"),
            cell(lambda o: f"{o['reps_exact']}/{o['reps_videos']}")])
    out += [
        "A threshold chosen and judged on the same videos flatters it, so each model's lowered "
        f"threshold is chosen on subjects {subject_ranges(tune)} only, as the highest of the "
        f"sweep, at most {base:g}, at which the gate passes at least "
        f"{setup['target_pass']:.0%} of their near-arm videos (so it is always one of the "
        f"columns above), and tested on subjects {subject_ranges(test)} ({n_test} videos per "
        f"arm): at {base:g} → at the chosen threshold, counted as in the comparison table "
        "(every video, whether the gate passes it or not). These are the test subjects only, "
        "so their numbers differ from the comparison table's, which counts every subject: "
        "compare within a row.",
        "",
        *table(["Model", f"Threshold (subjects {subject_ranges(tune)})", "Gate pass, near arm",
                "Gate pass, far arm", "Peak error vs marker", "Within bounds", "Reps exact"],
               rows),
        "- Read both arms together. If a model scores the elbow in view high and the hidden "
        "one low, a threshold can do both jobs: raised, it stops more far arms while the near "
        "ones still pass. If it scores the elbow in view low too, the threshold must drop for "
        "the near arm to pass, and there most hidden elbows clear it as well: the gate then "
        "stops asking for a retake for most hidden arms, and no threshold does both jobs.",
        "- A lower threshold also keeps frames near the top of the movement that a model "
        "scored low, so its peak can rise: against the marker (the lower bound) that reads as "
        "a larger error, against the forearm as a smaller one; *within bounds* counts the "
        "peaks between the two.",
        "- The far arm is a stand-in. In UCO it rises with the near arm, so it is behind the "
        "body at rest and partly behind the near arm when raised, and its angles stay close "
        "to the near arm's. In a real wrong-side recording the near arm rests while the "
        "raised far arm comes forward of the body, where a model may see it, so such a "
        "recording could pass the gate more often than this far arm does. The check shows "
        "whether the gate notices an arm hidden behind the body, not how a real wrong-side "
        "recording would read; UCO has none.",
        f"- ArcTrac's threshold is {base:g} in every other table of this report.",
        "",
    ]
    return out


def device_name(device) -> str | None:
    """A training device as Ultralytics names it ("mps", "cpu" or a CUDA index), in words."""
    if device is None:
        return None
    d = str(device)
    named = {"mps": "Apple-silicon GPU", "cpu": "CPU"}
    return named.get(d) or (f"CUDA GPU {d}" if d.replace(",", "").isdigit() else d)


def trained_where(t: dict) -> str:
    """Where the fine-tuned model was trained (uco_eval.training_facts), in words."""
    if t.get("vertex_ai"):
        place = "on Google Cloud Vertex AI"
        parts = [t.get("region"), t.get("machine"),
                 t.get("accelerator") or device_name(t.get("device"))]
    else:
        place = f"on {t['machine']}" if t.get("machine") else "on an unrecorded machine"
        parts = [device_name(t.get("device"))]
    parts = [x for x in parts if x]
    return place + (f" ({', '.join(parts)})" if parts else "")


def finetune_provenance(ft: dict) -> str:
    """The provenance line of the fine-tuned weights."""
    t = ft["trained"]
    epochs = f", {t['epochs']} epochs" if t.get("epochs") is not None else ""
    return (f"- Fine-tuned model {ft['model']}: `{ft['weights']}` sha256 {short(ft['sha256'])}, "
            f"{ft['base']} ({short(ft.get('base_sha256'))}) fine-tuned on subjects "
            f"{subject_ranges(t.get('train_subjects') or [])} (checked on "
            f"{subject_ranges(t.get('val_subjects') or [])}){epochs} {trained_where(t)}, code "
            f"git `{t.get('git', 'unknown')}` (`metrics/uco_finetune.json`)")


def finetune_section(ft: dict, fx: str, title: str, gate_shown: bool = False) -> list[str]:
    """Every model (ft["models"], the fine-tuned one last; default its base and it) on
    the subjects the fine-tuned model never saw, one row each: cells of the Model
    comparison from their own aggregate on those subjects (ft["agg"]), and ArcTrac's gate
    at production's threshold on both arms of the side-on videos with both elbows' scores
    (ft["gate"], per model)."""
    agg, gate, t = ft["agg"], ft["gate"], ft["trained"]
    base, model = ft["base"], ft["model"]
    compare = list(ft.get("models") or (base, model))

    def two(v) -> str:
        return "–" if v is None else f"{v:.2f}"

    body = []
    for m in compare:
        every, side_on = (m, "image", "as_is", fx, "all"), (m, "image", "forced", fx, "profile")
        g = gate.get(m) or {}
        med = g.get("elbow_score_median") or {}
        body.append([
            m, frac(agg, every, "pck_0_2"),
            "/".join(num(agg, every, f"kp_median_px_{j}", "{:.0f}") for j in uco.JOINTS),
            deg(agg, every, "kp_angle_mae_all", signed=False),
            deg(agg, side_on, "peak_error_marker"),
            rate(agg, side_on, "peak_in_bracket", ci=False),
            rate(agg, side_on, "reps_exact", ci=False),
            f"{g['near_pass']}/{g['videos']}" if g else "–",
            f"{g['far_pass']}/{g['videos']}" if g else "–",
            f"{two(med.get('near'))} / {two(med.get('far'))}",
            two(g.get("elbow_auc_near_vs_far"))])
    every = agg.get((model, "image", "as_is", fx, "all", "gate_pass"))
    side_on = (gate.get(model) or {}).get("videos", 0)
    production = f"{analysis.MIN_VISIBILITY:g}"
    epochs = f"for {t['epochs']} epochs " if t.get("epochs") is not None else ""
    pseudo = (f" where it scores at least {t['pseudo_conf']:g}"
              if t.get("pseudo_conf") is not None else "")
    hidden = (
        "on the side-on cams 0–2, where it is behind the body, its elbow and wrist were "
        "labelled not visible (`far_arm_side_on: hidden`), which teaches the model to score "
        "that elbow low: the gate's far-arm job. Its shoulder, and the whole arm on cams 3–4, "
        f"keep {base}'s own predictions."
        if t.get("far_arm_side_on") == "hidden" else
        f"it keeps {base}'s own predictions and visibility (`far_arm_side_on: pseudo`), so "
        f"its confidence, the hidden elbow's included, is learnt from {base}, not from UCO.")
    with_ci = len(ft["unseen"]) >= metrics.MIN_CI_SUBJECTS
    return [
        f"## {title}",
        "",
        f"{base} fine-tuned on UCO (`eval/uco_finetune.py`, stage uco-finetune): trained on "
        f"subjects {subject_ranges(t.get('train_subjects') or [])} and checked on "
        f"{subject_ranges(t.get('val_subjects') or [])} after every epoch (the last epoch is "
        f"kept; none is chosen on a score), {epochs}{trained_where(t)}. "
        + ("Every row counts" if len(compare) > 2 else "Both rows count")
        + f" only subjects {subject_ranges(ft['unseen'])}, which it never saw "
        f"({every['videos'] if every else 0} flexion videos per model, {side_on} of them "
        "side-on), so they differ from the Model comparison's, which counts every subject: "
        "compare within this table."
        + (" The pretrained models' rows come from the same landmark files as the Model "
           "comparison, on these subjects only." if len(compare) > 2 else "")
        + ("" if with_ci else f" {len(ft['unseen'])} subjects are too few for confidence "
           "intervals, so none are given."),
        "",
        *table(["Model", "PCK@0.2" + (" [95% CI]" if with_ci else ""), "Median px S/E/W",
                "Arm angle error, °",
                "Peak error vs marker", "Within bounds", "Reps exact",
                f"Gate pass at {production}, near arm", f"Gate pass at {production}, far arm",
                "Elbow score, near / far (median)", "AUC, near vs far"], body),
        "- The columns read as in the Model comparison: PCK, pixel and arm-angle errors on "
        "every flexion video with projected 2-D annotations, the other columns ArcTrac's "
        "outputs on the marked arm (forced) from the side-on cams 0–2. *Gate pass* is "
        f"ArcTrac's gate at its threshold {production} on the near (marked) arm, which should "
        "pass, and on the far arm behind the body, which it should stop"
        + (", as in *The gate and each model's confidence*" if gate_shown else "")
        + "; the elbow scores and their AUC are each model's confidence for the two elbows "
        "on those videos.",
        "- Labels: the marked arm's shoulder, elbow and wrist are UCO's 2-D points; the "
        f"other keypoints and the person box are {base}'s own predictions{pseudo}. UCO's "
        "shoulder is a skin marker off the joint centre and fine-tuning learns where UCO puts "
        "it, so part of any keypoint gain is that marker convention, not better joints.",
        f"- The unmarked arm: {hidden}",
        "- Training is not bit-reproducible: a retrain gives slightly different weights, and "
        "these numbers move with them."
        + (f" The training run on W&B: {t['wandb_run']}." if t.get("wandb_run") else ""),
        "",
    ]


def _and(items: list[str]) -> str:
    """"a", "a and b", "a, b and c"."""
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def ground_truth_section(rows, models, per_clip) -> list[str]:
    gt = {k: r for k, r in per_clip.items() if r["movement"] == "flexion"}
    fore = [r["gt_forearm_peak"] for r in gt.values() if not _missing(r.get("gt_forearm_peak"))]
    mark = [r["gt_marker_peak"] for r in gt.values() if not _missing(r.get("gt_marker_peak"))
            and not _missing(r.get("gt_forearm_peak"))]
    rest = _median(r.get("gt_bend_rest") for r in gt.values() if not _missing(r.get("gt_bend_top")))
    top = _median(r.get("gt_bend_top") for r in gt.values() if not _missing(r.get("gt_bend_rest")))
    n_bend = sum(1 for r in gt.values()
                 if not (_missing(r.get("gt_bend_rest")) or _missing(r.get("gt_bend_top"))))
    counted = [r for r in gt.values() if not _missing(r.get("gt_count_reps"))
               and not _missing(r.get("gt_reps"))]
    agree = sum(int(r["gt_count_reps"]) == int(r["gt_reps"]) for r in counted)
    mp_bend = _median(r.get("bent_elbow_value") for r in rows if r["model"] in models
                      and r["source"] == "image" and r["side_mode"] == "forced"
                      and r["view"] == "profile")  # models: the MediaPipe ones
    bend_text = (
        f" the marker elbow angle goes from a median {rest:.0f}° of bend at rest to {top:.0f}° at "
        f"the repetition tops ({n_bend} clips). Part of that is the off-joint marker, so it "
        "estimates the real bend rather than measuring it"
        + (f"; MediaPipe's own `bent_elbow` on the marked arm, profile cams, reads a median "
           f"{mp_bend:.0f}°" if mp_bend is not None else "")
        + "." if rest is not None and top is not None else " (no 3-D here to show it).")
    return [
        "**Ground truth.** UCO marks only the exercised arm's shoulder, elbow and wrist "
        "(OptiTrack markers; metres, +y down) and has no hip or trunk marker. ArcTrac measures "
        "elevation against the trunk (shoulder → hip), so every angle is also computed as the "
        "arm against straight down. For the ground truth that is gravity. For the models it is "
        "the camera's own down axis: image y is within ~5° of gravity at the shoulder on every "
        "UCO camera, but MediaPipe's world coordinates follow the camera (cam0 looks up ~18°, "
        "cam1 down ~10°), so *world* arm-vs-vertical numbers carry a per-camera pitch bias. "
        "ArcTrac's hip-referenced angle, two vectors in one frame, does not.",
        "",
        "Neither marker definition is the humeral elevation, so the peak has two **bounds and "
        "no primary ground truth**:",
        "",
        "- *Lower bound*: the marker upper arm (shoulder → elbow marker) against straight down. "
        "The UCO \"shoulder\" is a marker behind and above the joint centre, so it reads low.",
        "- *Upper bound*: the forearm (elbow → wrist marker) against straight down. Subjects "
        "bend the elbow at the top, so it reads high by that bend:" + bend_text,
        "",
        (f"Here the bounds' peaks have medians {np.median(mark):.1f}° and {np.median(fore):.1f}° "
         f"({len(fore)} clips). " if mark and fore else "")
        + "Both are the highest value within each UCOPhyRehab++ repetition (the clip's peak is "
        "the highest repetition), on ArcTrac's sampling (every 2nd frame of the 25 fps video) "
        "and smoothing (`angles.smooth`, 5 samples). Every peak error is given against both "
        "bounds, with the share of videos whose peak lies between them.",
        "",
        f"The rep-count truth is the number of ++ repetitions; ArcTrac's own `count_reps` on "
        f"the motion-capture angle agrees in {agree}/{len(counted)} clips." if counted else "",
        "",
    ]


def by_view_section(agg, models, fx) -> list[str]:
    out = [
        "## Peak error by camera view",
        "",
        "Median of peak minus each ground-truth bound, degrees [95% CI], all measured videos. "
        "*Source*: image = 2-D pixels (production), world = MediaPipe's 3-D estimate. *Arm*: "
        "as-is = the arm ArcTrac picks, forced = the marked arm; arm vs straight down always "
        "uses the marked arm. World *arm vs straight down* is measured against MediaPipe's "
        "camera-aligned down axis, so it carries a per-camera pitch bias (cam0 reads higher, "
        "cam1 lower than the level cameras; the profile column pools cams 0–2). Image and "
        "hip-referenced rows are not affected.",
        "",
    ]
    for b, title, perfect_metric, segment in (
            ("marker", "Against the marker upper arm (lower bound)", "vertical_peak_error_marker",
             "marker upper arm"),
            ("forearm", "Against the forearm at the top (upper bound)", "forearm_peak_error",
             "forearm")):
        body = []
        for m in models:
            for mode in ARM:
                for s in sources(m):
                    body.append(["ArcTrac (hip-referenced)", m, ARM[mode], s,
                                 *(deg(agg, (m, s, mode, fx, v), f"peak_error_{b}")
                                   for v in VIEWS)])
        for m in models:
            for s in sources(m):
                body.append(["arm vs straight down", m, "marked", s,
                             *(deg(agg, (m, s, "as_is", fx, v), f"vertical_peak_error_{b}")
                               for v in VIEWS)])
        body.append([f"perfect keypoints ({segment})", "–", "marked", "image",
                     *(deg(agg, ("perfect", "image", "as_is", fx, v), perfect_metric)
                       for v in VIEWS)])
        out += [f"**{title}**", "", *table(["Angle", "Model", "Arm", "Source", *VIEWS], body)]

    for b, label in (("marker", "the marker peak (lower bound)"),
                     ("forearm", "the forearm peak (upper bound)")):
        body = []
        for m in models:
            for v in VIEWS:
                key = (m, "image", "forced", fx, v)
                lo = agg.get((*key, f"peak_loa_low_{b}"))
                hi = agg.get((*key, f"peak_loa_high_{b}"))
                body.append([m, v, deg(agg, key, f"peak_bias_{b}", ci=False),
                             f"{lo['value']:+.1f} to {hi['value']:+.1f}" if lo and hi else "–",
                             rate(agg, key, f"peak_within_10_{b}", ci=False),
                             deg(agg, key, f"peak_abs_error_{b}", signed=False),
                             deg_n(agg, key, f"peak_error_{b}_accepted")])
        out += [f"**Agreement, ArcTrac image angles on the marked arm (forced) vs {label}** "
                "(Bland-Altman: mean difference and 95% limits of agreement). The last column "
                "keeps only the videos the gate accepts, with their number: a model that fails "
                "the gate more often on some views (MoveNet) pools the views differently there, "
                "so compare it per view.", "",
                *table(["Model", "View", "Bias", "Limits of agreement", "Within ±10°",
                        "Median abs error", "Median error, accepted videos only"], body)]

    body = []
    for m in models:
        for mode in ARM:
            cells = []
            for v in VIEWS:
                key = (m, "image", mode, fx, v)
                c = agg.get((*key, "peak_in_bracket"))
                if c is None:
                    cells.append("–")
                    continue
                n = c["videos"]
                count = {k: round(agg[(*key, f"peak_{k}_bracket")]["value"] * n)
                         for k in ("in", "below", "above")}
                cells.append(f"{count['in']}/{n} in; {count['below']} below, "
                             f"{count['above']} above")
            body.append([m, ARM[mode], *cells])
    out += ["**Within the bounds**: videos whose ArcTrac image peak lies between the marker and "
            "forearm peaks, below the marker, or above the forearm.", "",
            *table(["Model", "Arm", *VIEWS], body)]
    return out


def per_frame_section(agg, models, fx) -> list[str]:
    return [
        "## Per-frame angle error",
        "",
        "Median over videos of each video's mean absolute error (degrees) against the 3-D "
        "marker upper arm vs straight down, on frames where the marked arm's shoulder, elbow and "
        "hip are visible, i.e. where the model itself rates them at least 0.5 (so independent of "
        "the arm ArcTrac picks, but not of the model: MoveNet is that confident on fewer frames, "
        "*marked arm tracked* in the Model comparison, so its arm-vs-vertical and hip-referenced "
        "cells cover fewer, easier frames than the others'). The marker sits off the joint, so "
        "part of every number here is the marker, not the model. *Keypoints only* compares the "
        "model's 2-D arm with UCO's 2-D arm in the same image on every frame with a person, as "
        "the Model comparison does: no view, reference or confidence difference. World "
        "arm-vs-vertical rows (MediaPipe only) carry the camera-pitch bias described above.",
        "",
        *table(["Model", "Source", *(f"arm vs vertical, {v}" for v in VIEWS),
                "hip-referenced, all", "keypoints only, all"],
               [[NAMES.get(m, m), s,
                 *(deg(agg, (m, s, "as_is", fx, v), "frame_mae", signed=False) for v in VIEWS),
                 deg(agg, (m, s, "as_is", fx, "all"), "hip_frame_mae", signed=False),
                 deg(agg, (m, s, "as_is", fx, "all"), "kp_angle_mae_all", signed=False)]
                for m in [*models, "perfect"] for s in sources(m)]),
    ]


def keypoint_section(agg, models, prm, rows) -> list[str]:
    out = [
        "## 2-D keypoints of the marked arm",
        "",
        "Pixels at 1280×720, decimal (projected) rows only, frames with a person. PCK counts "
        "joints within 0.2× / 0.5× the video's upper-arm length at rest: the median 2-D "
        "shoulder–elbow distance over the rows where the arm hangs within "
        f"{metrics.REST_MAX_DEG:.0f}° of straight down. That scale is steady, unlike the marker "
        "upper arm's length over the raise, which shrinks 12–15% at the top. The ground truth "
        "is the markers, not joint centres, so PCK and the median error include the "
        "marker-to-joint offset (the shoulder most). Swap = share of frames where the other "
        "arm's elbow and wrist are nearer the truth. Flexion is grouped by view, because cam3 "
        "and cam4 swap roles between the arms.",
        "",
    ]
    diag = []
    groups = sorted({r["exercise"] for r in rows})
    for movement in ("flexion", "external_rotation"):
        members = [e for e in groups if uco.EXERCISES[e][0] == movement]
        if not members:
            continue
        kx = movement if len(members) > 1 else members[0]  # aggregate.exercise_groups keys
        views = [*uco.VIEWS] if movement == "flexion" else [f"cam{c}" for c in prm["cameras"]]
        body = []
        for m in models:
            for v in [*views, "all"]:
                key = (m, "image", "as_is", kx, v)
                if agg.get((*key, "kp_median_px_elbow")) is None:
                    continue
                px = {k: "/".join(num(agg, key, f"{k}_{j}", f) for j in uco.JOINTS)
                      for k, f in (("kp_median_px", "{:.0f}"), ("pck_0_2", "{:.2f}"),
                                   ("kp_diag_offset_px", "{:.0f}"), ("kp_diag_resid_px", "{:.0f}"))}
                body.append([m, v, px["kp_median_px"], px["pck_0_2"],
                             num(agg, key, "pck_0_2", "{:.2f}"), num(agg, key, "pck_0_5", "{:.2f}"),
                             num(agg, key, "swap_rate", "{:.2f}")])
                diag.append([movement.replace("_", " "), m, v, px["kp_diag_offset_px"],
                             px["kp_diag_resid_px"]])
        where = "View" if movement == "flexion" else "Camera"
        out += [f"**{movement.replace('_', ' ').capitalize()}** ({', '.join(members)})", "",
                *table(["Model", where, "Median px S/E/W", "PCK@0.2 S/E/W", "PCK@0.2",
                        "PCK@0.5", "Swap"], body)]
    if diag:
        out += ["**Diagnostic, not model accuracy: per-video offset fitted on the ground truth.** "
                "The offset is the median of (model − UCO marker) over each video, fitted on "
                "the same ground truth it is scored against, so it absorbs any constant model "
                "bias as well as marker placement; the residual, the error left once it is "
                "removed, cannot see constant model error. Use the median error and PCK above "
                "for accuracy.", "",
                *table(["Movement", "Model", "View or camera", "Offset px S/E/W",
                        "Residual after offset px S/E/W"], diag)]
    return out


def per_camera_section(agg, models, prm, rows, others=()) -> list[str]:
    body = []
    for e in sorted({r["exercise"] for r in rows if r["movement"] == "flexion"}):
        for c in prm["cameras"]:
            for m in models:
                a, f = (m, "image", "as_is", e, f"cam{c}"), (m, "image", "forced", e, f"cam{c}")
                if agg.get((*a, "gate_pass")) is None:
                    continue
                body.append([
                    e, f"cam{c}", uco.view(e, c), m,
                    num(agg, a, "person_share", "{:.2f}") + " / "
                    + num(agg, a, "tracked_share", "{:.2f}"),
                    arrow(rate(agg, a, "gate_pass", ci=False), rate(agg, f, "gate_pass", ci=False)),
                    arrow(rate(agg, a, "reps_exact", ci=False),
                          rate(agg, f, "reps_exact", ci=False)),
                    rate(agg, a, "side_correct", ci=False),
                    arrow(deg(agg, a, "peak_error_marker", ci=False),
                          deg(agg, f, "peak_error_marker", ci=False)),
                    arrow(deg(agg, a, "peak_error_forearm", ci=False),
                          deg(agg, f, "peak_error_forearm", ci=False)),
                    deg(agg, a, "vertical_peak_error_marker", ci=False) + " / "
                    + deg(agg, a, "vertical_peak_error_forearm", ci=False)])
    return ["## Per camera", "",
            "Image angles; medians per camera. Gate pass, reps exact and ArcTrac's peak errors "
            "are *as-is → forced*; side correct is as-is (forced it is true by construction). "
            "Tracked = share of sampled frames with a person / with the marked arm's shoulder, "
            "elbow and hip visible. The gate needs both shares ≥ 0.8 for the arm ArcTrac "
            "measures, which as-is is the arm it picked and can be the other one. Arm vs "
            "vertical uses the marked arm: error vs the marker / vs the forearm."
            + (" MediaPipe models only; the comparison models' per-camera numbers are in "
               "aggregate.csv and W&B." if others else ""), "",
            *table(["Exercise", "Camera", "View", "Model", "Person / marked arm tracked",
                    "Gate pass", "Reps exact", "Side correct", "Peak error vs marker",
                    "Peak error vs forearm", "Arm vs vertical peak error"], body)]


def image_flexion(rows, model, mode) -> list[dict]:
    return [r for r in rows if r["model"] == model and r["source"] == "image"
            and r["movement"] == "flexion" and r["side_mode"] == mode]


def movement_section(rows, models, per_clip) -> list[str]:
    rest = _median(r.get("gt_bend_rest") for r in per_clip.values() if r["movement"] == "flexion"
                   and not _missing(r.get("gt_bend_top")))  # the clips What is compared uses
    out = ["## Movement checks on clean videos", "",
           "UCO has no deliberate faults, so a flag here is a false alarm unless the video shows "
           "the fault. Image angles. `camera_view` is ArcTrac's guess of the filming angle from "
           "the resting posture: `side` is the expected label for the profile cams 0–2, and "
           "`front` or `oblique` for the oblique ones (shoulder width cannot tell front from "
           "back). `bent_elbow` is not scored against a ground-truth elbow angle: the marker "
           "elbow angle mixes the off-joint shoulder marker"
           + (f" ({rest:.0f}° of apparent bend at rest)" if rest is not None else "")
           + " with real bend at the top.", ""]
    body = []
    for m in models:
        for v in uco.VIEWS:
            labels = [", ".join(f"{k} {n}" for k, n in sorted(Counter(
                r["camera_view"] or "none" for r in image_flexion(rows, m, mode)
                if r["view"] == v).items())) or "–" for mode in ARM]
            body.append([m, v, *labels])
    out += table(["Model", "View", "camera_view, as-is", "camera_view, forced"], body)
    body = []
    for m in models:
        for mode in ARM:
            rs = image_flexion(rows, m, mode)
            cells = []
            for c in CHECKS:
                st = Counter(r.get(f"{c}_status") or "none" for r in rs)
                na = st.get("not_assessed")
                cells.append(f"{st.get('flagged', 0)} flagged / {st.get('ok', 0)} ok"
                             + (f" / {na} n.a." if na else ""))
            body.append([m, ARM[mode], *cells])
    return out + table(["Model", "Arm", *CHECKS], body)


def stability_section(rows, models) -> list[str]:
    """Spread of one video's peak across models: the MediaPipe models, and all models
    when comparison models are scored too."""
    mediapipe = [m for m in models if family(m) == "mediapipe"]
    groups = [g for g in (mediapipe, models if len(models) > len(mediapipe) else [])
              if len(g) >= 2]
    if not groups:
        return []

    def spread(col, mode, group):
        per = {}
        for r in rows:
            if (r["model"] in group and r["source"] == "image" and r["side_mode"] == mode
                    and r["movement"] == "flexion" and not _missing(r.get(col))):
                per.setdefault((r["exercise"], r["subject"], r["camera"]), {})[r["model"]] = r[col]
        return np.array([max(v.values()) - min(v.values())
                         for v in per.values() if len(v) == len(group)])

    def split(group):
        sides = {}
        for r in rows:
            if (r["model"] in group and r["source"] == "image" and r["side_mode"] == "as_is"
                    and r["movement"] == "flexion" and r.get("arctrac_side")):
                key = (r["exercise"], r["subject"], r["camera"])
                sides.setdefault(key, set()).add(r["arctrac_side"])
        return sum(len(v) > 1 for v in sides.values()), len(sides)

    body, picks = [], []
    for group in groups:
        name = ", ".join(group) if group is mediapipe else f"all {len(group)} models"
        n_split, n = split(group)
        picks.append(f"{n_split} of {n} videos across {name}")
        for label, arm, col, mode in (
                ("ArcTrac (hip-referenced)", "as-is", "peak_deg", "as_is"),
                ("ArcTrac (hip-referenced)", "forced", "peak_deg", "forced"),
                ("arm vs straight down", "marked", "vertical_peak_deg", "as_is")):
            sp = spread(col, mode, group)
            if sp.size:
                body.append([name, label, arm, str(sp.size), f"{np.median(sp):.1f}",
                             f"{np.percentile(sp, 90):.1f}", f"{sp.max():.1f}"])
    return ["## Stability across models", "",
            "Spread (max − min) of one video's peak across the models of a group, image "
            "angles: how much the choice of model alone moves the number. As-is, the spread "
            f"also includes models picking different arms ({'; '.join(picks)}); forced, every "
            "model measures the marked arm, as arm-vs-vertical always does.", "",
            *table(["Models", "Angle", "Arm", "Videos", "Median spread", "90th percentile",
                    "Max"], body)]


def lag_section(rows, models, prm, others=()) -> list[str]:
    out = ["## Lag sensitivity (diagnostic only)", "",
           f"Every number above uses the fixed lag {prm['lag']}, the dataset's documented offset "
           "(every annotation file is exactly 5 lines shorter than its video). As a sensitivity "
           f"check only, each video's lag between {prm['lag_scan'][0]} and {prm['lag_scan'][1]} "
           "with the lowest median elbow/wrist error was also found (the shoulder marker sits off "
           "the joint, so it is left out). It feeds no reported number: choosing the lag from the "
           "models' own error would tune on the test data."
           + (" MediaPipe models only; per_clip.csv has every model's." if others else ""), ""]
    body = []
    for m in models:
        for c in prm["cameras"]:
            rs = [r for r in rows if r["model"] == m and r["source"] == "image"
                  and r["side_mode"] == "as_is" and r["camera"] == c
                  and not _missing(r.get("lag_best"))]
            if not rs:
                continue
            best = Counter(int(r["lag_best"]) for r in rs)
            at = [r["ew_px_lag"] for r in rs if not _missing(r.get("ew_px_lag"))]
            bst = np.median([r["ew_px_lag_best"] for r in rs])
            body.append([m, f"cam{c}", ", ".join(f"{k}: {n}" for k, n in sorted(best.items())),
                         f"{np.median(at):.1f}" if at else "–", f"{bst:.1f}"])
    return out + table(["Model", "Camera", "Best lag: videos", f"Median E/W px at lag {prm['lag']}",
                        "at best lag"], body)
