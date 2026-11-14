"""Vertex AI smoke test (make finetune-yolo-smoke; eval/vertex_finetune.py --smoke).

Proves the container, GPU, W&B secret, W&B logging and output path work before any UCO
frame is used. It reads no UCO data: it trains the base YOLO26-pose (pulled by
vertex/entrypoint.sh) for one epoch on random-noise images with random pose labels,
made in a temporary folder that is deleted at the end. The data loader uses the params'
batch, image size and workers, so a small /dev/shm shows up here too. Ultralytics is
kept offline and logs nothing itself (eval/uco_finetune.quiet_ultralytics). Only numbers
go to W&B: run <base>-vertex-smoke, job type smoke.

Writes smoke.json (ok, torch and CUDA versions, GPU, driver, seconds per image, /dev/shm
size, W&B run URL, the weights' sha256) and the weights (<base>-pose-smoke.pt) to --out,
by default $AIP_MODEL_DIR. On this machine it can run without a GPU or W&B:

    uv run --no-sync python vertex/smoke.py --device cpu --no-wandb --out /tmp/smoke
"""

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import time
from importlib.metadata import version
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from eval import pose_models, uco, uco_finetune  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
SIZE = (640, 480)  # width, height of the random images


def gcs_path(uri: str) -> Path:
    """gs://bucket/path as the job's Cloud Storage mount, /gcs/bucket/path."""
    return Path("/gcs/" + uri.removeprefix("gs://")) if uri.startswith("gs://") else Path(uri)


def random_person(rng: np.random.Generator, width: int, height: int):
    """A random box (x0, y0, x1, y1) inside the frame and 17 visible keypoints inside it."""
    x0, y0 = rng.uniform(0, width * 0.5), rng.uniform(0, height * 0.4)
    x1 = min(x0 + rng.uniform(width * 0.2, width * 0.5), width - 1)
    y1 = min(y0 + rng.uniform(height * 0.3, height * 0.6), height - 1)
    xy = np.column_stack([rng.uniform(x0, x1, 17), rng.uniform(y0, y1, 17)])
    return (x0, y0, x1, y1), xy, np.full(17, 2)


def random_dataset(root: Path, n: int, seed: int = 0, size: tuple[int, int] = SIZE) -> Path:
    """n random-noise images, a quarter for validation, each with one random person in
    Ultralytics' pose format. Returns the data.yaml; no real image is involved."""
    import cv2

    rng = np.random.default_rng(seed)
    width, height = size
    n_val = max(1, n // 4)
    for i in range(n):
        split = "val" if i < n_val else "train"
        (root / "images" / split).mkdir(parents=True, exist_ok=True)
        (root / "labels" / split).mkdir(parents=True, exist_ok=True)
        image = rng.integers(0, 256, (height, width, 3), dtype=np.uint8)
        box, xy, vis = random_person(rng, width, height)
        cv2.imwrite(str(root / "images" / split / f"{i:03d}.jpg"), image)
        (root / "labels" / split / f"{i:03d}.txt").write_text(
            uco_finetune.label_line(box, xy, vis, width, height) + "\n")
    data = root / "data.yaml"
    data.write_text(json.dumps({
        "path": str(root), "train": "images/train", "val": "images/val",
        "kpt_shape": [17, 3], "flip_idx": list(uco_finetune.FLIP_IDX), "names": ["person"]}))
    return data


def shm() -> dict | None:
    """/dev/shm size and free bytes (Docker's default is 64 MB; data loaders need more)."""
    try:
        usage = shutil.disk_usage("/dev/shm")
    except OSError:
        return None
    return {"total_gb": round(usage.total / 1e9, 2), "free_gb": round(usage.free / 1e9, 2)}


def driver_version() -> str | None:
    try:
        query = ["nvidia-smi", "--query-gpu=driver_version", "--format=csv,noheader"]
        found = subprocess.run(query, capture_output=True, text=True, check=True)
        return found.stdout.strip() or None
    except (OSError, subprocess.CalledProcessError):
        return None


def environment(torch) -> dict:
    cuda = torch.cuda.is_available()
    return {"torch": torch.__version__, "cuda_build": torch.version.cuda, "cuda_available": cuda,
            "gpu": torch.cuda.get_device_name(0) if cuda else None,
            "arch_list": torch.cuda.get_arch_list() if cuda else [],
            "driver": driver_version(), "ultralytics": version("ultralytics"),
            "python": platform.python_version(), "shm": shm()}


def start_wandb(project: str, entity: str | None, name: str, config: dict):
    """A W&B run for numbers only. Raises when there is no key or W&B is unreachable:
    proving W&B works is the point of the smoke test."""
    import wandb

    if not wandb.login(prompt=False, verify=False):
        raise RuntimeError("no W&B key (WANDB_API_KEY)")
    return wandb.init(project=project, entity=entity or None, job_type="smoke", name=name,
                      config=config, tags=["vertex", "smoke", config.get("base", "")])


def numbers(result: dict) -> dict:
    """The smoke result's numbers, flat, for W&B."""
    out = {f"smoke/{k}": v for k, v in result.items()
           if isinstance(v, int | float) and not isinstance(v, bool)}
    out |= {f"smoke/shm_{k}": v for k, v in (result.get("shm") or {}).items()}
    out |= {f"smoke/{k}": v for k, v in (result.get("metrics") or {}).items()}
    return out


def train(base: Path, data: Path, prm: dict, device: str, work: Path) -> dict:
    """One epoch of Ultralytics' trainer, as eval/uco_finetune.py runs it; returns its
    timings, its numbers and the last weights."""
    from ultralytics import YOLO

    model = YOLO(str(base), task="pose")
    clock: dict[str, float] = {}
    for event, key in (("on_train_epoch_start", "start"), ("on_train_epoch_end", "end")):
        model.add_callback(event, lambda _, key=key: clock.setdefault(key, time.perf_counter()))
    start = time.perf_counter()
    model.train(**uco_finetune.ultralytics_args(prm, data, device, work, "smoke") | {
        "epochs": 1, "workers": int(prm["workers"]), "seed": 0, "deterministic": True})
    trainer = model.trainer
    return {"seconds": round(time.perf_counter() - start, 1),
            "epoch_seconds": round(clock.get("end", 0) - clock.get("start", 0), 2),
            "train_images": len(trainer.train_loader.dataset),
            "amp": bool(getattr(trainer, "amp", False)),
            "metrics": {k: round(float(v), 5) for k, v in (trainer.metrics or {}).items()},
            "weights": Path(trainer.save_dir) / "weights" / "last.pt"}


def write_result(out: Path, result: dict) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "smoke.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    p = argparse.ArgumentParser(description="Vertex AI smoke test on random images (no UCO data)")
    p.add_argument("--base", default=os.environ.get("BASE", "yolo26n"))
    p.add_argument("--images", type=int, default=64)
    p.add_argument("--device", default="0", help="a CUDA index (default 0), or cpu / mps here")
    p.add_argument("--out", type=Path, help="default: $AIP_MODEL_DIR (gs:// read as /gcs/)")
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--no-wandb", action="store_true", help="skip W&B (a local check)")
    args = p.parse_args()
    out = args.out or (gcs_path(os.environ["AIP_MODEL_DIR"]) if os.environ.get("AIP_MODEL_DIR")
                       else None)
    if out is None:
        sys.exit("give --out (or set AIP_MODEL_DIR)")
    spec = pose_models.MODELS.get(args.base)
    if spec is None or spec.family != "yolo" or spec.finetuned:
        sys.exit(f"{args.base} is not a pretrained YOLO26-pose of eval/pose_models.py")
    base = REPO / "models" / spec.file
    if not base.is_file() or uco.sha256(base) != spec.sha256:
        sys.exit(f"{base} is missing or is not the pinned {spec.name} file")
    params = uco_finetune.load_params(args.params)
    prm, wb = params["uco"]["finetune"], params.get("wandb") or {}

    result: dict = {"ok": False, "base": spec.name, "device": args.device,
                    "images": args.images, "wandb_run": None}
    work = Path(tempfile.mkdtemp(prefix="arctrac-vertex-smoke-"))
    run = None
    try:
        uco_finetune.quiet_ultralytics(work / "ultralytics")
        import torch

        result |= environment(torch)
        print(json.dumps(result, indent=2), flush=True)
        if args.device not in ("cpu", "mps") and not result["cuda_available"]:
            result["error"] = "CUDA is not available"
            return 1
        if not args.no_wandb:
            config = {k: v for k, v in result.items() if k != "shm"} | {
                "imgsz": prm["imgsz"], "batch": prm["batch"], "workers": prm["workers"],
                "git": os.environ.get("ARCTRAC_GIT")}
            project = os.environ.get("WANDB_PROJECT") or wb.get("project", "arctrac-cv-eval")
            run = start_wandb(project, os.environ.get("WANDB_ENTITY") or wb.get("entity"),
                              f"{spec.name}-vertex-smoke", config)
            result["wandb_run"] = run.url
        data = random_dataset(work / "data", args.images)
        trained = train(base, data, prm, args.device, work)
        weights = out / f"{spec.name}-pose-smoke.pt"
        out.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(trained.pop("weights"), weights)
        per_image = trained["epoch_seconds"] / max(trained["train_images"], 1)
        result |= trained | {
            "seconds_per_image": round(per_image, 4),
            "weights_sha256": uco.sha256(weights),
            "cuda_max_memory_gb": (round(torch.cuda.max_memory_allocated() / 1e9, 2)
                                   if result["cuda_available"] else None)}
        if run is not None:
            run.log(numbers(result))
            run.summary.update(numbers(result))
        result["ok"] = True
        return 0
    except Exception as exc:  # recorded in smoke.json, then the job fails
        result["error"] = f"{type(exc).__name__}: {exc}"[:500]
        print(f"smoke test failed: {result['error']}", file=sys.stderr)
        return 1
    finally:
        if run is not None:
            try:
                run.finish(exit_code=0 if result["ok"] else 1)
            except Exception as exc:  # noqa: BLE001
                print(f"warning: W&B finish failed ({type(exc).__name__})", file=sys.stderr)
        shutil.rmtree(work, ignore_errors=True)
        write_result(out, result)
        print(json.dumps(result, indent=2), flush=True)


if __name__ == "__main__":
    sys.exit(main())
