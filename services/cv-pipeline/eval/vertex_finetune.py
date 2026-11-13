"""Fine-tune YOLO26-pose on Vertex AI (DVC stage uco-finetune, make finetune-yolo).

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/vertex_finetune.py [--smoke] [--epochs 1 ...]

Runs eval/uco_finetune.py, unchanged, in a Vertex AI CustomJob of the team's private
project (params `vertex`; DEFAULTS below), then brings its outputs back to the paths the
local script writes, so the evaluation reads them as it reads a local run:

1. Source. An explicit allowlist of code and DVC pointer files (ALLOW) is packed into a
   byte-deterministic tarball. Anything under data/raw or data/processed, videos,
   landmark files, weights, .env, secrets, .venv, wandb and .git is refused (REFUSE). The
   tarball's hash is the image tag.
2. Image. Cloud Build builds it in the region from that tarball (vertex/train.Dockerfile)
   unless Artifact Registry already has the tag. The image holds no data.
3. Job. One GPU machine runs vertex/entrypoint.sh as the job service account. It pulls
   the split's train folder (training subjects only; the test subjects are not in it) and
   the base weights from the DVC remote, reads the W&B key from Secret Manager, trains
   with --wandb on the GPU, and copies the weights and metrics/uco_finetune.json to the
   run's folder in the private bucket. Frames are decoded onto the job VM's temporary
   disk and deleted with it. Only numbers go to W&B, and the weights stay in the bucket.
4. Wait. State changes are printed. A Spot job that fails because it was preempted, or
   because no GPU was free, is resubmitted up to --retries times. A resubmitted job
   starts training from scratch.
5. Collect. The weights and metrics are downloaded. Weights whose sha256 differs from
   the metrics' weights_sha256 are refused. A `vertex` block (region, machine, GPU, job)
   is added to the metrics.

With params `vertex.runner: local`, eval/uco_finetune.py runs on this machine instead.
--smoke runs vertex/smoke.py on random images, with no UCO data, to check the
container, GPU, secret, W&B and output path before any UCO frame is used. Every cloud
call goes through gcloud() and is made by the person running this script."""

import argparse
import gzip
import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from collections.abc import Callable
from datetime import UTC, datetime
from fnmatch import fnmatch
from pathlib import Path, PurePosixPath

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from eval import pose_models, uco  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
CV = "services/cv-pipeline"
DOCKERFILE = f"{CV}/vertex/train.Dockerfile"
IMAGE_ROOT = "/repo"  # where the repo sits in the image (vertex/train.Dockerfile)
TRAIN_DATA = "data/processed/uco-flexion/train"  # the split's train folder (a DVC stage output)
DEFAULT_SPLIT = "data/splits/uco_flexion.json"

# params.yaml `vertex`: every key, with the team project's values as defaults.
DEFAULTS = {
    "runner": "vertex",  # vertex | local (eval/uco_finetune.py on this machine)
    "project": "arctrac-team",
    "region": "us-central1",
    "repository": "arctrac",  # Artifact Registry Docker repository
    "image_name": "uco-finetune",
    "bucket": "arctrac-team-vertex",  # source/ (build tarballs) and runs/<run_id>/ (outputs)
    "service_account": "arctrac-vertex-train@arctrac-team.iam.gserviceaccount.com",
    "build_service_account": "arctrac-build@arctrac-team.iam.gserviceaccount.com",
    "secret": "wandb-api-key",  # Secret Manager secret holding the W&B key (its name only)
    "wandb_base_url": "https://api.forge.coreweave.com",
    "machine_type": "n1-standard-8",
    "accelerator": "NVIDIA_TESLA_T4",
    "accelerator_count": 1,
    "strategy": "SPOT",  # SPOT (preemptible quota) or STANDARD
    "timeout_hours": 6,
    "retries": 2,  # resubmissions after a Spot preemption or stockout
}
STRATEGIES = ("SPOT", "STANDARD", "FLEX_START")
REGIONS = ("us-central1",)  # the project's org policy (gcp.resourceLocations) allows only this
SMOKE_HOURS = 1  # a smoke job's time limit

# Files the image is built from, relative to the repo (** spans folders), plus params
# uco.finetune.split. Hidden files a wildcard matches (.DS_Store, .env) are skipped.
ALLOW = (
    f"{CV}/pyproject.toml", f"{CV}/uv.lock", f"{CV}/app/**/*.py", f"{CV}/eval/**/*.py",
    f"{CV}/vertex/train.Dockerfile", f"{CV}/vertex/entrypoint.sh", f"{CV}/vertex/smoke.py",
    f"{CV}/vertex/README.md", "params.yaml", "dvc.yaml", "dvc.lock", ".dvcignore", ".dvc/config",
    "models/*.dvc",
)
REQUIRED = (f"{CV}/pyproject.toml", f"{CV}/uv.lock", DOCKERFILE, f"{CV}/vertex/entrypoint.sh",
            f"{CV}/eval/uco_finetune.py", "params.yaml", "dvc.yaml", "dvc.lock", ".dvcignore",
            ".dvc/config")
# Never shipped, at any depth, even when an ALLOW pattern matches: UCO data, videos,
# landmark caches, weights, secrets, environments, W&B files and git history.
REFUSE = ("data/raw/**", "data/processed/**", "*.mp4", "*.mov", "*.avi", "*.mkv", "*.npz",
          "*.npy", "*.pt", "*.pth", "*.onnx", "*.safetensors", ".env", ".env.*", "*.pem",
          "*.key", "*.p12", "*credential*", "*sa-key*", "*api_key*", "*apikey*", "*token*",
          "*secret*", "secrets/**", ".venv/**", "wandb/**", ".git/**", ".ipynb_checkpoints/**")

TERMINAL = ("SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED", "PARTIALLY_SUCCEEDED")
BUILD_DONE = ("SUCCESS", "FAILURE", "INTERNAL_ERROR", "TIMEOUT", "CANCELLED", "EXPIRED")
# A Spot VM taken back, or no GPU free in the region: worth one more try.
PREEMPTION = re.compile(r"preempted|preemption|stockout|resource[ _]?pool[ _]?exhausted|"
                        r"(not enough|insufficient) (resources|capacity)|"
                        r"resources? (are |were |is )?insufficient|"
                        r"(does|do) not have enough resources|"
                        r"resources? (are |is )?(currently )?unavailable", re.IGNORECASE)
# A quota error (e.g. on the preemptible GPU metric) fails the same way every time.
QUOTA = re.compile(r"quota", re.IGNORECASE)
STATUS_FAILURES = 10  # failed status checks in a row (network, token refresh) before giving up
POLL_SECONDS = {"build": 20, "job": 60}
GCLOUD_TIMEOUT = 600  # seconds: a call that hangs (a stalled network) fails instead
DOWNLOAD_TRIES = 4
# uco_finetune.py flags this script passes through, in this order.
FORWARD = ("base", "train_subjects", "val_subjects", "exercises", "cameras", "frame_step",
           "epochs", "run_name")
sleep = time.sleep  # tests replace it


class GcloudError(RuntimeError):
    """A gcloud command failed; the message holds the end of its stderr."""


# ---- settings -----------------------------------------------------------------------


def vertex_settings(params: dict, strategy: str | None = None,
                    retries: int | None = None) -> dict:
    """params `vertex` over DEFAULTS, with the CLI's --strategy and --retries on top.
    Unknown keys and values Vertex AI or the project cannot take stop the run."""
    block = params.get("vertex") or {}
    if unknown := sorted(set(block) - set(DEFAULTS)):
        raise ValueError(f"unknown params vertex key(s) {unknown}; known: {sorted(DEFAULTS)}")
    cfg = DEFAULTS | block
    if strategy is not None:
        cfg["strategy"] = strategy
    if retries is not None:
        cfg["retries"] = retries
    cfg["strategy"] = str(cfg["strategy"]).upper()
    if cfg["runner"] not in ("vertex", "local"):
        raise ValueError(f"vertex.runner must be vertex or local, not {cfg['runner']!r}")
    if cfg["strategy"] not in STRATEGIES:
        raise ValueError(f"vertex.strategy must be one of {STRATEGIES}, not {cfg['strategy']!r}")
    if cfg["region"] not in REGIONS:
        raise ValueError(f"vertex.region {cfg['region']!r}: the project allows only {REGIONS}")
    if int(cfg["retries"]) < 0 or float(cfg["timeout_hours"]) <= 0:
        raise ValueError("vertex.retries must be >= 0 and vertex.timeout_hours > 0")
    return cfg


def secret_name(cfg: dict) -> str:
    """The W&B secret's version resource name (never its value)."""
    name = str(cfg["secret"])
    if not name.startswith("projects/"):
        name = f"projects/{cfg['project']}/secrets/{name}"
    return name if "/versions/" in name else f"{name}/versions/latest"


def console_url(cfg: dict) -> str:
    return ("https://console.cloud.google.com/vertex-ai/training/custom-jobs"
            f"?project={cfg['project']}")


def logs_command(cfg: dict, job_id: str) -> str:
    return (f"gcloud ai custom-jobs stream-logs {job_id} --region {cfg['region']} "
            f"--project {cfg['project']}")


def new_run_id(base: str, smoke: bool, now: datetime | None = None) -> str:
    now = now or datetime.now(UTC)
    return f"{now:%Y%m%d-%H%M%S}-{base}" + ("-smoke" if smoke else "")


# ---- source tarball -------------------------------------------------------------------


def refused(rel: str) -> bool:
    """Whether a repo-relative path matches REFUSE at any depth (so secrets/** also
    refuses services/x/secrets/key.json)."""
    parts = PurePosixPath(rel).parts
    tails = ["/".join(parts[i:]) for i in range(len(parts))]
    return any(fnmatch(tail, pattern) for tail in tails for pattern in REFUSE)


def source_files(repo: Path, split: str | None = DEFAULT_SPLIT) -> list[str]:
    """The repo-relative files the image is built from: ALLOW plus the split file, sorted.
    A refused file inside an allowed pattern, a symlink or a missing required file stops
    the build instead of being skipped quietly."""
    patterns = ALLOW + ((split,) if split else ())
    names = set()
    for pattern in patterns:
        wild = any(c in pattern for c in "*?[")
        for path in repo.glob(pattern):
            rel = path.relative_to(repo).as_posix()
            if wild and (path.name.startswith(".") or "__pycache__" in path.parts):
                continue
            if path.is_symlink():
                raise ValueError(f"refusing to ship the symlink {rel}")
            if path.is_file():
                names.add(rel)
    if bad := sorted(n for n in names if refused(n)):
        raise ValueError(f"refusing to ship {', '.join(bad)}: data, weights or secrets never "
                         "enter the image")
    if missing := [f for f in REQUIRED + ((split,) if split else ()) if f not in names]:
        raise ValueError(f"missing from the image source: {', '.join(missing)}")
    return sorted(names)


def tar_bytes(repo: Path, files: list[str], extra: dict[str, bytes] | None = None) -> bytes:
    """An uncompressed tar of `files` (and `extra`: name -> content, which wins over a
    file of the same name) with sorted names and fixed metadata (time 0, owner root,
    mode 644, 755 for .sh), so the same sources always give the same bytes."""
    extra = extra or {}
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.GNU_FORMAT) as tar:
        for name in sorted(set(files) | set(extra)):
            if refused(name):
                raise ValueError(f"refusing to ship {name}")
            data = extra[name] if name in extra else (repo / name).read_bytes()
            info = tarfile.TarInfo(name)
            info.size, info.mtime, info.uid, info.gid = len(data), 0, 0, 0
            info.uname = info.gname = ""
            info.mode = 0o755 if name.endswith(".sh") else 0o644
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def gzip_bytes(data: bytes) -> bytes:
    """gzip with no file name and time 0 in its header: deterministic too."""
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=0, compresslevel=9) as gz:
        gz.write(data)
    return buf.getvalue()


def image_tag(tar: bytes) -> str:
    """The first 12 hex of the sha256 of the uncompressed tar: the same sources give the
    same tag on any machine, whatever its zlib."""
    return hashlib.sha256(tar).hexdigest()[:12]


def image_uri(cfg: dict, tag: str) -> str:
    return (f"{cfg['region']}-docker.pkg.dev/{cfg['project']}/{cfg['repository']}/"
            f"{cfg['image_name']}:{tag}")


def source_tar(repo: Path, params_path: Path, split: str | None) -> bytes:
    """The image source. A --params file other than the repo's goes in as params.yaml,
    the file the job reads."""
    extra = ({} if params_path.resolve() == (repo / "params.yaml").resolve()
             else {"params.yaml": params_path.read_bytes()})
    # The job only pulls data, so dvc.yaml goes in without its frozen: lines: the image tag
    # does not depend on whether a stage is frozen, and the smoke test checks the same image.
    yaml = (repo / "dvc.yaml").read_text(encoding="utf-8")
    extra["dvc.yaml"] = re.sub(r"(?m)^[ \t]*frozen:[ \t]*\S+[ \t]*\n", "", yaml).encode()
    return tar_bytes(repo, source_files(repo, split), extra)


def build_config(cfg: dict, image: str) -> dict:
    """The Cloud Build config: docker build from the tarball, push the image."""
    return {"steps": [{"name": "gcr.io/cloud-builders/docker",
                       "args": ["build", "-f", DOCKERFILE, "-t", image, "."]}],
            "images": [image],
            "timeout": "3600s",
            "options": {"logging": "CLOUD_LOGGING_ONLY", "machineType": "E2_HIGHCPU_8"},
            "serviceAccount": (f"projects/{cfg['project']}/serviceAccounts/"
                               f"{cfg['build_service_account']}")}


# ---- job ------------------------------------------------------------------------------


def job_env(cfg: dict, base: str, wandb: dict, git: str, smoke: bool) -> dict[str, str]:
    """The job's environment: names, URLs and the secret's resource name, no secret value
    (a job's env is readable by anyone who can view the job)."""
    env = {"BASE": base, "WANDB_BASE_URL": cfg["wandb_base_url"],
           "WANDB_ENTITY": str(wandb.get("entity") or ""),
           "WANDB_PROJECT": str(wandb.get("project") or ""),
           "WANDB_SECRET": secret_name(cfg), "ARCTRAC_GIT": git}
    if smoke:
        env["SMOKE"] = "1"
    return {k: v for k, v in env.items() if v}


def job_spec(cfg: dict, image: str, args: list[str], env: dict[str, str], output_uri: str,
             hours: float | None = None) -> dict:
    """The CustomJobSpec for `gcloud ai custom-jobs create --config`: one replica of the
    params machine and GPU, the image by digest, the job service account, the run's
    output folder (Vertex AI sets AIP_MODEL_DIR to its model/), a time limit and the
    scheduling strategy."""
    machine = {"machineType": cfg["machine_type"]}
    if int(cfg["accelerator_count"]) > 0:
        machine |= {"acceleratorType": cfg["accelerator"],
                    "acceleratorCount": int(cfg["accelerator_count"])}
    hours = float(cfg["timeout_hours"] if hours is None else hours)
    return {"workerPoolSpecs": [{
                "machineSpec": machine, "replicaCount": 1,
                "diskSpec": {"bootDiskType": "pd-ssd", "bootDiskSizeGb": 100},
                "containerSpec": {"imageUri": image, "args": list(args),
                                  "env": [{"name": k, "value": v} for k, v in env.items()]}}],
            "serviceAccount": cfg["service_account"],
            "baseOutputDirectory": {"outputUriPrefix": output_uri},
            "scheduling": {"timeout": f"{round(hours * 3600)}s", "strategy": cfg["strategy"]}}


def output_uri(cfg: dict, run_id: str, attempt: int = 1) -> str:
    """gs://<bucket>/runs/<run_id>/, with -try<n> for a resubmission (its own folder)."""
    suffix = "" if attempt == 1 else f"-try{attempt}"
    return f"gs://{cfg['bucket']}/runs/{run_id}{suffix}/"


def parse_state(job: dict) -> tuple[str, str | None]:
    """A CustomJob's state without its JOB_STATE_ prefix, and its error message (None
    without one)."""
    state = str(job.get("state") or "JOB_STATE_UNSPECIFIED").removeprefix("JOB_STATE_")
    error = job.get("error") or {}
    if not isinstance(error, dict):
        return state, str(error) or None
    message = error.get("message")
    if message and error.get("code") is not None:
        message = f"{message} (code {error['code']})"
    return state, message or None


def is_preemption(message: str | None) -> bool:
    """Whether a job error says its Spot VM was preempted or no GPU was free."""
    return bool(message and PREEMPTION.search(message) and not QUOTA.search(message))


def job_id(name: str) -> str:
    return name.rstrip("/").rsplit("/", 1)[-1]


def job_container(job: dict) -> dict:
    pools = (job.get("jobSpec") or {}).get("workerPoolSpecs") or [{}]
    return pools[0].get("containerSpec") or {}


def job_env_value(job: dict, name: str) -> str | None:
    return next((e.get("value") for e in job_container(job).get("env") or []
                 if e.get("name") == name), None)


def model_prefix(job: dict) -> str:
    """The job's AIP_MODEL_DIR: <outputUriPrefix>/model/."""
    prefix = (job.get("jobSpec") or {}).get("baseOutputDirectory", {}).get("outputUriPrefix")
    if not prefix:
        raise ValueError(f"job {job.get('name')} has no baseOutputDirectory")
    return prefix.rstrip("/") + "/model/"


def vertex_block(cfg: dict, job: dict, tries: list[dict], source: str | None = None) -> dict:
    """Where and how the model was trained, from the job itself, for the metrics' `vertex`
    block (eval/uco_eval.py reads region, machine_type, accelerator_type,
    accelerator_count and job_id)."""
    spec = job.get("jobSpec") or {}
    pool = (spec.get("workerPoolSpecs") or [{}])[0]
    machine = pool.get("machineSpec") or {}
    match = re.search(r"/locations/([^/]+)/", job.get("name", ""))
    return {"region": match.group(1) if match else cfg["region"],
            "machine_type": machine.get("machineType"),
            "accelerator_type": machine.get("acceleratorType"),
            "accelerator_count": int(machine.get("acceleratorCount") or 0),
            "job_id": job_id(job["name"]), "job_name": job["name"],
            "display_name": job.get("displayName"),
            "strategy": (spec.get("scheduling") or {}).get("strategy", "STANDARD"),
            "image": job_container(job).get("imageUri"),
            "source_tag": source or (job.get("labels") or {}).get("source"),
            "output_uri": (spec.get("baseOutputDirectory") or {}).get("outputUriPrefix"),
            "console_url": console_url(cfg),
            "start_time": job.get("startTime"), "end_time": job.get("endTime"),
            "attempts": max(len(tries), 1),
            "earlier_jobs": [{"job_id": t["job_id"], "state": t["state"], "error": t["error"]}
                             for t in tries[:-1]]}


def merge_vertex_block(record: dict, block: dict) -> dict:
    """The metrics record with `vertex` set to block (a new dict)."""
    return {k: v for k, v in record.items() if k != "vertex"} | {"vertex": block}


# ---- gcloud -----------------------------------------------------------------------------


def gcloud(cfg: dict, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    """One gcloud command against the params project (never the user's default project),
    output captured. Every cloud call goes through here, so tests replace this function."""
    cmd = ["gcloud", *args, f"--project={cfg['project']}",
           f"--billing-project={cfg['project']}", "--quiet"]
    try:
        done = subprocess.run(cmd, capture_output=True, text=True, timeout=GCLOUD_TIMEOUT)
    except FileNotFoundError:
        raise GcloudError("gcloud is not installed or not on PATH") from None
    except subprocess.TimeoutExpired:
        raise GcloudError(f"`gcloud {' '.join(args[:3])}` did not finish in "
                          f"{GCLOUD_TIMEOUT} s (a stalled network?)") from None
    if check and done.returncode:
        raise GcloudError(f"`gcloud {' '.join(args[:3])}` failed ({done.returncode}): "
                          f"{done.stderr.strip()[-2000:]}")
    return done


def parse_json(text: str) -> dict:
    try:
        found = json.loads(text)
    except json.JSONDecodeError:
        return {}
    if isinstance(found, list):
        found = found[0] if found else {}
    return found if isinstance(found, dict) else {}


def image_digest(cfg: dict, image: str) -> str | None:
    """The digest Artifact Registry has for image (name:tag), None if it has none."""
    done = gcloud(cfg, "artifacts", "docker", "images", "describe", image, "--format=json",
                  check=False)
    if done.returncode == 0:
        found = parse_json(done.stdout)
        summary = found.get("image_summary") or found.get("imageSummary") or {}
        if digest := summary.get("digest"):
            return digest
        raise GcloudError(f"no digest in the description of {image}")
    if re.search(r"not[ _]?found", done.stderr, re.IGNORECASE):
        return None
    raise GcloudError(f"could not check {image} ({done.returncode}): {done.stderr.strip()[-2000:]}")


def by_digest(image: str, digest: str) -> str:
    return f"{image.split('@')[0].rsplit(':', 1)[0]}@{digest}"


def wait_build(cfg: dict, build_id: str) -> dict:
    """Poll a Cloud Build build until it ends, printing its status changes."""
    last = None
    while True:
        build = parse_json(gcloud(cfg, "builds", "describe", build_id,
                                  f"--region={cfg['region']}", "--format=json").stdout)
        status = build.get("status", "UNKNOWN")
        if status != last:
            print(f"{datetime.now():%H:%M:%S} build {build_id}: {status}", flush=True)
            last = status
        if status in BUILD_DONE:
            return build
        sleep(POLL_SECONDS["build"])


def build_image(cfg: dict, tar: bytes) -> str:
    """The image for this source, name@digest: Artifact Registry's when the tag exists,
    else built by Cloud Build in the region from the tarball uploaded to the bucket."""
    tag = image_tag(tar)
    image = image_uri(cfg, tag)
    if digest := image_digest(cfg, image):
        print(f"image {image} exists ({digest[:19]}...): not rebuilding", flush=True)
        return by_digest(image, digest)
    source = f"gs://{cfg['bucket']}/source/{tag}.tgz"
    with tempfile.TemporaryDirectory(prefix="arctrac-vertex-") as tmp:
        tgz, config = Path(tmp) / f"{tag}.tgz", Path(tmp) / "cloudbuild.json"
        tgz.write_bytes(gzip_bytes(tar))
        config.write_text(json.dumps(build_config(cfg, image), indent=2), encoding="utf-8")
        print(f"uploading the image source ({len(tgz.read_bytes()) / 1e6:.1f} MB, code and "
              f"DVC pointers only) to {source}", flush=True)
        gcloud(cfg, "storage", "cp", "--no-clobber", str(tgz), source)
        print(f"building {image} with Cloud Build in {cfg['region']} (about 10-15 min)",
              flush=True)
        # The staging copy goes to our private bucket (source/, 30-day lifecycle), not to a
        # default <project>_cloudbuild bucket gcloud would create outside the region.
        done = gcloud(cfg, "builds", "submit", source, f"--region={cfg['region']}",
                      f"--config={config}",
                      f"--gcs-source-staging-dir=gs://{cfg['bucket']}/source/staging",
                      "--async", "--format=json")
    build_id = parse_json(done.stdout).get("id") or _search(
        r"builds/([0-9a-f-]{36})", done.stdout + done.stderr, "a build id")
    build = wait_build(cfg, build_id)
    if build.get("status") != "SUCCESS":
        detail = (build.get("failureInfo") or {}).get("detail") or build.get("statusDetail")
        raise SystemExit(f"Cloud Build {build_id} {build.get('status')}: {detail or ''}\n"
                         f"logs: {build.get('logUrl', '(see the Cloud Build page)')}")
    images = (build.get("results") or {}).get("images") or []
    digest = next((i.get("digest") for i in images if i.get("digest")), None)
    if not (digest := digest or image_digest(cfg, image)):
        raise SystemExit(f"Cloud Build {build_id} succeeded but {image} has no digest")
    return by_digest(image, digest)


def resolve_image(cfg: dict, image: str) -> str:
    """--image: kept when it names a digest, else pinned to its tag's digest."""
    if "@sha256:" in image:
        return image
    digest = image_digest(cfg, image)
    if not digest:
        raise SystemExit(f"Artifact Registry has no image {image}")
    return by_digest(image, digest)


def _search(pattern: str, text: str, what: str) -> str:
    if match := re.search(pattern, text):
        return match.group(match.lastindex or 0)
    raise GcloudError(f"could not find {what} in gcloud's output")


def submit(cfg: dict, display_name: str, spec: dict, labels: dict[str, str]) -> str:
    """Create the CustomJob; returns its resource name."""
    with tempfile.TemporaryDirectory(prefix="arctrac-vertex-") as tmp:
        path = Path(tmp) / "job.yaml"  # JSON is YAML
        path.write_text(json.dumps(spec, indent=2), encoding="utf-8")
        done = gcloud(cfg, "ai", "custom-jobs", "create", f"--region={cfg['region']}",
                      f"--display-name={display_name}", f"--config={path}",
                      "--labels=" + ",".join(f"{k}={v}" for k, v in labels.items()),
                      "--format=json")
    return parse_json(done.stdout).get("name") or _search(
        r"projects/[^/\s]+/locations/[^/\s]+/customJobs/\d+", done.stdout + done.stderr,
        "the job's name")


def describe_job(cfg: dict, name: str) -> dict:
    return parse_json(gcloud(cfg, "ai", "custom-jobs", "describe", job_id(name),
                             f"--region={cfg['region']}", "--format=json").stdout)


def wait_job(cfg: dict, name: str) -> dict:
    """Poll a CustomJob until it ends, printing its state changes. A failed status check
    (network, token refresh) is retried: the job keeps running either way, and giving
    up early would leave its outputs uncollected."""
    last, failures = None, 0
    while True:
        try:
            job = describe_job(cfg, name)
        except GcloudError as exc:
            failures += 1
            if failures > STATUS_FAILURES:
                raise SystemExit(
                    f"lost track of Vertex AI job {job_id(name)} after {failures} failed "
                    f"status checks ({exc}). It may still be running (and billing). Collect "
                    f"it when it ends with:\n  eval/vertex_finetune.py --attach {job_id(name)}"
                    "\n(then `dvc commit uco-finetune` if it ran as the DVC stage)\n"
                    + follow_hint(cfg, name)) from None
            print(f"status check of job {job_id(name)} failed ({failures} of "
                  f"{STATUS_FAILURES}); retrying: {exc}", file=sys.stderr, flush=True)
            sleep(POLL_SECONDS["job"])
            continue
        failures = 0
        state, _ = parse_state(job)
        if state != last:
            print(f"{datetime.now():%H:%M:%S} job {job_id(name)}: {state}", flush=True)
            last = state
        if state in TERMINAL:
            return job
        sleep(POLL_SECONDS["job"])


def follow_hint(cfg: dict, name: str) -> str:
    return f"  console: {console_url(cfg)}\n  logs:    {logs_command(cfg, job_id(name))}"


def run_job(cfg: dict, submit_try: Callable[[int], str], retries: int,
            wait: bool = True) -> tuple[dict | None, list[dict]]:
    """Submit (submit_try(attempt) creates a job and returns its name) and wait; after a
    Spot preemption or stockout, submit again, up to `retries` more times. Returns the
    last job (None with wait=False) and one {job_id, state, error} per try."""
    tries: list[dict] = []
    for attempt in range(1, retries + 2):
        name = submit_try(attempt)
        print(f"submitted Vertex AI job {job_id(name)} (try {attempt} of {retries + 1})\n"
              + follow_hint(cfg, name), flush=True)
        if not wait:
            return None, [{"job_id": job_id(name), "state": "SUBMITTED", "error": None}]
        job = wait_job(cfg, name)
        state, error = parse_state(job)
        tries.append({"job_id": job_id(name), "state": state, "error": error})
        if state == "FAILED" and is_preemption(error) and attempt <= retries:
            print(f"job {job_id(name)} lost its Spot VM or found no free GPU ({error}). "
                  f"Resubmitting (try {attempt + 1} of {retries + 1}): the new job starts "
                  "training from scratch, in a new output folder and a new W&B run.",
                  flush=True)
            continue
        return job, tries
    raise AssertionError("unreachable")


# ---- outputs ----------------------------------------------------------------------------


def download(cfg: dict, uri: str, path: Path) -> None:
    """One file from the bucket, tried again after a failure or a hang."""
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(1, DOWNLOAD_TRIES + 1):
        try:
            gcloud(cfg, "storage", "cp", uri, str(path))
            return
        except GcloudError as exc:
            if attempt == DOWNLOAD_TRIES:
                raise
            print(f"download of {uri} failed (try {attempt} of {DOWNLOAD_TRIES}); retrying: "
                  f"{exc}", file=sys.stderr, flush=True)
            sleep(10 * attempt)


def write_json(path: Path, data: dict) -> None:
    """As eval/uco_finetune.py writes its metrics."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")


def repo_relative(path: Path, repo: Path) -> str:
    return path.relative_to(repo).as_posix() if path.is_relative_to(repo) else str(path)


def collect(cfg: dict, job: dict, out: Path, metrics_path: Path, block: dict,
            repo: Path) -> dict:
    """Download the job's weights and metrics, refuse weights whose sha256 is not the one
    the metrics recorded, then write both with the `vertex` block added."""
    base = job_env_value(job, "BASE") or "yolo26n"
    prefix = model_prefix(job)
    with tempfile.TemporaryDirectory(prefix="arctrac-vertex-") as tmp:
        weights = Path(tmp) / f"{base}-pose-uco.pt"
        record_path = Path(tmp) / "uco_finetune.json"
        download(cfg, prefix + weights.name, weights)
        download(cfg, prefix + record_path.name, record_path)
        record = json.loads(record_path.read_text(encoding="utf-8"))
        found, want = uco.sha256(weights), record.get("weights_sha256")
        if found != want:
            raise SystemExit(f"refusing {prefix}{weights.name}: its sha256 {found[:12]}... is "
                             f"not the metrics' weights_sha256 {str(want)[:12]}...")
        record = merge_vertex_block(record, block)
        record["weights"] = repo_relative(out, repo)  # where they are on this machine
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(weights, out)
    write_json(metrics_path, record)
    return record


def collect_smoke(cfg: dict, job: dict, folder: Path) -> dict:
    """Download the smoke test's smoke.json (and its weights, sha256 checked)."""
    base = job_env_value(job, "BASE") or "yolo26n"
    prefix = model_prefix(job)
    download(cfg, prefix + "smoke.json", folder / "smoke.json")
    result = json.loads((folder / "smoke.json").read_text(encoding="utf-8"))
    if want := result.get("weights_sha256"):
        weights = folder / f"{base}-pose-smoke.pt"
        download(cfg, prefix + weights.name, weights)
        if uco.sha256(weights) != want:
            weights.unlink()
            raise SystemExit(f"refusing {prefix}{weights.name}: sha256 differs from smoke.json")
    return result


# ---- CLI --------------------------------------------------------------------------------


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Fine-tune YOLO26-pose on UCO on Vertex AI (params "
                                "vertex, uco.finetune): frames are decoded only on the job's "
                                "VM; numbers go to W&B; the weights come back here.")
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--out", type=Path, help="where the weights go (default: models/finetuned/"
                   "<base>-pose-uco.pt, as eval/uco_finetune.py)")
    p.add_argument("--metrics", type=Path, help="default: metrics/uco_finetune.json")
    g = p.add_argument_group("passed to eval/uco_finetune.py")
    g.add_argument("--base", help="the YOLO26-pose to start from (default: params)")
    g.add_argument("--train-subjects", help="a quick experiment only, e.g. 0,1 (training "
                   "subjects of the split); outputs go to models/finetuned/experiments/")
    g.add_argument("--val-subjects", help="with --train-subjects, e.g. 2")
    g.add_argument("--exercises", help="comma-separated (default: params)")
    g.add_argument("--cameras", help="comma-separated (default: params)")
    g.add_argument("--frame-step", type=int, help="default: params")
    g.add_argument("--epochs", type=int, help="default: params")
    g.add_argument("--run-name", help="W&B run name (default: <base>-uco-finetune-vertex)")
    v = p.add_argument_group("Vertex AI")
    v.add_argument("--smoke", action="store_true", help="vertex/smoke.py on random images (no "
                   "UCO data): checks container, GPU, W&B secret and output path")
    v.add_argument("--smoke-out", type=Path, help="smoke outputs folder (default: "
                   "models/finetuned/experiments/<run_id>/)")
    v.add_argument("--build-only", action="store_true", help="build (or find) the image, stop")
    v.add_argument("--no-wait", action="store_true", help="submit and stop; collect later with "
                   "--attach JOB_ID")
    v.add_argument("--attach", metavar="JOB_ID", help="wait for an existing job and collect "
                   "its outputs instead of submitting one")
    v.add_argument("--image", help="an existing image (name:tag or name@sha256:...) instead of "
                   "building one")
    v.add_argument("--retries", type=int, help="resubmissions after a Spot preemption "
                   "(default: params vertex.retries)")
    v.add_argument("--strategy", type=str.upper, choices=STRATEGIES,
                   help="default: params vertex.strategy")
    return p.parse_args(argv)


def forwarded(args: argparse.Namespace, skip: tuple[str, ...] = ()) -> list[str]:
    """The uco_finetune.py flags given on the command line, in FORWARD order."""
    out: list[str] = []
    for name in FORWARD:
        value = getattr(args, name)
        if value is not None and name not in skip:
            out += [f"--{name.replace('_', '-')}", str(value)]
    return out


def output_paths(args: argparse.Namespace, base: str, experiment: bool, run_id: str,
                 repo: Path) -> tuple[Path, Path, Path]:
    """Weights, metrics and smoke folder: the flags, else eval/uco_finetune.py's own
    defaults. An explicit-subject experiment never overwrites the params experiment's
    outputs: it defaults to models/finetuned/experiments/<run_id>/, as smoke outputs do."""
    folder = repo / "models" / "finetuned" / "experiments" / run_id
    out = args.out or (folder if experiment else repo / "models" / "finetuned") / (
        f"{base}-pose-uco.pt")
    metrics = args.metrics or (folder / "uco_finetune.json" if experiment
                               else repo / "metrics" / "uco_finetune.json")
    smoke = args.smoke_out or folder
    return out.resolve(), metrics.resolve(), smoke.resolve()


def chosen_subjects(prm: dict, args: argparse.Namespace, repo: Path) -> dict:
    """uco.finetune_subjects after the CLI's subjects, as eval/uco_finetune.py chooses
    them; explicit subjects must be both given and must not be the split's test
    subjects (the job has only the split's train folder)."""
    prm = dict(prm)
    explicit = args.train_subjects is not None or args.val_subjects is not None
    if explicit:
        if not (args.train_subjects and args.val_subjects):
            raise SystemExit("give both --train-subjects and --val-subjects")
        prm.pop("split", None)
        prm |= {"train_subjects": args.train_subjects, "val_subjects": args.val_subjects}
    chosen = uco.finetune_subjects(prm, repo)
    split_file = repo / (prm.get("split") or DEFAULT_SPLIT)
    if not split_file.is_file():
        raise SystemExit(f"{split_file} is missing: run `dvc repro uco-flexion-split` first")
    test = sorted({str(s) for s in json.loads(split_file.read_text("utf-8"))["test"]}, key=int)
    train, val = chosen["train"], chosen["val"]
    if not train or not val or set(train) & set(val):
        raise SystemExit(f"train subjects {train} and val subjects {val} must be non-empty and "
                         "must not overlap")
    if clash := sorted((set(train) | set(val)) & set(test), key=int):
        raise SystemExit(f"subject(s) {', '.join(clash)} are test subjects of {split_file.name}: "
                         "they are never trained or validated on, and are not in the job's data")
    return chosen | {"test": test, "explicit": explicit,
                     "data_flag": explicit or not prm.get("split")}


def preflight(repo: Path, base: str, data: bool = True) -> None:
    """What the job pulls must be recorded here: the base weights' pointer and (unless
    `data` is False, for the smoke test) the train folder in dvc.lock."""
    import yaml  # the eval extra

    spec = pose_models.MODELS.get(base)
    if spec is None or spec.family != "yolo" or spec.finetuned:
        raise SystemExit(f"{base} is not a pretrained YOLO26-pose of eval/pose_models.py")
    if not (repo / "models" / f"{spec.file}.dvc").is_file():
        raise SystemExit(f"models/{spec.file}.dvc is missing: the job pulls the base weights "
                         "through it")
    if not data:
        return
    lock = yaml.safe_load((repo / "dvc.lock").read_text(encoding="utf-8")) or {}
    outs = [o.get("path") for stage in (lock.get("stages") or {}).values()
            for o in stage.get("outs") or []]
    if TRAIN_DATA not in outs:
        raise SystemExit(f"dvc.lock records no {TRAIN_DATA}: run `dvc repro uco-flexion-split` "
                         "and `make data-push` so the job can pull it")


def git_version(repo: Path) -> str:
    try:
        return subprocess.run(["git", "describe", "--always", "--dirty", "--abbrev=7"],
                              cwd=repo, capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def run_command(cmd: list[str]) -> int:
    return subprocess.run(cmd).returncode


def local_command(args: argparse.Namespace, out: Path, metrics: Path) -> list[str]:
    """eval/uco_finetune.py on this machine, with the same flags."""
    return [sys.executable, str(Path(__file__).with_name("uco_finetune.py")), *forwarded(args),
            "--params", str(args.params.resolve()), "--out", str(out), "--metrics", str(metrics)]


def container_args(args: argparse.Namespace, base: str, chosen: dict) -> list[str]:
    """The job's arguments to eval/uco_finetune.py (the entrypoint adds --device 0
    --wandb). Its outputs stay at the script's defaults in the image; --data points at the
    split's train folder whenever the subjects are not the split's own."""
    out = ["--base", base, *forwarded(args, skip=("base", "run_name")),
           "--run-name", args.run_name or f"{base}-uco-finetune-vertex"]
    if chosen["data_flag"]:
        out += ["--data", f"{IMAGE_ROOT}/{TRAIN_DATA}/clips_mp4"]
    return out


def finish(cfg: dict, job: dict, tries: list[dict], paths: tuple[Path, Path, Path], repo: Path,
           source: str | None = None) -> int:
    """After the job: surface a failure, else collect its outputs."""
    out, metrics, smoke_out = paths
    smoke = job_env_value(job, "SMOKE") == "1"
    state, error = parse_state(job)
    if state != "SUCCEEDED":
        if smoke:
            try:  # smoke.py writes smoke.json even when CUDA or W&B fails
                print(json.dumps(collect_smoke(cfg, job, smoke_out), indent=2))
            except (GcloudError, ValueError, SystemExit):
                pass
        raise SystemExit(f"Vertex AI job {job_id(job['name'])} {state}: "
                         f"{error or 'no error message'}\n{follow_hint(cfg, job['name'])}")
    try:
        if smoke:
            result = collect_smoke(cfg, job, smoke_out)
            print(json.dumps(result, indent=2))
            print(f"smoke outputs in {smoke_out}")
            return 0 if result.get("ok") else 1
        record = collect(cfg, job, out, metrics, vertex_block(cfg, job, tries, source), repo)
    except GcloudError as exc:
        raise SystemExit(
            f"Vertex AI job {job_id(job['name'])} SUCCEEDED, and its outputs are safe in "
            f"{model_prefix(job)}, but downloading them failed ({exc}). Collect them with:\n"
            f"  eval/vertex_finetune.py --attach {job_id(job['name'])}"
            + ("" if smoke else "\n(then `dvc commit uco-finetune` if it ran as the DVC stage)")
        ) from None
    print(f"wrote {out} and {metrics} (Vertex AI job {job_id(job['name'])}; W&B run "
          f"{record.get('wandb_run') or 'none'})")
    return 0


def attach(cfg: dict, args: argparse.Namespace, repo: Path) -> int:
    """--attach: wait for an existing job and collect it (no resubmission)."""
    name = describe_job(cfg, args.attach).get("name") or args.attach
    job = wait_job(cfg, name)
    base = job_env_value(job, "BASE") or "yolo26n"
    run_id = model_prefix(job).rstrip("/").split("/")[-2]
    cargs = job_container(job).get("args") or []
    experiment = "--train-subjects" in cargs or "--val-subjects" in cargs
    paths = output_paths(args, base, experiment, run_id, repo)
    state, error = parse_state(job)
    return finish(cfg, job, [{"job_id": job_id(name), "state": state, "error": error}], paths,
                  repo)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    repo = REPO
    params = load_params(args.params)
    try:
        cfg = vertex_settings(params, args.strategy, args.retries)
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    prm = dict((params.get("uco") or {}).get("finetune") or {})
    base = args.base or prm.get("base", "yolo26n")
    explicit = args.train_subjects is not None or args.val_subjects is not None
    run_id = new_run_id(base, args.smoke)
    paths = output_paths(args, base, explicit, run_id, repo)

    if cfg["runner"] == "local":
        if args.smoke or args.attach or args.build_only:
            raise SystemExit("--smoke, --attach and --build-only need params vertex.runner: "
                             "vertex")
        print("params vertex.runner is local: running eval/uco_finetune.py on this machine",
              flush=True)
        return run_command(local_command(args, paths[0], paths[1]))
    try:
        if args.attach:
            return attach(cfg, args, repo)
        return submit_and_collect(cfg, args, params, prm, base, run_id, paths, repo)
    except GcloudError as exc:
        raise SystemExit(f"gcloud: {exc}") from None
    except KeyboardInterrupt:
        print("\nstopped waiting. A submitted job keeps running on Vertex AI: collect it with "
              "--attach JOB_ID, or stop it with `gcloud ai custom-jobs cancel JOB_ID --region "
              f"{cfg['region']} --project {cfg['project']}`", file=sys.stderr)
        return 130


def submit_and_collect(cfg: dict, args: argparse.Namespace, params: dict, prm: dict, base: str,
                       run_id: str, paths: tuple[Path, Path, Path], repo: Path) -> int:
    preflight(repo, base, data=not args.smoke)
    chosen = None if args.smoke else chosen_subjects(prm, args, repo)
    if chosen:
        print(f"training subjects {', '.join(chosen['train'])}; val {', '.join(chosen['val'])};"
              f" the test subjects ({', '.join(chosen['test'])}) are not in the job's data",
              flush=True)
    split = prm.get("split") or DEFAULT_SPLIT
    if not fnmatch(split, "data/splits/*.json"):
        raise SystemExit(f"uco.finetune.split must be a data/splits/*.json file, not {split}")
    tar = source_tar(repo, args.params, split)
    tag = image_tag(tar)
    image = resolve_image(cfg, args.image) if args.image else build_image(cfg, tar)
    print(f"image: {image}", flush=True)
    if args.build_only:
        return 0
    env = job_env(cfg, base, params.get("wandb") or {}, git_version(repo), args.smoke)
    cargs = [] if args.smoke else container_args(args, base, chosen)
    hours = min(float(cfg["timeout_hours"]), SMOKE_HOURS) if args.smoke else None
    labels = {"stage": "uco-finetune-smoke" if args.smoke else "uco-finetune", "base": base,
              "source": "given" if args.image else tag}

    def submit_try(attempt: int) -> str:
        name = f"uco-finetune-{run_id}" + ("" if attempt == 1 else f"-try{attempt}")
        spec = job_spec(cfg, image, cargs, env, output_uri(cfg, run_id, attempt), hours)
        return submit(cfg, name, spec, labels)

    job, tries = run_job(cfg, submit_try, int(cfg["retries"]), wait=not args.no_wait)
    if job is None:
        print(f"not waiting: collect the outputs later with --attach {tries[0]['job_id']}")
        return 0
    return finish(cfg, job, tries, paths, repo, None if args.image else tag)


def load_params(path: Path) -> dict:
    import yaml  # the eval extra

    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


if __name__ == "__main__":
    sys.exit(main())
