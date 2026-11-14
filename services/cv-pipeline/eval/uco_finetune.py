"""Fine-tune YOLO26-pose on UCO Physical Rehabilitation (DVC stage uco-finetune).

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/uco_finetune.py [--epochs 1 --train-subjects 0,1 ...]

The comparison in eval_uco.md runs every pose model as its authors ship it. This
script asks how much a COCO-trained model gains from UCO's own labels: it fine-tunes a
pretrained YOLO26-pose (params `uco.finetune.base`, yolo26n by default) on the subjects
in `train_subjects` and watches `val_subjects`. The other subjects (14-26 by default,
the gate check's test half) are never read, so the fine-tuned model can be scored on
them like any other model.

Labels, for every `frame_step`-th video frame that has a usable 2-D row:

- the marked arm's shoulder, elbow and wrist: UCO's projected 2-D points
  (camN_p2d.txt, row = frame - LAG; hand-labelled integer rows are skipped, as in the
  evaluation). A point outside the frame is labelled not visible;
- the other 14 COCO keypoints and the person box: the base model's own prediction on
  that frame (its most confident person, as eval/coco_pose.py uses it), each keypoint
  labelled visible where the base model scores it >= `pseudo_conf`, else not labelled.
  UCO marks one arm only, and Ultralytics trains an unlabelled keypoint's confidence
  toward 0 (v8PoseLoss: visibility target = labelled), so the base model's own
  predictions keep the other joints as they were instead of teaching "never there".
  The unmarked arm's confidence, including an elbow behind the body, is therefore
  distilled from the base model, not supervised;
- frames where the base model finds nobody are skipped (counted in the metrics).

UCO's shoulder is a skin marker off the joint centre: fine-tuning teaches that
convention, so keypoint error against UCO's points can fall partly because the model
learns where UCO puts the shoulder, not only because it finds joints better.

The check, before training (epoch 0) and after every epoch, on the val subjects'
labelled frames: the marked arm against UCO's points (median pixel error per joint and
PCK@0.2 of each video's resting upper-arm length, on frames where the model finds a
person, as the evaluation scores keypoints) and, on the side-on cams 0-2, both elbows'
confidence: the marked elbow faces the camera, the other one is behind the body, so
this is the quality gate's question (eval/uco_gate.py) asked during training.

Privacy: UCO's videos show identifiable people and may be used for research only and
not distributed (docs/DATA_VERSIONING.md). Frames are decoded on the machine that runs
this script (a Vertex AI job VM of the team's private project, through
eval/vertex_finetune.py, or this machine) into a temporary folder that is deleted when
the script ends, whether it succeeds or not; no frame is uploaded. Ultralytics runs
offline, with its settings in that folder, its integrations (W&B, Comet, ClearML,
DVCLive, MLflow, Ray Tune, TensorBoard) and usage analytics off and plots off, so no
frame is drawn or logged anywhere. With `wandb.enabled` (or --wandb) this script logs
to W&B live, numbers and tables only: config and environment, the training data per
video and per keypoint, batch losses, learning rates and speed every `wandb_every`
batches, Ultralytics' numbers and the check after every epoch, the val videos base
against fine-tuned, and the weights' sha256 and place in the DVC remote (the weights
themselves stay in the team's private bucket). W&B adds the machine's CPU, memory and
GPU use.

Outputs: the fine-tuned weights (models/finetuned/<base>-pose-uco.pt, DVC-tracked,
pushed to the team's private bucket) and metrics/uco_finetune.json: data counts, the
numbers Ultralytics reports per epoch (its validation scores the pseudo-labelled val
frames: a sanity check only), the check per epoch and per val video. The last epoch's
weights are kept; no epoch is chosen on any score. Training runs on the Apple-silicon
GPU (MPS) when there is one, else CUDA, else the CPU. MPS is not bit-reproducible: a
rerun gives slightly different weights. About 8 minutes per epoch at the default
settings on an M4 Pro, plus the check (well under a minute)."""

import argparse
import csv
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Iterable, Sequence
from importlib.metadata import version
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from eval import metrics, pose_models, uco  # noqa: E402
from eval.uco import subject_list  # noqa: E402, F401  (also used by the CLI below)

REPO = Path(__file__).resolve().parents[3]
# The 17 COCO keypoints YOLO26-pose predicts, in its order (eval/coco_pose.py COCO).
COCO = ("nose", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder",
        "right_shoulder", "left_elbow", "right_elbow", "left_wrist", "right_wrist",
        "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle")
# COCO index of the shoulder, elbow and wrist UCO marks on each side (the person's own
# left and right, as in UCO and MediaPipe).
ARM = {"left": (5, 7, 9), "right": (6, 8, 10)}
# The keypoint each one becomes when Ultralytics flips a training image left-right.
FLIP_IDX = (0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15)
# Ultralytics' optional integrations (ultralytics.utils.callbacks.base); all stay off.
INTEGRATIONS = ("clearml", "comet", "dvc", "mlflow", "raytune", "tensorboard", "wandb")
# Files this stage writes, or `dvc exp run` edits: not "dirty" code (see git_version).
GENERATED = ("metrics/uco_finetune.json", "dvc.lock", "params.yaml")
BATCH = 32  # frames per prediction call while labelling and checking
# far_arm_side_on: "hidden" labels the unmarked arm's elbow and wrist not visible on the
# side-on cams, where that arm is behind the body (the gate's question); "pseudo" keeps
# the base model's own visibility there. With "pseudo", 3-epoch trials raised the
# hidden elbow's median confidence from 0.43-0.63 to 0.87-0.89 (yolo26s, yolo26n).
FAR_ARM = ("hidden", "pseudo")
VISIBLE = 0.5  # ArcTrac's visibility threshold (app/analysis.py MIN_VISIBILITY)
PCK = 0.2  # of the resting upper-arm length, as in the evaluation
REMOTE = "gs://arctrac-team-dvc/dvc"  # the team's DVC remote (.dvc/config `team`)

# One prediction: the most confident person's box (x0, y0, x1, y1) in pixels, its 17
# keypoints (17, 2) in pixels and their confidences (17,); None when nobody is found.
Prediction = tuple[np.ndarray, np.ndarray, np.ndarray] | None
Predict = Callable[[list[np.ndarray]], list[Prediction]]


def sample_frames(p2d: np.ndarray, hand: np.ndarray, step: int, lag: int = uco.LAG) -> np.ndarray:
    """Video frames to label: every `step`-th frame whose 2-D row (frame - lag) is a
    full projected row (no NaN, not hand-labelled)."""
    usable = ~np.isnan(p2d).any(axis=(1, 2)) & ~np.asarray(hand, dtype=bool)
    frames = np.flatnonzero(usable) + lag
    return frames[frames % step == 0]


def keypoint_labels(pred_xy, pred_conf, arm_xy, side: str, pseudo_conf: float,
                    width: int, height: int) -> tuple[np.ndarray, np.ndarray]:
    """(17, 2) pixels and (17,) visibility (2 labelled, 0 not): the base model's
    keypoints where it scores >= pseudo_conf, with the marked arm replaced by UCO's
    points (not visible when outside the frame)."""
    xy = np.array(pred_xy, dtype=float)
    vis = np.where(np.asarray(pred_conf, dtype=float) >= pseudo_conf, 2, 0)
    for k, (x, y) in zip(ARM[side], np.asarray(arm_xy, dtype=float), strict=True):
        inside = bool(0 <= x < width and 0 <= y < height)
        xy[k] = (x, y)
        vis[k] = 2 if inside else 0
    xy[vis == 0] = 0.0
    return xy, vis


def person_box(box, xy: np.ndarray, vis: np.ndarray, width: int, height: int) -> np.ndarray:
    """The base model's box grown to hold every labelled keypoint, inside the frame."""
    x0, y0, x1, y1 = (float(v) for v in box)
    pts = xy[vis > 0]
    if len(pts):
        x0, y0 = min(x0, pts[:, 0].min()), min(y0, pts[:, 1].min())
        x1, y1 = max(x1, pts[:, 0].max()), max(y1, pts[:, 1].max())
    return np.array([max(x0, 0.0), max(y0, 0.0), min(x1, width), min(y1, height)])


def label_line(box, xy: np.ndarray, vis: np.ndarray, width: int, height: int) -> str:
    """One person in Ultralytics' pose format: class, box centre and size, then x y v
    per keypoint, all normalised to the frame."""
    x0, y0, x1, y1 = box
    values = [f"{(x0 + x1) / 2 / width:.6f}", f"{(y0 + y1) / 2 / height:.6f}",
              f"{(x1 - x0) / width:.6f}", f"{(y1 - y0) / height:.6f}"]
    for (x, y), v in zip(xy, vis, strict=True):
        values += [f"{x / width:.6f}", f"{y / height:.6f}", str(int(v))]
    return "0 " + " ".join(values)


def read_frames(video: Path, keep: Iterable[int], imgsz: int) -> dict[int, tuple]:
    """{frame: (BGR image with its long side at most imgsz, (x scale, y scale))}.
    Frames are numbered as app/pose.py reads them: in decode order from 0."""
    import cv2

    want, out = {int(f) for f in keep}, {}
    if not want:
        return out
    cap = cv2.VideoCapture(str(video))
    try:
        for f in range(max(want) + 1):
            if not cap.grab():
                break
            if f not in want:
                continue
            ok, image = cap.retrieve()
            if not ok:
                continue
            h, w = image.shape[:2]
            scale = min(1.0, imgsz / max(h, w))
            if scale < 1.0:
                image = cv2.resize(image, (round(w * scale), round(h * scale)),
                                   interpolation=cv2.INTER_AREA)
            out[f] = (image, (image.shape[1] / w, image.shape[0] / h))
    finally:
        cap.release()
    return out


def chunks(items: Sequence, size: int) -> Iterable[Sequence]:
    for i in range(0, len(items), size):
        yield items[i:i + size]


def build_split(clips: list[uco.Clip], root: Path, split: str, predict: Predict, step: int,
                imgsz: int, pseudo_conf: float, hide_far_arm: bool = False) -> dict:
    """Write one split's images and labels under root/{images,labels}/split. With
    hide_far_arm, the unmarked arm's elbow and wrist are labelled not visible on the
    side-on cams 0-2 (see FAR_ARM). Returns
    {"counts", "items" (labelled frames, for the check), "rest" (each video's PCK scale:
    the marked upper arm's rest length in original pixels), "videos" (one row per
    video), "keypoints" (per COCO keypoint: frames labelled from UCO, from the base
    model, not labelled)}."""
    import cv2

    (root / "images" / split).mkdir(parents=True, exist_ok=True)
    (root / "labels" / split).mkdir(parents=True, exist_ok=True)
    counts = {"videos": 0, "videos_without_labels": 0, "frames": 0, "no_person": 0}
    items, rest, videos = [], {}, []
    from_uco, from_base = np.zeros(len(COCO), dtype=int), np.zeros(len(COCO), dtype=int)
    for clip in clips:
        if not clip.p2d.is_file():
            counts["videos_without_labels"] += 1
            continue
        p2d, hand = uco.read_p2d(clip.p2d)
        frames = read_frames(clip.video, sample_frames(p2d, hand, step), imgsz)
        if not frames:
            continue
        counts["videos"] += 1
        usable = p2d[~np.isnan(p2d).any(axis=(1, 2)) & ~hand]
        rest[clip.name] = metrics.rest_length(usable[:, 0], usable[:, 1])
        row = {"split": split, "video": clip.name, "subject": clip.subject,
               "exercise": clip.exercise, "side": clip.side, "camera": clip.camera,
               "view": clip.view, "sampled": len(frames), "labelled": 0, "no_person": 0}
        arm = np.zeros(len(COCO), dtype=bool)
        arm[list(ARM[clip.side])] = True
        far = list(ARM[uco.other_side(clip.side)][1:]) if (
            hide_far_arm and clip.view == "profile") else []
        for part in chunks(sorted(frames), BATCH):
            for f, pred in zip(part, predict([frames[f][0] for f in part]), strict=True):
                if pred is None:
                    counts["no_person"] += 1
                    row["no_person"] += 1
                    continue
                image, (sx, sy) = frames[f]
                h, w = image.shape[:2]
                gt = p2d[f - uco.LAG] * (sx, sy)
                box, kxy, kconf = pred
                xy, vis = keypoint_labels(kxy, kconf, gt, clip.side, pseudo_conf, w, h)
                vis[far], xy[far] = 0, 0.0
                from_uco += (vis > 0) & arm
                from_base += (vis > 0) & ~arm
                name = f"{clip.name}_{f:05d}"
                image_path = root / "images" / split / f"{name}.jpg"
                cv2.imwrite(str(image_path), image, [cv2.IMWRITE_JPEG_QUALITY, 95])
                (root / "labels" / split / f"{name}.txt").write_text(
                    label_line(person_box(box, xy, vis, w, h), xy, vis, w, h) + "\n")
                items.append({"image": image_path, "clip": clip.name, "side": clip.side,
                              "view": clip.view, "arm": gt, "scale": (sx, sy)})
                counts["frames"] += 1
                row["labelled"] += 1
        videos.append(row)
    n = max(counts["frames"], 1)
    keypoints = [{"split": split, "keypoint": name, "from_uco": round(int(u) / n, 4),
                  "from_base_model": round(int(b) / n, 4),
                  "not_labelled": round(1 - (int(u) + int(b)) / n, 4)}
                 for name, u, b in zip(COCO, from_uco, from_base, strict=True)]
    return {"counts": counts, "items": items, "rest": rest, "videos": videos,
            "keypoints": keypoints}


def predict_frames(predict: Predict, items: list[dict]) -> list[dict]:
    """One model on every labelled frame: whether it finds a person, the marked arm's
    error per joint in original pixels, its upper arm's angle from image-down and UCO's
    (predicted, labelled; original pixels) and both elbows' confidence (marked, other)."""
    import cv2

    out = []
    for part in chunks(items, BATCH):
        for item, pred in zip(part, predict([cv2.imread(str(i["image"])) for i in part]),
                              strict=True):
            record = {"clip": item["clip"], "view": item["view"], "found": pred is not None}
            if pred is not None:
                marked, other = ARM[item["side"]], ARM[uco.other_side(item["side"])]
                scale = np.asarray(item["scale"])
                mine, truth = pred[1][list(marked)] / scale, np.asarray(item["arm"]) / scale
                record["error"] = np.linalg.norm(mine - truth, axis=1)
                record["arm_angle"] = (float(metrics.vertical_angle(mine[0], mine[1])),
                                       float(metrics.vertical_angle(truth[0], truth[1])))
                record["elbows"] = (float(pred[2][marked[1]]), float(pred[2][other[1]]))
            out.append(record)
    return out


def summarize(records: list[dict], rest: dict[str, float]) -> dict:
    """The check over some frames: person share; median pixel error per joint and
    PCK@0.2 (each video's rest length) on frames with a person; the arm angle error as in
    the evaluation (uco_eval's kp_angle_mae_all: per video, the mean absolute difference
    between the predicted and UCO's upper arm, each against image-down, on frames with a
    person; then the median over videos); on the side-on cams, the marked and the other
    elbow's median confidence and share >= 0.5."""
    found = [r for r in records if r["found"]]
    errors = np.array([r["error"] for r in found]).reshape(-1, len(uco.JOINTS))
    within = [metrics.pck(r["error"], rest.get(r["clip"], np.nan), PCK) for r in found
              if np.isfinite(rest.get(r["clip"], np.nan))]
    out = {"frames": len(records),
           "person_share": round(len(found) / len(records), 4) if records else None,
           "median_px": {j: round(float(np.median(errors[:, i])), 2) if len(errors) else None
                         for i, j in enumerate(uco.JOINTS)},
           f"pck_{PCK:g}".replace(".", "_"): round(float(np.mean(within)), 4) if within else None}
    angles: dict[str, list] = {}
    for r in found:
        if "arm_angle" in r:
            angles.setdefault(r["clip"], []).append(r["arm_angle"])
    per_video = [metrics.frame_errors(*np.array(v).T)[0] for v in angles.values()]
    per_video = [x for x in per_video if np.isfinite(x)]
    out["arm_angle_error_deg"] = round(float(np.median(per_video)), 2) if per_video else None
    side_on = np.array([r["elbows"] for r in found if r["view"] == "profile"]).reshape(-1, 2)
    out["elbow_confidence_side_on"] = {
        arm: ({"median": round(float(np.median(side_on[:, i])), 4),
               "share_visible": round(float(np.mean(side_on[:, i] >= VISIBLE)), 4)}
              if len(side_on) else None)
        for i, arm in enumerate(("marked", "other"))}
    return out


def check(predict: Predict, items: list[dict], rest: dict[str, float]) -> tuple[dict, list[dict]]:
    """summarize() over every labelled frame, and the per-frame records."""
    records = predict_frames(predict, items)
    return summarize(records, rest), records


def video_rows(videos: list[dict], records: dict[str, list[dict]],
               rest: dict[str, float]) -> list[dict]:
    """One row per val video: the check of each model (e.g. base, finetuned) on it."""
    rows = []
    for v in videos:
        row = {k: v[k] for k in ("video", "subject", "exercise", "camera", "view", "labelled")}
        for model, recs in records.items():
            mine = summarize([r for r in recs if r["clip"] == v["video"]], rest)
            row[f"{model}_person_share"] = mine["person_share"]
            for joint, px in mine["median_px"].items():
                row[f"{model}_{joint}_px"] = px
            row[f"{model}_pck_0_2"] = mine["pck_0_2"]
            row[f"{model}_arm_angle_error_deg"] = mine["arm_angle_error_deg"]
        rows.append(row)
    return rows


def yolo_predictor(model, device: str, imgsz: int) -> Predict:
    """Ultralytics predict on BGR frames, keeping the most confident person (its
    default box confidence 0.25), as eval/coco_pose.py does."""
    def numpy(t) -> np.ndarray:
        return t.cpu().numpy() if hasattr(t, "cpu") else np.asarray(t)

    def predict(images: list[np.ndarray]) -> list[Prediction]:
        out: list[Prediction] = []
        for r in model.predict(images, device=device, imgsz=imgsz, verbose=False):
            if len(r.boxes) == 0:
                out.append(None)
                continue
            best = int(np.argmax(numpy(r.boxes.conf)))
            k = numpy(r.keypoints.data)[best]
            out.append((numpy(r.boxes.xyxy)[best], k[:, :2], k[:, 2]))
        return out

    return predict


def quiet_ultralytics(config_dir: Path) -> None:
    """Ultralytics offline with its settings in `config_dir`, every integration that
    could log or upload and its usage analytics off. Call before the first ultralytics
    import; the settings are changed in memory only, so no settings file (the user's
    included) is written."""
    os.environ["YOLO_OFFLINE"] = "1"
    os.environ["YOLO_CONFIG_DIR"] = str(config_dir)
    from ultralytics.utils import SETTINGS

    dict.update(SETTINGS, {key: False for key in (*INTEGRATIONS, "sync")})


def pick_device(name: str) -> str:
    if name != "auto":
        return name
    import torch

    if torch.backends.mps.is_available():
        return "mps"
    return "0" if torch.cuda.is_available() else "cpu"


def ultralytics_args(prm: dict, data_yaml: Path, device: str, workdir: Path, name: str) -> dict:
    """Arguments for Ultralytics' train/val: params `ultralytics` (its own settings, e.g.
    warmup_epochs), then ours, which always win: the data, plots off (a plot would draw
    UCO frames), and the run folder inside the temporary work folder."""
    return dict(prm.get("ultralytics") or {}) | {
        "data": str(data_yaml), "imgsz": int(prm["imgsz"]), "batch": int(prm["batch"]),
        "device": device, "plots": False, "project": str(workdir / "runs"), "name": name,
        "exist_ok": True, "verbose": False}


def baseline_val(base: Path, data_yaml: Path, prm: dict, device: str, workdir: Path) -> dict:
    """Ultralytics' validation of the base model on the val frames before training: the
    starting point of the per-epoch numbers. Its boxes and other keypoints are the
    labels there, so its box scores near 1 also check the labels' coordinates."""
    from ultralytics import YOLO

    args = ultralytics_args(prm, data_yaml, device, workdir, "baseline")
    allowed = {"data", "imgsz", "batch", "device", "plots", "project", "name", "exist_ok",
               "verbose", "conf", "iou", "half"}
    found = YOLO(str(base), task="pose").val(**{k: v for k, v in args.items() if k in allowed})
    return {k: round(float(v), 5) for k, v in found.results_dict.items()}


class Tracker:
    """Live W&B logging, numbers and tables only. Without a run every call does nothing,
    and a W&B error is reported once and never stops the training."""

    def __init__(self, run=None):
        self.run, self.failed = run, False
        self.url = getattr(run, "url", None) if run is not None else None

    @classmethod
    def start(cls, project: str, entity: str | None, name: str, config: dict) -> "Tracker":
        try:
            import wandb
        except ImportError:
            print("warning: wandb is not installed (use `--extra eval`); not logging",
                  file=sys.stderr)
            return cls()
        try:
            mode = wandb.setup().settings.mode
            if mode not in ("offline", "dryrun", "disabled") and not wandb.login(
                    prompt=False, verify=False):
                print("warning: not logged in to W&B (`wandb login`); not logging",
                      file=sys.stderr)
                return cls()
            run = wandb.init(project=project, entity=entity or None, job_type="fine-tune",
                             name=name, config=config,
                             tags=["uco-phyrehab", "fine-tune", config.get("base", "")])
            # Batch numbers against the iteration, everything else against the epoch.
            run.define_metric("iter")
            run.define_metric("batch/*", step_metric="iter")
            run.define_metric("epoch")
            for ns in ("train", "val", "metrics", "lr", "check", "time"):
                run.define_metric(f"{ns}/*", step_metric="epoch")
        except Exception as exc:  # network, auth, ...: train anyway
            print(f"warning: could not start a W&B run ({exc}); not logging", file=sys.stderr)
            return cls()
        print(f"W&B: logging live to run {run.name or run.id} ({mode})", flush=True)
        return cls(run)

    def _do(self, what: str, fn) -> None:
        if self.run is None or self.failed:
            return
        try:
            fn()
        except Exception as exc:  # e.g. the network dropped mid-run
            self.failed = True
            print(f"warning: W&B {what} failed ({exc}); no more W&B logging this run",
                  file=sys.stderr)

    def log(self, data: dict) -> None:
        self._do("log", lambda: self.run.log({k: v for k, v in data.items() if v is not None}))

    def table(self, key: str, rows: list[dict]) -> None:
        if not rows:
            return

        def put():
            import wandb

            columns = list(rows[0])
            self.run.log({key: wandb.Table(columns=columns, allow_mixed_types=True,
                                           data=[[r.get(c) for c in columns] for r in rows])})
        self._do(f"table {key}", put)

    def summary(self, data: dict) -> None:
        self._do("summary", lambda: self.run.summary.update(data))

    def finish(self) -> None:
        self._do("finish", self.run.finish if self.run else lambda: None)


def check_numbers(found: dict) -> dict:
    """A check as flat W&B keys under check/."""
    return {k: v for k, v in flat(found, "check/").items() if k != "check/frames"}


def add_tracking(model, tracker: Tracker, items: list[dict], rest: dict[str, float],
                 device: str, imgsz: int, every: int) -> list[dict]:
    """Ultralytics callbacks: every `every` batches the batch losses, learning rates and
    speed; after every epoch Ultralytics' numbers and the check of that epoch's weights
    (last.pt, saved just before). Returns the list the epoch checks are appended to."""
    from ultralytics import YOLO

    state = {"iter": 0, "clock": time.perf_counter(), "done": set()}
    checks: list[dict] = []

    def on_train_batch_end(trainer):
        state["iter"] += 1
        if state["iter"] % every:
            return
        now = time.perf_counter()
        per_iter = (now - state["clock"]) / every
        state["clock"] = now
        data = {"iter": state["iter"], "batch/epoch": trainer.epoch + 1,
                "batch/seconds_per_iter": round(per_iter, 4),
                "batch/images_per_second": round(trainer.batch_size / per_iter, 2)}
        data |= {f"batch/{k}": round(float(v), 5)
                 for k, v in (trainer.loss_items or {}).items()}
        data |= {f"batch/lr_pg{i}": g["lr"] for i, g in enumerate(trainer.optimizer.param_groups)}
        tracker.log(data)

    def on_fit_epoch_end(trainer):
        epoch = trainer.epoch + 1
        # final_eval calls this once more after the last epoch, with epoch one past it.
        if epoch > trainer.epochs or epoch in state["done"] or not Path(trainer.last).is_file():
            return
        state["done"].add(epoch)
        start = time.perf_counter()
        found, _ = check(yolo_predictor(YOLO(str(trainer.last), task="pose"), device, imgsz),
                         items, rest)
        seconds = round(time.perf_counter() - start, 1)
        checks.append({"epoch": epoch, **found, "seconds": seconds})
        tracker.log({"epoch": epoch, **trainer.label_loss_items(trainer.tloss),
                     **{k: round(float(v), 5) for k, v in trainer.metrics.items()},
                     **{k: float(v) for k, v in trainer.lr.items()}, **check_numbers(found),
                     "time/epoch_seconds": round(float(trainer.epoch_time), 1),
                     "time/check_seconds": seconds})
        state["clock"] = time.perf_counter()  # the check is not training time

    model.add_callback("on_train_batch_end", on_train_batch_end)
    model.add_callback("on_fit_epoch_end", on_fit_epoch_end)
    return checks


def train(base: Path, data_yaml: Path, prm: dict, device: str, workdir: Path,
          tracker: Tracker, items: list[dict], rest: dict[str, float]
          ) -> tuple[Path, list[dict], list[dict]]:
    """Ultralytics' trainer with its defaults apart from size, length, seed, device and
    params `ultralytics`; plots off. Returns the last epoch's weights, the numbers
    Ultralytics reports per epoch and the check after each epoch. (On the CPU and
    Apple's MPS Ultralytics loads data in the main process whatever `workers` says.)"""
    from ultralytics import YOLO

    model = YOLO(str(base), task="pose")
    checks = add_tracking(model, tracker, items, rest, device, int(prm["imgsz"]),
                          int(prm.get("wandb_every", 10)))
    model.train(**ultralytics_args(prm, data_yaml, device, workdir, "train") | {
        "epochs": int(prm["epochs"]), "workers": int(prm["workers"]), "seed": int(prm["seed"]),
        "deterministic": True})
    save_dir = Path(model.trainer.save_dir)
    with open(save_dir / "results.csv", newline="", encoding="utf-8") as f:
        epochs = [{k.strip(): float(v) if v.strip() else None for k, v in row.items()}
                  for row in csv.DictReader(f)]
    return save_dir / "weights" / "last.pt", epochs, checks


def git_version() -> str:
    """The code's commit, "-dirty" if a tracked file other than GENERATED differs."""
    def git(*args: str) -> str:
        return subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True,
                              check=True).stdout.strip()

    try:
        head = git("describe", "--always", "--abbrev=7")
        changed = git("status", "--porcelain", "--untracked-files=no", "--", ".",
                      *(f":(exclude){p}" for p in GENERATED))
    except (OSError, subprocess.CalledProcessError):
        # No git (the Vertex AI image): the launcher passes the version it built from.
        return os.environ.get("ARCTRAC_GIT", "unknown")
    return head + ("-dirty" if changed else "")


def load_params(path: Path) -> dict:
    import yaml  # the eval extra

    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def flat(d: dict, prefix: str = "") -> dict:
    out = {}
    for k, v in d.items():
        if isinstance(v, dict):
            out |= flat(v, f"{prefix}{k}/")
        else:
            out[f"{prefix}{k}"] = v
    return out


def main() -> int:
    p = argparse.ArgumentParser(description="Fine-tune YOLO26-pose on UCO (params.yaml "
                                "uco.finetune); frames stay on the machine that runs it.")
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, help="clips_mp4 folder (default: the split's train "
                   "folder, or data/raw/uco-phyrehab/clips_mp4 without a split)")
    p.add_argument("--out", type=Path, help="weights file (default: "
                   "models/finetuned/<base>-pose-uco.pt)")
    p.add_argument("--metrics", type=Path, default=REPO / "metrics/uco_finetune.json")
    p.add_argument("--base", help="the YOLO26-pose to start from, e.g. yolo26s (default: params)")
    p.add_argument("--train-subjects", help="e.g. 0-11 or 0,1,2 (default: params)")
    p.add_argument("--val-subjects", help="e.g. 12-13 (default: params)")
    p.add_argument("--exercises", help="comma-separated (default: params)")
    p.add_argument("--cameras", help="comma-separated (default: params)")
    p.add_argument("--frame-step", type=int, help="default: params")
    p.add_argument("--epochs", type=int, help="default: params")
    p.add_argument("--device", help="auto, mps, cpu or a CUDA index (default: params)")
    p.add_argument("--wandb", action="store_true", help="log to W&B even if params say no")
    p.add_argument("--run-name", help="W&B run name (default: <base>-uco-finetune)")
    args = p.parse_args()

    params = load_params(args.params)
    prm = dict(params["uco"]["finetune"])
    for flag in ("base", "train_subjects", "val_subjects", "frame_step", "epochs", "device"):
        if getattr(args, flag) is not None:
            prm[flag] = getattr(args, flag)
    for flag in ("exercises", "cameras"):
        if getattr(args, flag) is not None:
            prm[flag] = [t.strip() for t in getattr(args, flag).split(",") if t.strip()]
    if args.train_subjects is not None or args.val_subjects is not None:
        # Explicit subjects (a quick test): not the params experiment, so no split.
        prm.pop("split", None)
        prm.setdefault("train_subjects", args.train_subjects)
        prm.setdefault("val_subjects", args.val_subjects)
        if not (prm.get("train_subjects") and prm.get("val_subjects")):
            sys.exit("give both --train-subjects and --val-subjects")
    chosen = uco.finetune_subjects(prm, REPO)
    train_s, val_s, test_s = chosen["train"], chosen["val"], chosen["test"]
    args.data = args.data or chosen["data"]
    far_arm = str(prm.get("far_arm_side_on", "pseudo"))
    if far_arm not in FAR_ARM:
        sys.exit(f"uco.finetune.far_arm_side_on must be one of {FAR_ARM}, not {far_arm!r}")
    if not train_s or not val_s or set(train_s) & set(val_s):
        sys.exit(f"train subjects {train_s} and val subjects {val_s} must be non-empty and "
                 "must not overlap")
    if gone := uco.missing_subjects(args.data, train_s + val_s):
        sys.exit(f"subject folder(s) {', '.join(gone)} missing under {args.data}: run make "
                 "data-pull")
    spec = pose_models.get(prm["base"])
    if spec.finetuned:
        sys.exit(f"{prm['base']} is already fine-tuned: start from a pretrained YOLO26-pose")
    if spec.family != "yolo":
        sys.exit(f"{prm['base']} is not a YOLO26-pose model (eval/pose_models.py)")
    base = REPO / "models" / spec.file
    if not base.is_file() or uco.sha256(base) != spec.sha256:
        sys.exit(f"{base} is missing or is not the pinned {spec.name} file: run make data-pull")
    out = args.out or REPO / "models" / "finetuned" / f"{spec.name}-pose-uco.pt"
    exercises = [str(e) for e in prm["exercises"]]
    cameras = [int(c) for c in prm["cameras"]]
    step, imgsz = int(prm["frame_step"]), int(prm["imgsz"])
    split_clips = {"train": uco.clips(args.data, exercises, train_s, cameras),
                   "val": uco.clips(args.data, exercises, val_s, cameras)}
    # Subjects the model never sees: the split's test subjects (not even in its train
    # folder), else everyone else on disk.
    unseen = test_s if test_s is not None else sorted(
        set(uco.subjects_in(args.data)) - set(train_s) - set(val_s), key=int)
    wb = params.get("wandb") or {}
    git = git_version()

    work = Path(tempfile.mkdtemp(prefix="arctrac-uco-finetune-"))
    seconds: dict[str, float] = {}
    tracker = Tracker()
    try:
        quiet_ultralytics(work / "ultralytics")
        import cv2
        import torch
        from ultralytics import YOLO

        device = pick_device(str(prm["device"]))
        versions = {"ultralytics": version("ultralytics"), "torch": torch.__version__,
                    "numpy": np.__version__, "opencv": cv2.__version__,
                    "python": platform.python_version(),
                    "machine": f"{platform.system()} {platform.machine()}"}
        print(f"fine-tuning {spec.name} on {device}: train subjects {train_s[0]}-{train_s[-1]}, "
              f"val {', '.join(val_s)}; work folder {work} (deleted at the end)", flush=True)
        label = yolo_predictor(YOLO(str(base), task="pose"), device, imgsz)
        start = time.perf_counter()
        data, built = work / "data", {}
        for split in ("train", "val"):
            built[split] = build_split(split_clips[split], data, split, label, step, imgsz,
                                       float(prm["pseudo_conf"]), far_arm == "hidden")
            c = built[split]["counts"]
            print(f"{split}: {c['frames']} frames from {c['videos']} videos "
                  f"({c['no_person']} without a person skipped)", flush=True)
            if not c["frames"]:
                sys.exit(f"no labelled {split} frames: check the selection")
        counts = {s: b["counts"] | {"subjects": train_s if s == "train" else val_s}
                  for s, b in built.items()}
        items, rest = built["val"]["items"], built["val"]["rest"]
        (work / "data.yaml").write_text(json.dumps({
            "path": str(data), "train": "images/train", "val": "images/val",
            "kpt_shape": [17, 3], "flip_idx": list(FLIP_IDX), "names": ["person"]}))
        seconds["labels"] = round(time.perf_counter() - start, 1)

        if args.wandb or wb.get("enabled"):
            tracker = Tracker.start(
                wb.get("project", "arctrac-cv-eval"), wb.get("entity"),
                args.run_name or f"{spec.name}-uco-finetune",
                flat({"settings": prm | {"train_subjects": train_s, "val_subjects": val_s,
                                         "test_subjects": test_s},
                      "data": {s: {k: v for k, v in c.items() if k != "subjects"}
                               for s, c in counts.items()},
                      "versions": versions}) | {
                    "base": spec.name, "base_sha256": spec.sha256, "device": device,
                    "git": git, "unseen_subjects": ",".join(unseen),
                    "params_yaml": json.dumps(params.get("uco", {}).get("finetune"))})
            tracker.table("data/videos", built["train"]["videos"] + built["val"]["videos"])
            tracker.table("data/keypoint_labels",
                          built["train"]["keypoints"] + built["val"]["keypoints"])

        start = time.perf_counter()
        baseline = baseline_val(base, work / "data.yaml", prm, device, work)
        base_check, base_records = check(label, items, rest)
        seconds["baseline"] = round(time.perf_counter() - start, 1)
        tracker.log({"epoch": 0, **{k: v for k, v in baseline.items() if k != "fitness"},
                     **check_numbers(base_check)})

        start = time.perf_counter()
        last, epochs, epoch_checks = train(base, work / "data.yaml", prm, device, work,
                                           tracker, items, rest)
        seconds["train"] = round(time.perf_counter() - start, 1)
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(last, out)

        start = time.perf_counter()
        final_check, final_records = check(
            yolo_predictor(YOLO(str(out), task="pose"), device, imgsz), items, rest)
        videos = video_rows(built["val"]["videos"],
                            {"base": base_records, "finetuned": final_records}, rest)
        seconds["final_check"] = round(time.perf_counter() - start, 1)
        weights_sha = uco.sha256(out)
        weights = str(out.relative_to(REPO)) if out.is_relative_to(REPO) else str(out)
        tracker.table("check/val_videos", videos)
        tracker.summary(flat({"val_check": {"base": base_check, "finetuned": final_check},
                              "seconds": seconds}) | {
            "weights/path": weights, "weights/sha256": weights_sha,
            "weights/remote": f"{REMOTE} (DVC; `make data-push` uploads it)"})
    finally:
        tracker.finish()
        shutil.rmtree(work, ignore_errors=True)

    result = {
        "base": spec.name, "base_sha256": spec.sha256,
        "weights": weights, "weights_sha256": weights_sha,
        "settings": prm | {"train_subjects": train_s, "val_subjects": val_s,
                           "test_subjects": test_s},
        "unseen_subjects": unseen,
        "data": counts,
        "device": device, "seconds": seconds,
        "baseline_val": baseline,
        "epochs": epochs,
        "epoch_checks": [{"epoch": 0, **base_check}] + epoch_checks,
        "val_check": {"subjects": val_s, "base": base_check, "finetuned": final_check},
        "val_videos": videos,
        "versions": versions,
        "git": git,
        "wandb_run": tracker.url,
    }
    args.metrics.parent.mkdir(parents=True, exist_ok=True)
    with open(args.metrics, "w", encoding="utf-8", newline="\n") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
        f.write("\n")
    b, t = base_check, final_check
    elbow = lambda c, arm: (c["elbow_confidence_side_on"][arm] or {}).get("median")  # noqa: E731
    print(f"wrote {out} and {args.metrics}\nval subjects {', '.join(val_s)}, marked arm vs UCO: "
          f"PCK@0.2 {b['pck_0_2']} -> {t['pck_0_2']}; median px "
          + ", ".join(f"{j} {b['median_px'][j]} -> {t['median_px'][j]}" for j in uco.JOINTS)
          + f"; side-on elbow confidence, marked {elbow(b, 'marked')} -> {elbow(t, 'marked')}, "
          f"other {elbow(b, 'other')} -> {elbow(t, 'other')}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
