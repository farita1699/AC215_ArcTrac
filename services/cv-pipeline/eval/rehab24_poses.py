"""Run a pretrained pose model over REHAB24-6 videos through ArcTrac's own app/pose.py
(unchanged) and cache the landmarks. Nothing is trained.

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/rehab24_poses.py --model full [--subjects 1,2] [--force]

The same cache format, stamps and reuse rules as uco_poses.py (one .npz per video in
data/processed/rehab24-6/poses/<model>/<video_id>_cam<N>.npz plus manifest.json):
a file is kept while its model file, mediapipe version, app/pose.py and frame rate
still match. Selection, sampling rate and worker count come from params.yaml
(`rehab24:`); the flags override them. Camera18's videos are stored portrait and are
decoded as such, like a phone recording held upright.

The abduction videos run 36-165 s each (26 videos per model), so one MediaPipe model
takes a few minutes with several processes."""

import argparse
import multiprocessing
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from eval import pose_models, rehab24, uco  # noqa: E402
from eval.uco_poses import (  # noqa: E402
    csv_list, extract_one, is_current, load_params, stamp, worker_count, write_manifest,
)

REPO = Path(__file__).resolve().parents[3]


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--model", required=True, choices=list(pose_models.MODELS))
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, default=REPO / "data/raw/rehab24-6")
    p.add_argument("--models-dir", type=Path, default=REPO / "models")
    p.add_argument("--out", type=Path, default=REPO / "data/processed/rehab24-6/poses")
    p.add_argument("--exercises", help="comma-separated, e.g. 1 (default: params)")
    p.add_argument("--subjects", help="comma-separated or 'all' (default: params)")
    p.add_argument("--cameras", help="comma-separated, e.g. 17 (default: params)")
    p.add_argument("--workers", help="processes, or auto (default: params)")
    p.add_argument("--force", action="store_true", help="re-extract existing files")
    args = p.parse_args()

    prm = load_params(args.params)["rehab24"]
    exercises = csv_list(args.exercises) or prm["exercises"]
    subjects = "all" if args.subjects == "all" else csv_list(args.subjects) or prm["subjects"]
    cameras = csv_list(args.cameras) or prm["cameras"]
    workers = worker_count(args.workers or prm["workers"])
    target_fps = float(prm["target_fps"])

    seg_path = args.data / "Segmentation.csv"
    if not seg_path.is_file():
        sys.exit(f"{seg_path} is missing: run make data-pull (docs/DATA_VERSIONING.md)")
    seg = rehab24.read_segmentation(seg_path)
    selected = rehab24.clips(args.data, seg, exercises, subjects, cameras)
    if gone := rehab24.missing_videos(selected):
        sys.exit(f"{len(gone)} video(s) of the selection missing, e.g. {gone[0]}: run make "
                 "data-pull (a partial copy would be cached as if it were the whole dataset)")

    spec = pose_models.get(args.model)
    model_path = args.models_dir / spec.file
    if not model_path.is_file():
        sys.exit(f"{model_path} is missing: run `dvc pull` (or `dvc update`) for "
                 f"{model_path}.dvc, or download {spec.url}")
    want = stamp(spec, model_path, target_fps)
    if want["model_sha256"] != spec.sha256:
        sys.exit(f"{model_path} has sha256 {want['model_sha256']}, not the pinned "
                 f"{spec.sha256}; refusing to cache landmarks from another model")

    folder = args.out / args.model
    folder.mkdir(parents=True, exist_ok=True)
    todo = []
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
        with multiprocessing.get_context("spawn").Pool(workers) as pool:
            for n, (name, frames, secs) in enumerate(pool.imap_unordered(extract_one, todo), 1):
                print(f"  [{n}/{len(todo)}] {name}: {frames} frames, "
                      f"{1000 * secs / max(frames, 1):.1f} ms/frame", flush=True)
    manifest = write_manifest(folder, want, model_path, spec)
    print(f"{args.model}: done in {time.perf_counter() - start:.0f} s; {manifest['videos']} files, "
          f"{manifest['ms_per_frame']} ms/frame", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
