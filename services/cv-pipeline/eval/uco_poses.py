"""Run a pose model over UCO videos through ArcTrac's own app/pose.py (unchanged) and
cache the landmarks. Nothing is trained here.

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/uco_poses.py --model full [--subjects 0,1,2] [--force]

--model names a model in eval/pose_models.py: MediaPipe Pose Landmarker lite, full or
heavy (ArcTrac's model, which pose.py runs as in production) or, for comparison,
YOLO26-pose yolo26n/s/m or MoveNet movenet_lightning/thunder, which run inside the
same pose.py with only its landmarker swapped (eval/coco_pose.py). <base>_uco names
the YOLO26-pose fine-tuned on UCO by stage uco-finetune (eval/uco_finetune.py): its file
must have the sha256 that run recorded in metrics/uco_finetune.json, whose train and
val subjects must be params `uco.finetune`'s, and it is run only on the other subjects
(by default the params selection without them; a --subjects that names one is refused).

Selection, sampling rate and worker count come from params.yaml (`uco:`); the
flags override them. `workers: auto` uses half the CPU cores. One file per video lands in
data/processed/uco-phyrehab/poses/<model>/<exercise>_<subject>_cam<N>.npz (see
uco.save_pose), plus manifest.json with the model's sha256 and library versions.

Extraction is the slow step (all 270 flexion videos with 6 workers on a 12-core
Apple-silicon Mac, measured: ~6 min per MediaPipe model, 3-10 min per MoveNet model and
about 20-25 / 40 / 80 min for YOLO26 n / s / m; longer with fewer cores) while scoring
changes often, so uco_eval.py reads this cache, not the videos. Existing files are
kept unless --force, or unless they were made by a different model file, mediapipe
version, pose.py, frame rate or, for YOLO26 and MoveNet, ultralytics/torch or
ai-edge-litert version or adapter file (uco_eval.py refuses those too). OpenCV, which
decodes every video, and numpy are recorded in manifest.json but not stamped: a lock
change to either is caught by `dvc repro` (uv.lock is a stage dependency), not here.
The per-video seconds stored with the landmarks are extraction timings from whichever
session made the file; uco_speed.py measures speed for comparing models.

A run with the params selection (no --exercises/--subjects/--cameras) also deletes the
model's files outside it, so the DVC-tracked folder, kept between runs (`persist` in
dvc.yaml), always holds exactly the params selection (for a fine-tuned model: without
its train and val subjects)."""

import argparse
import json
import multiprocessing
import os
import platform
import sys
import time
from importlib.metadata import version
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import pose  # noqa: E402
from eval import coco_pose, pose_models, uco  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
# The library that runs each comparison family (MediaPipe runs inside pose.py itself).
RUNTIMES = {"yolo": ("ultralytics", "torch"), "movenet": ("ai-edge-litert",)}


def load_params(path: Path) -> dict:
    import yaml  # the eval extra

    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def csv_list(text: str | None) -> list[str] | None:
    return None if text is None else [t.strip() for t in text.split(",") if t.strip()]


# Settings a run may set differently from params uco.finetune and still be its run:
# the Vertex AI job passes --device 0 for its GPU.
RUN_ONLY = ("device",)


def finetune_split(finetune: dict, repo: Path = REPO) -> dict:
    """params uco.finetune's subjects (uco.finetune_subjects: its split file's folds, or
    its subject lists), stopping when they are unusable or empty."""
    try:
        chosen = uco.finetune_subjects(finetune, repo)
    except (KeyError, ValueError, OSError) as exc:
        sys.exit(f"params uco.finetune gives no usable subjects ({exc})")
    if not chosen["train"] or not chosen["val"]:
        sys.exit("params uco.finetune gives no train or val subjects")
    return chosen


def finetune_record(spec: pose_models.PoseModel, prm: dict, metrics_path: Path) -> dict:
    """What the training run of a fine-tuned model recorded (eval/uco_finetune.py writes
    metrics/uco_finetune.json), checked against the model and params `uco.finetune`:
    the same base, the same weights file, the same train, val (and, with a split, test)
    subjects and the same settings, so a quick test run of the training script is never
    scored as the params experiment. Returns {"sha256": the weights' sha256 that run
    recorded, "excluded": its train and val subjects, "train", "val", "test" (the split's
    test subjects, or None), "record": the whole file}."""
    if not metrics_path.is_file():
        sys.exit(f"{metrics_path} is missing: run `make finetune-yolo`, or `dvc pull` the "
                 f"uco-finetune outputs (models/{spec.file} and metrics/uco_finetune.json)")
    record = json.loads(metrics_path.read_text(encoding="utf-8"))
    if not prm.get("finetune"):
        sys.exit(f"{spec.name} is fine-tuned, but params.yaml has no uco.finetune")
    if record.get("base") != spec.base or prm["finetune"].get("base") != spec.base:
        sys.exit(f"{metrics_path} was trained from {record.get('base')} and params "
                 f"uco.finetune.base is {prm['finetune'].get('base')}; {spec.name} needs "
                 f"{spec.base} for both")
    if record.get("weights") != f"models/{spec.file}" or not record.get("weights_sha256"):
        sys.exit(f"{metrics_path} describes the weights {record.get('weights')}, not "
                 f"models/{spec.file}")
    settings = record.get("settings") or {}
    chosen = finetune_split(prm["finetune"])
    train, val, test = chosen["train"], chosen["val"], chosen["test"]
    have = [uco.subject_list(settings.get(k) or []) for k in
            ("train_subjects", "val_subjects", "test_subjects")]
    if not (have[0] and have[1]) or have[:2] != [train, val] or (
            test is not None and have[2] != test):
        sys.exit(f"{metrics_path} was trained on subjects {', '.join(have[0]) or 'none'} (val "
                 f"{', '.join(have[1]) or 'none'}), not params uco.finetune's "
                 f"{', '.join(train)} (val {', '.join(val)}): run `make finetune-yolo` before "
                 f"scoring {spec.name}")
    subjects = ("train_subjects", "val_subjects", "test_subjects")  # compared above
    if diff := sorted(k for k, v in prm["finetune"].items()
                      if k not in RUN_ONLY + subjects and settings.get(k) != v):
        sys.exit(f"{metrics_path} was trained with other settings than params uco.finetune "
                 f"({', '.join(diff)}): a test run is not the params experiment; run "
                 f"`make finetune-yolo` before scoring {spec.name}")
    return {"sha256": record["weights_sha256"],
            "excluded": sorted(set(train) | set(val), key=int),
            "train": train, "val": val, "test": test, "record": record}


def subject_selection(flag: str | None, params_subjects, excluded=()) -> list[str] | str:
    """The --subjects flag ("all" or comma-separated), else params `subjects`. For a
    fine-tuned model, `excluded` holds its train and val subjects: the default is then
    the params selection without them, and a flag that names one of them is refused."""
    chosen = "all" if flag == "all" else csv_list(flag) or None
    if not excluded:
        return chosen or params_subjects
    if chosen is not None:
        named = uco.SUBJECTS if chosen == "all" else chosen
        if seen := sorted(set(named) & set(excluded), key=int):
            sys.exit(f"subject(s) {', '.join(seen)} trained or validated the fine-tuned model; "
                     "it is run only on the others")
        return chosen
    named = uco.SUBJECTS if params_subjects in (None, "all") else [str(s) for s in params_subjects]
    left = [s for s in named if s not in set(excluded)]
    if not left:
        sys.exit("the params subjects are all train or val subjects of the fine-tuned model")
    return left


def worker_count(value) -> int:
    """params/CLI workers: a number, or "auto" for half the CPU cores (MediaPipe uses
    more than one thread per process, so one process per core oversubscribes)."""
    if str(value) == "auto":
        return max(1, (os.cpu_count() or 2) // 2)
    return max(1, int(value))


def runtime_stamp(spec: pose_models.PoseModel) -> dict[str, str]:
    """What besides the model file and the frame rate made a cache file's landmarks:
    mediapipe and app/pose.py for every model (pose.py decodes and samples the video),
    plus a comparison model's runtime libraries and adapter (eval/coco_pose.py)."""
    out = {"mediapipe": version("mediapipe"), "pose_py_sha256": uco.sha256(Path(pose.__file__))}
    if spec.family != "mediapipe":
        # Release only: a local build label (Linux's torch "2.15.0+cpu") names the wheel,
        # not the version, so landmarks made on a Mac still match.
        out |= {lib.replace("-", "_"): version(lib).split("+")[0] for lib in RUNTIMES[spec.family]}
        out["adapter_sha256"] = uco.sha256(Path(coco_pose.__file__))
    return out


def stamp(spec: pose_models.PoseModel, model_path: Path, target_fps: float) -> dict[str, str]:
    """What must match for a cached file to be reused."""
    return {"model": spec.name, "model_sha256": uco.sha256(model_path), **runtime_stamp(spec),
            "target_fps": str(float(target_fps))}


def is_current(path: Path, want: dict[str, str]) -> bool:
    try:
        have = uco.load_pose(path, tuple(want))
    except Exception:  # unreadable, or written before a stamp field existed
        return False
    return all(str(have[k]) == v for k, v in want.items())


def extract_one(job: tuple[str, str, str, float, dict]) -> tuple[str, int, float]:
    """Worker: one video -> one cache file. pose.extract opens its own landmarker,
    so each worker process holds exactly one at a time. A comparison model runs inside
    the same pose.extract with only the landmarker swapped."""
    video, out, model_path, target_fps, fields = job
    family = pose_models.get(fields["model"]).family
    start = time.perf_counter()
    if family == "mediapipe":
        result = pose.extract(Path(video), model_path=model_path, target_fps=target_fps)
    else:
        with coco_pose.swapped(family):
            result = pose.extract(Path(video), model_path=model_path, target_fps=target_fps)
    seconds = time.perf_counter() - start
    uco.save_pose(Path(out), result, seconds, fields)
    return Path(out).name, len(result.frames), seconds


def write_manifest(folder: Path, want: dict[str, str], model_file: Path,
                   spec: pose_models.PoseModel, trained: dict | None = None) -> dict:
    """Summary of every cache file in the folder, for the report and W&B. trained: a
    fine-tuned model's finetune_record."""
    files = sorted(folder.glob("*.npz"))
    frames = seconds = 0.0
    workers = set()
    for p in files:
        d = uco.load_pose(p, ("t_ms", "seconds", "workers"))
        frames += len(d["t_ms"])
        seconds += d["seconds"]
        workers.add(int(d["workers"]))
    manifest = {
        **want,
        "model_file": model_file.name,
        "model_url": spec.url or "made by stage uco-finetune (eval/uco_finetune.py)",
        "opencv": version("opencv-contrib-python"),
        "numpy": version("numpy"),
        "python": platform.python_version(),
        "machine": f"{platform.system()} {platform.machine()}",
        "workers": sorted(workers),  # parallel processes share the CPU: ms/frame depends on it
        "videos": len(files),
        "sampled_frames": int(frames),
        "ms_per_frame": round(1000 * seconds / frames, 2) if frames else None,
    }
    if trained is not None:
        manifest |= {"base": spec.base, "trained_weights_sha256": trained["sha256"],
                     "trained_subjects": trained["excluded"]}
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n",
                                          encoding="utf-8", newline="\n")
    return manifest


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--model", required=True, choices=list(pose_models.MODELS))
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, default=REPO / "data/raw/uco-phyrehab/clips_mp4")
    p.add_argument("--models-dir", type=Path, default=REPO / "models")
    p.add_argument("--finetune-metrics", type=Path, default=REPO / "metrics/uco_finetune.json",
                   help="the training record of a fine-tuned --model (eval/uco_finetune.py)")
    p.add_argument("--out", type=Path, default=REPO / "data/processed/uco-phyrehab/poses")
    p.add_argument("--exercises", help="comma-separated, e.g. 09,13 (default: params)")
    p.add_argument("--subjects", help="comma-separated or 'all' (default: params)")
    p.add_argument("--cameras", help="comma-separated, e.g. 3,4 (default: params)")
    p.add_argument("--workers", help="processes, or auto (default: params)")
    p.add_argument("--force", action="store_true", help="re-extract existing files")
    args = p.parse_args()

    prm = load_params(args.params)["uco"]
    spec = pose_models.get(args.model)
    trained = finetune_record(spec, prm, args.finetune_metrics) if spec.finetuned else None
    exercises = csv_list(args.exercises) or prm["exercises"]
    subjects = subject_selection(args.subjects, prm["subjects"],
                                 trained["excluded"] if trained else ())
    cameras = csv_list(args.cameras) or prm["cameras"]
    workers = worker_count(args.workers or prm["workers"])
    target_fps = float(prm["target_fps"])
    if gone := uco.missing_subjects(args.data, subjects):
        sys.exit(f"subject folder(s) {', '.join(gone)} missing under {args.data}: run make "
                 "data-pull (a partial copy would be cached as if it were the whole dataset)")

    model_path = args.models_dir / spec.file
    if not model_path.is_file():
        sys.exit(f"{model_path} is missing: made by stage uco-finetune, so run `dvc pull "
                 "uco-finetune` or `make finetune-yolo`" if trained else
                 f"{model_path} is missing: run `dvc pull` (or `dvc update`) for "
                 f"{model_path}.dvc, or download {spec.url}")
    want = stamp(spec, model_path, target_fps)
    expected = trained["sha256"] if trained else spec.sha256
    if want["model_sha256"] != expected:
        sys.exit(f"{model_path} has sha256 {want['model_sha256']}, not the "
                 + (f"{expected} its training run recorded in {args.finetune_metrics}"
                    if trained else f"pinned {expected}")
                 + "; refusing to cache landmarks from another model")

    folder = args.out / args.model
    folder.mkdir(parents=True, exist_ok=True)
    todo = []
    selected = uco.clips(args.data, exercises, subjects, cameras)
    for clip in selected:
        out = uco.pose_file(args.out, args.model, clip)
        if args.force or not is_current(out, want):
            todo.append((str(clip.video), str(out), str(model_path), target_fps,
                         want | {"workers": str(workers)}))
    print(f"{args.model}: {len(selected)} videos selected, {len(selected) - len(todo)} cached, "
          f"{len(todo)} to extract with {workers} worker(s)", flush=True)
    if not (args.exercises or args.subjects or args.cameras):
        keep = {uco.pose_file(args.out, args.model, clip).name for clip in selected}
        stale = sorted(f for f in folder.glob("*.npz") if f.name not in keep)
        for f in stale:
            f.unlink()
        if stale:
            print(f"{args.model}: removed {len(stale)} file(s) outside the params selection, "
                  f"e.g. {stale[0].name}", flush=True)

    start = time.perf_counter()
    if todo:
        # spawn: a fresh interpreter per worker, no forked MediaPipe/OpenCV state
        with multiprocessing.get_context("spawn").Pool(workers) as pool:
            for n, (name, frames, secs) in enumerate(pool.imap_unordered(extract_one, todo), 1):
                print(f"  [{n}/{len(todo)}] {name}: {frames} frames, "
                      f"{1000 * secs / max(frames, 1):.1f} ms/frame", flush=True)
    manifest = write_manifest(folder, want, model_path, spec, trained)
    runtime = ", ".join(f"{k} {v}" for k, v in runtime_stamp(spec).items() if "sha256" not in k)
    print(f"{args.model}: done in {time.perf_counter() - start:.0f} s; {manifest['videos']} files, "
          f"{manifest['ms_per_frame']} ms/frame ({runtime})", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
