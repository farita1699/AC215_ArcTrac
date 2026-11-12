"""CPU speed of every pretrained pose model under the same conditions: one process, one
inference thread, the same videos, the models one after another. Nothing is trained
here. A fine-tuned model (<base>_uco) is not timed: it is its base's network with other
weights, so its base's speed applies.

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/uco_speed.py [--models full,yolo26n]

Each video runs through ArcTrac's unchanged app/pose.extract, as the service does (the
comparison models with only the landmarker swapped, eval/coco_pose.py), and two times
are recorded per sampled frame:

- model: time inside the landmarker's detect_for_video, the same measurement for every
  family. It covers each model's own pre- and post-processing (MediaPipe's tracking,
  YOLO26's letterbox and NMS, MoveNet's crop around the previous body) but not video
  decoding or per-video set-up.
- total: the whole pose.extract call, decoding included, plus the per-video set-up and
  tear-down each family has here. MediaPipe builds and closes a landmarker for every
  video (~0.1 s and ~0.7 s, as the service does per request); the comparison adapters
  keep their model loaded between videos in one process.

uco_poses.py also times every video, but with several processes sharing the CPU and
each model extracted at a different time (other load, battery power), so its numbers
do not compare models; this benchmark does. Run it on mains power with nothing else
busy. Writes metrics/uco_speed.json: per model, the median of each time over the videos,
plus the videos, CPU and library versions."""

import argparse
import json
import platform
import statistics
import subprocess
import sys
import time
from contextlib import contextmanager, nullcontext
from importlib.metadata import version
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import pose  # noqa: E402
from eval import coco_pose, pose_models, uco  # noqa: E402
from eval.uco_poses import RUNTIMES, load_params  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
# One volunteer's left-arm flexion seen by all five cameras: ~2,000 sampled frames per model.
EXERCISE, SUBJECT, CAMERAS = "09", "1", (0, 1, 2, 3, 4)


class Timed:
    """A landmarker that adds up the time spent in detect_for_video."""

    def __init__(self, inner):
        self.inner, self.seconds = inner, 0.0

    def __enter__(self):
        self.inner.__enter__()
        return self

    def __exit__(self, *exc):
        return self.inner.__exit__(*exc)

    def detect_for_video(self, image, t_ms):
        start = time.perf_counter()
        try:
            return self.inner.detect_for_video(image, t_ms)
        finally:
            self.seconds += time.perf_counter() - start


@contextmanager
def timed_landmarkers(made: list):
    """app.pose.vision, whichever landmarker it holds (MediaPipe's or a swapped one),
    with each new landmarker wrapped in Timed and appended to `made`."""
    vision = pose.vision
    create = vision.PoseLandmarker.create_from_options

    def timed_create(options):
        landmarker = Timed(create(options))
        made.append(landmarker)
        return landmarker

    pose.vision = SimpleNamespace(
        PoseLandmarkerOptions=vision.PoseLandmarkerOptions, RunningMode=vision.RunningMode,
        PoseLandmarker=SimpleNamespace(create_from_options=timed_create))
    try:
        yield
    finally:
        pose.vision = vision


def run_video(spec: pose_models.PoseModel, model_path: Path, video: Path,
              target_fps: float) -> tuple[float, float, int]:
    """Total seconds, seconds inside the model, and sampled frames for one video."""
    made: list[Timed] = []
    swap = nullcontext() if spec.family == "mediapipe" else coco_pose.swapped(spec.family)
    with swap, timed_landmarkers(made):
        start = time.perf_counter()
        result = pose.extract(video, model_path=str(model_path), target_fps=target_fps)
        total = time.perf_counter() - start
    return total, sum(t.seconds for t in made), len(result.frames)


def time_model(spec: pose_models.PoseModel, model_path: Path, videos: list[Path],
               target_fps: float) -> dict:
    """One untimed warm-up video (loads the libraries, and the comparison models and
    Ultralytics' predictor), then every video timed once."""
    run_video(spec, model_path, videos[0], target_fps)
    model, total = {}, {}
    for video in videos:
        seconds, inside, frames = run_video(spec, model_path, video, target_fps)
        model[video.stem] = round(1000 * inside / frames, 2)
        total[video.stem] = round(1000 * seconds / frames, 2)
    return {"model_ms_per_frame": round(statistics.median(model.values()), 2),
            "total_ms_per_frame": round(statistics.median(total.values()), 2),
            "per_video": {"model": model, "total": total}}


def cpu_name() -> str:
    """The processor's marketing name where the OS tells it, else the architecture."""
    try:
        if platform.system() == "Darwin":
            return subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"],
                                  capture_output=True, text=True, check=True).stdout.strip()
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.startswith("model name"):
                return line.split(":", 1)[1].strip()
    except (OSError, subprocess.CalledProcessError):
        pass
    return platform.machine()


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, default=REPO / "data/raw/uco-phyrehab/clips_mp4")
    p.add_argument("--models-dir", type=Path, default=REPO / "models")
    p.add_argument("--out", type=Path, default=REPO / "metrics/uco_speed.json")
    p.add_argument("--models", help="comma-separated (default: params models + yolo + movenet)")
    args = p.parse_args()

    prm = load_params(args.params)["uco"]
    names = ([m.strip() for m in args.models.split(",") if m.strip()] if args.models
             else pose_models.selected(prm))
    if tuned := [m for m in names if pose_models.get(m).finetuned]:
        sys.exit(f"{', '.join(tuned)}: a fine-tuned model is its base's network with other "
                 "weights, so its base's speed applies; time "
                 + ", ".join(pose_models.get(m).base for m in tuned) + " instead")
    videos = [c.video for c in uco.clips(args.data, [EXERCISE], [SUBJECT], CAMERAS)]
    if len(videos) != len(CAMERAS):
        sys.exit(f"exercise {EXERCISE}, subject {SUBJECT}: found {len(videos)} of "
                 f"{len(CAMERAS)} videos under {args.data}; run make data-pull")
    target_fps = float(prm["target_fps"])
    libraries = ("mediapipe", "opencv-contrib-python", "numpy",
                 *dict.fromkeys(lib for libs in RUNTIMES.values() for lib in libs))
    out = {"what": "median ms per sampled frame over the videos; model = inside the "
                   "landmarker, total = app/pose.extract with decoding and per-video set-up; "
                   "one process, one inference thread, models back to back",
           "videos": [f"{EXERCISE}/{SUBJECT}/{v.name}" for v in videos],
           "machine": f"{platform.system()} {platform.machine()}", "cpu": cpu_name(),
           "python": platform.python_version(),
           "libraries": {lib.replace("-", "_"): version(lib) for lib in libraries},
           "models": {}}
    for name in names:
        spec = pose_models.get(name)
        model_path = args.models_dir / spec.file
        if not model_path.is_file() or uco.sha256(model_path) != spec.sha256:
            sys.exit(f"{model_path} is missing or not the pinned file: run make data-pull")
        out["models"][name] = time_model(spec, model_path, videos, target_fps)
        m = out["models"][name]
        print(f"{name}: model {m['model_ms_per_frame']} ms/frame, total "
              f"{m['total_ms_per_frame']} ms/frame", flush=True)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
