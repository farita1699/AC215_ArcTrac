"""Run a pretrained MediaPipe Pose Landmarker over UCO videos through ArcTrac's
own app/pose.py (unchanged) and cache the landmarks. Nothing is trained.

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/uco_poses.py --model full [--subjects 0,1,2] [--force]

Selection, sampling rate and worker count come from params.yaml (`uco:`); the
flags override them. `workers: auto` uses half the CPU cores. One file per video lands in
data/processed/uco-phyrehab/poses/<model>/<exercise>_<subject>_cam<N>.npz (see
uco.save_pose), plus manifest.json with the model's sha256 and library versions.

Extraction is the slow step (all flexion videos, three models: ~17-20 min with 6
workers on a 12-core Apple-silicon Mac; longer with fewer cores) while scoring
changes often, so uco_eval.py reads this cache, not the videos. Existing files
are kept unless --force, or unless they were made by a different model file,
mediapipe version, pose.py or frame rate (uco_eval.py refuses those too)."""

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
from eval import uco  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
# Release 1, float16: the files services/cv-pipeline/Dockerfile downloads.
MODEL_URL = ("https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
             "pose_landmarker_{m}/float16/1/pose_landmarker_{m}.task")
MODEL_SHA256 = {
    "lite": "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
    "full": "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
    "heavy": "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b",
}


def load_params(path: Path) -> dict:
    import yaml  # the eval extra

    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def csv_list(text: str | None) -> list[str] | None:
    return None if text is None else [t.strip() for t in text.split(",") if t.strip()]


def worker_count(value) -> int:
    """params/CLI workers: a number, or "auto" for half the CPU cores (MediaPipe uses
    more than one thread per process, so one process per core oversubscribes)."""
    if str(value) == "auto":
        return max(1, (os.cpu_count() or 2) // 2)
    return max(1, int(value))


def stamp(model: str, model_path: Path, target_fps: float) -> dict[str, str]:
    """What must match for a cached file to be reused."""
    return {
        "model": model,
        "model_sha256": uco.sha256(model_path),
        "mediapipe": version("mediapipe"),
        "pose_py_sha256": uco.sha256(Path(pose.__file__)),
        "target_fps": str(float(target_fps)),
    }


def is_current(path: Path, want: dict[str, str]) -> bool:
    try:
        have = uco.load_pose(path, tuple(want))
    except Exception:  # unreadable, or written before a stamp field existed
        return False
    return all(str(have[k]) == v for k, v in want.items())


def extract_one(job: tuple[str, str, str, float, dict]) -> tuple[str, int, float]:
    """Worker: one video -> one cache file. pose.extract opens its own landmarker,
    so each worker process holds exactly one at a time."""
    video, out, model_path, target_fps, fields = job
    start = time.perf_counter()
    result = pose.extract(Path(video), model_path=model_path, target_fps=target_fps)
    seconds = time.perf_counter() - start
    uco.save_pose(Path(out), result, seconds, fields)
    return Path(out).name, len(result.frames), seconds


def write_manifest(folder: Path, want: dict[str, str], model_file: Path) -> dict:
    """Summary of every cache file in the folder, for the report and W&B."""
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
        "model_url": MODEL_URL.format(m=want["model"]),
        "opencv": version("opencv-contrib-python"),
        "numpy": version("numpy"),
        "python": platform.python_version(),
        "machine": f"{platform.system()} {platform.machine()}",
        "workers": sorted(workers),  # parallel processes share the CPU: ms/frame depends on it
        "videos": len(files),
        "sampled_frames": int(frames),
        "ms_per_frame": round(1000 * seconds / frames, 2) if frames else None,
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n",
                                          encoding="utf-8", newline="\n")
    return manifest


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--model", required=True, choices=sorted(MODEL_SHA256))
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, default=REPO / "data/raw/uco-phyrehab/clips_mp4")
    p.add_argument("--models-dir", type=Path, default=REPO / "models")
    p.add_argument("--out", type=Path, default=REPO / "data/processed/uco-phyrehab/poses")
    p.add_argument("--exercises", help="comma-separated, e.g. 09,13 (default: params)")
    p.add_argument("--subjects", help="comma-separated or 'all' (default: params)")
    p.add_argument("--cameras", help="comma-separated, e.g. 3,4 (default: params)")
    p.add_argument("--workers", help="processes, or auto (default: params)")
    p.add_argument("--force", action="store_true", help="re-extract existing files")
    args = p.parse_args()

    prm = load_params(args.params)["uco"]
    exercises = csv_list(args.exercises) or prm["exercises"]
    subjects = "all" if args.subjects == "all" else csv_list(args.subjects) or prm["subjects"]
    cameras = csv_list(args.cameras) or prm["cameras"]
    workers = worker_count(args.workers or prm["workers"])
    target_fps = float(prm["target_fps"])
    if gone := uco.missing_subjects(args.data, subjects):
        sys.exit(f"subject folder(s) {', '.join(gone)} missing under {args.data}: run make "
                 "data-pull (a partial copy would be cached as if it were the whole dataset)")

    model_path = args.models_dir / f"pose_landmarker_{args.model}.task"
    if not model_path.is_file():
        sys.exit(f"{model_path} is missing: run `dvc pull` (or `dvc update`) for "
                 f"{model_path}.dvc, or download {MODEL_URL.format(m=args.model)}")
    want = stamp(args.model, model_path, target_fps)
    if want["model_sha256"] != MODEL_SHA256[args.model]:
        sys.exit(f"{model_path} has sha256 {want['model_sha256']}, not the pinned release-1 "
                 f"{MODEL_SHA256[args.model]}; refusing to cache landmarks from another model")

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

    start = time.perf_counter()
    if todo:
        # spawn: a fresh interpreter per worker, no forked MediaPipe/OpenCV state
        with multiprocessing.get_context("spawn").Pool(workers) as pool:
            for n, (name, frames, secs) in enumerate(pool.imap_unordered(extract_one, todo), 1):
                print(f"  [{n}/{len(todo)}] {name}: {frames} frames, "
                      f"{1000 * secs / max(frames, 1):.1f} ms/frame", flush=True)
    manifest = write_manifest(folder, want, model_path)
    print(f"{args.model}: done in {time.perf_counter() - start:.0f} s; {manifest['videos']} files, "
          f"{manifest['ms_per_frame']} ms/frame (mediapipe {want['mediapipe']})", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
