"""The Vertex AI launcher (eval/vertex_finetune.py) with no cloud call: what goes into
the image source, the job spec, preemption handling, waiting through failed status
checks, building, collecting a run's outputs, and the local runner."""

import hashlib
import io
import json
import subprocess
import tarfile
from pathlib import Path

import pytest

from eval import vertex_finetune as vf

CFG = vf.vertex_settings({})
CODE = {
    f"{vf.CV}/pyproject.toml": "[project]\n", f"{vf.CV}/uv.lock": "lock\n",
    vf.DOCKERFILE: "FROM scratch\n", f"{vf.CV}/vertex/entrypoint.sh": "#!/usr/bin/env bash\n",
    f"{vf.CV}/vertex/smoke.py": "", f"{vf.CV}/vertex/README.md": "# vertex\n",
    f"{vf.CV}/eval/__init__.py": "", f"{vf.CV}/eval/uco_finetune.py": "x = 1\n",
    f"{vf.CV}/app/pose.py": "", "params.yaml": "uco: {}\n",
    "dvc.yaml": "stages:\n  uco-finetune:\n    cmd: train\n    frozen: true\n",
    "dvc.lock": "schema: '2.0'\n", ".dvcignore": "", ".dvc/config": "[core]\n",
    vf.DEFAULT_SPLIT: "{}\n", "models/yolo26n-pose.pt.dvc": "outs: []\n",
}
# Never shipped: UCO videos and annotations, landmark caches, weights, secrets,
# environments, W&B files, git history, and any other file in vertex/.
DECOYS = (
    "data/raw/uco-phyrehab/clips_mp4/0/09/cam0.mp4", "data/raw/uco-phyrehab/clips_mp4/0/09/p3d.txt",
    "data/processed/uco-flexion/train/clips_mp4/0/09/cam0.mp4",
    "data/processed/uco-phyrehab/poses/full/09_0_cam0.npz", "models/yolo26n-pose.pt",
    "models/finetuned/yolo26n-pose-uco.pt", ".env", "secrets/gcp.json", "wandb/run.json",
    f"{vf.CV}/.venv/lib/site.py", f"{vf.CV}/vertex/gcp-sa-key.json",
    f"{vf.CV}/vertex/wandb_api_key.txt", ".git/config", f"{vf.CV}/eval/__pycache__/x.py",
)


def fake_repo(root: Path, decoys=DECOYS) -> Path:
    for name, text in CODE.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(text)
    for name in decoys:
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_bytes(b"not for the image")
    return root


def names_in(tar: bytes) -> dict[str, bytes]:
    with tarfile.open(fileobj=io.BytesIO(tar)) as t:
        return {m.name: t.extractfile(m).read() for m in t.getmembers()}


def test_the_image_source_holds_code_and_pointers_only(tmp_path):
    root = fake_repo(tmp_path)
    shipped = names_in(vf.source_tar(root, root / "params.yaml", vf.DEFAULT_SPLIT))
    assert set(shipped) == set(CODE)
    assert not any(d in shipped for d in DECOYS)


@pytest.mark.parametrize("bad", [f"{vf.CV}/eval/api_key.py", f"{vf.CV}/app/secret_token.py",
                                 f"{vf.CV}/eval/.ipynb_checkpoints/notes.py"])
def test_a_refused_file_inside_an_allowed_folder_stops_the_build(tmp_path, bad):
    root = fake_repo(tmp_path, decoys=())
    (root / bad).parent.mkdir(parents=True, exist_ok=True)
    (root / bad).write_text("x = 1\n")
    with pytest.raises(ValueError, match="refusing to ship"):
        vf.source_files(root)


def test_a_missing_required_file_stops_the_build(tmp_path):
    root = fake_repo(tmp_path, decoys=())
    (root / "dvc.lock").unlink()
    with pytest.raises(ValueError, match="missing from the image source: dvc.lock"):
        vf.source_files(root)


def test_the_tarball_is_deterministic_and_its_tag_follows_the_code_not_frozen(tmp_path):
    root = fake_repo(tmp_path, decoys=())
    tar = vf.source_tar(root, root / "params.yaml", vf.DEFAULT_SPLIT)
    assert tar == vf.source_tar(root, root / "params.yaml", vf.DEFAULT_SPLIT)
    assert vf.gzip_bytes(tar) == vf.gzip_bytes(tar)
    tag = vf.image_tag(tar)
    assert b"frozen" not in names_in(tar)["dvc.yaml"]
    # make finetune-yolo unfreezes the stage: the same image as the smoke test.
    (root / "dvc.yaml").write_text(CODE["dvc.yaml"].replace("    frozen: true\n", ""))
    assert vf.image_tag(vf.source_tar(root, root / "params.yaml", vf.DEFAULT_SPLIT)) == tag
    (root / f"{vf.CV}/eval/uco_finetune.py").write_text("x = 2\n")
    assert vf.image_tag(vf.source_tar(root, root / "params.yaml", vf.DEFAULT_SPLIT)) != tag


def test_the_job_spec_names_the_gpu_account_and_limits_and_no_secret_value():
    env = vf.job_env(CFG, "yolo26n", {"entity": "ArcTrac", "project": "arctrac-cv-eval"},
                     "abc1234", smoke=False)
    spec = vf.job_spec(CFG, "img@sha256:" + "a" * 64, ["--epochs", "10"], env,
                       "gs://arctrac-team-vertex/runs/r1/")
    pool = spec["workerPoolSpecs"][0]
    assert pool["machineSpec"] == {"machineType": "n1-standard-8",
                                   "acceleratorType": "NVIDIA_TESLA_T4", "acceleratorCount": 1}
    assert spec["serviceAccount"] == "arctrac-vertex-train@arctrac-team.iam.gserviceaccount.com"
    assert spec["scheduling"] == {"timeout": "21600s", "strategy": "SPOT"}
    assert spec["baseOutputDirectory"] == {"outputUriPrefix": "gs://arctrac-team-vertex/runs/r1/"}
    values = {e["name"]: e["value"] for e in pool["containerSpec"]["env"]}
    assert values["WANDB_SECRET"] == "projects/arctrac-team/secrets/wandb-api-key/versions/latest"
    assert "WANDB_API_KEY" not in values and "SMOKE" not in values
    assert not any(len(v) >= 32 and v.isalnum() for v in values.values())  # nothing key-like
    smoke = vf.job_env(CFG, "yolo26n", {}, "abc1234", smoke=True)
    assert smoke["SMOKE"] == "1" and "WANDB_ENTITY" not in smoke


@pytest.mark.parametrize("message, again", [
    ("The VM was preempted", True),
    ("Resources are insufficient in region: us-central1. Please try a different region.", True),
    ("The zone 'us-central1-a' does not have enough resources available to fulfill the "
     "request.", True),
    ("ZONE_RESOURCE_POOL_EXHAUSTED", True),
    ("Quota exceeded for aiplatform.googleapis.com/custom_model_training_preemptible_nvidia_"
     "t4_gpus", False),
    ("The replica workerpool0-0 exited with a non-zero status of 1", False),
    (None, False),
])
def test_only_a_lost_spot_vm_or_no_free_gpu_is_worth_another_try(message, again):
    assert vf.is_preemption(message) is again


def jobs(states: dict[str, tuple[str, str | None]]):
    """A fake wait_job: job name -> (state, error message)."""
    def wait(cfg, name):
        state, message = states[name]
        return {"name": name, "state": f"JOB_STATE_{state}",
                "error": {"message": message} if message else {}}
    return wait


def test_a_preempted_spot_job_is_resubmitted_and_others_are_not(monkeypatch):
    monkeypatch.setattr(vf, "wait_job", jobs({
        "jobs/1": ("FAILED", "The VM was preempted"), "jobs/2": ("SUCCEEDED", None),
        "jobs/3": ("FAILED", "exited with a non-zero status of 1"),
        "jobs/4": ("FAILED", "Quota exceeded for preemptible T4 GPUs")}))
    names = iter(["jobs/1", "jobs/2"])
    job, tries = vf.run_job(CFG, lambda attempt: next(names), retries=2)
    assert job["name"] == "jobs/2" and [t["state"] for t in tries] == ["FAILED", "SUCCEEDED"]
    for name in ("jobs/3", "jobs/4"):  # a crash or a quota error: no second try
        job, tries = vf.run_job(CFG, lambda attempt, name=name: name, retries=2)
        assert job["name"] == name and len(tries) == 1
    job, tries = vf.run_job(CFG, lambda attempt: "jobs/1", retries=1)  # retries used up
    assert len(tries) == 2 and tries[-1]["state"] == "FAILED"


def test_waiting_rides_out_failed_status_checks_then_says_how_to_collect(monkeypatch):
    monkeypatch.setattr(vf, "sleep", lambda s: None)
    answers = iter([vf.GcloudError("token refresh failed"), vf.GcloudError("connection reset"),
                    {"state": "JOB_STATE_RUNNING"}, {"state": "JOB_STATE_SUCCEEDED"}])

    def describe(cfg, name):
        answer = next(answers)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(vf, "describe_job", describe)
    assert vf.wait_job(CFG, "projects/p/locations/us-central1/customJobs/77")["state"] == (
        "JOB_STATE_SUCCEEDED")

    def broken(cfg, name):
        raise vf.GcloudError("network down")

    monkeypatch.setattr(vf, "describe_job", broken)
    with pytest.raises(SystemExit, match="--attach 77"):
        vf.wait_job(CFG, "projects/p/locations/us-central1/customJobs/77")


class FakeGcloud:
    """Records every gcloud call and answers from a table of (first words -> result)."""

    def __init__(self, answers):
        self.calls, self.answers = [], answers

    def __call__(self, cfg, *args, check=True):
        self.calls.append(args)
        for words, (code, out, err) in self.answers.items():
            if args[:len(words)] == words:
                if check and code:
                    raise vf.GcloudError(err)
                return subprocess.CompletedProcess(args, code, out, err)
        return subprocess.CompletedProcess(args, 0, "", "")


def test_an_existing_image_is_reused_and_a_new_one_is_built_from_our_own_bucket(monkeypatch):
    digest = "sha256:" + "b" * 64
    found = FakeGcloud({("artifacts", "docker", "images", "describe"):
                        (0, json.dumps({"image_summary": {"digest": digest}}), "")})
    monkeypatch.setattr(vf, "gcloud", found)
    assert vf.build_image(CFG, b"tar").endswith("@" + digest)
    assert not any(c[:2] == ("builds", "submit") for c in found.calls)

    monkeypatch.setattr(vf, "sleep", lambda s: None)
    build = FakeGcloud({
        ("artifacts", "docker", "images", "describe"): (1, "", "NOT_FOUND: no such image"),
        ("builds", "submit"): (0, json.dumps({"id": "0" * 8 + "-1111-2222-3333-" + "4" * 12}), ""),
        ("builds", "describe"): (0, json.dumps({"status": "SUCCESS", "results": {
            "images": [{"digest": digest}]}}), "")})
    monkeypatch.setattr(vf, "gcloud", build)
    assert vf.build_image(CFG, b"tar").endswith("@" + digest)
    submit = next(c for c in build.calls if c[:2] == ("builds", "submit"))
    assert "--gcs-source-staging-dir=gs://arctrac-team-vertex/source/staging" in submit
    assert "--region=us-central1" in submit and submit[2].startswith("gs://arctrac-team-vertex/")


def finished_job() -> dict:
    return {"name": "projects/arctrac-team/locations/us-central1/customJobs/123",
            "displayName": "uco-finetune", "state": "JOB_STATE_SUCCEEDED",
            "jobSpec": {"baseOutputDirectory": {
                "outputUriPrefix": "gs://arctrac-team-vertex/runs/r/"},
                        "scheduling": {"strategy": "SPOT"},
                        "workerPoolSpecs": [{"machineSpec": {
                            "machineType": "n1-standard-8", "acceleratorType": "NVIDIA_TESLA_T4",
                            "acceleratorCount": 1},
                            "containerSpec": {"imageUri": "img@sha256:x",
                                              "env": [{"name": "BASE", "value": "yolo26n"}]}}]}}


@pytest.mark.parametrize("matches", [True, False])
def test_collect_refuses_weights_the_record_does_not_describe(tmp_path, monkeypatch, matches):
    weights = b"fine-tuned weights"
    record = {"base": "yolo26n", "weights": "models/finetuned/yolo26n-pose-uco.pt",
              "weights_sha256": hashlib.sha256(weights if matches else b"other").hexdigest()}
    got = {}

    def download(cfg, uri, path):
        got[uri] = path
        path.write_bytes(weights if uri.endswith(".pt") else json.dumps(record).encode())

    monkeypatch.setattr(vf, "download", download)
    job = finished_job()
    block = vf.vertex_block(CFG, job, [{"job_id": "123", "state": "SUCCEEDED", "error": None}])
    out, metrics = tmp_path / "models/finetuned/yolo26n-pose-uco.pt", tmp_path / "m.json"
    if not matches:
        with pytest.raises(SystemExit, match="refusing"):
            vf.collect(CFG, job, out, metrics, block, tmp_path)
        assert not out.exists() and not metrics.exists()
        return
    written = vf.collect(CFG, job, out, metrics, block, tmp_path)
    assert set(got) == {"gs://arctrac-team-vertex/runs/r/model/yolo26n-pose-uco.pt",
                        "gs://arctrac-team-vertex/runs/r/model/uco_finetune.json"}
    assert out.read_bytes() == weights and json.loads(metrics.read_text()) == written
    v = written["vertex"]
    assert (v["region"], v["machine_type"], v["accelerator_type"], v["accelerator_count"],
            v["job_id"]) == ("us-central1", "n1-standard-8", "NVIDIA_TESLA_T4", 1, "123")
    assert written["weights"] == "models/finetuned/yolo26n-pose-uco.pt"


def test_runner_local_trains_on_this_machine_with_the_same_flags(tmp_path, monkeypatch):
    params = tmp_path / "params.yaml"
    params.write_text("vertex:\n  runner: local\nuco:\n  finetune:\n    base: yolo26n\n")
    ran = []
    monkeypatch.setattr(vf, "run_command", lambda cmd: ran.append(cmd) or 0)
    assert vf.main(["--params", str(params), "--epochs", "1"]) == 0
    (cmd,) = ran
    assert cmd[1].endswith("eval/uco_finetune.py")
    assert cmd[cmd.index("--epochs") + 1] == "1" and "--params" in cmd
    with pytest.raises(SystemExit, match="need params vertex.runner"):
        vf.main(["--params", str(params), "--smoke"])


def test_a_hung_gcloud_call_fails_and_downloads_are_retried(tmp_path, monkeypatch):
    def hang(cmd, **kwargs):
        raise subprocess.TimeoutExpired(cmd, kwargs.get("timeout"))

    monkeypatch.setattr(vf.subprocess, "run", hang)
    with pytest.raises(vf.GcloudError, match="did not finish"):
        vf.gcloud(CFG, "storage", "cp", "gs://b/x", "x")

    monkeypatch.setattr(vf, "sleep", lambda s: None)
    calls = []

    def flaky(cfg, *args, check=True):
        calls.append(args)
        if len(calls) < 3:
            raise vf.GcloudError("connection reset")
        Path(args[-1]).write_text("{}")
        return subprocess.CompletedProcess(args, 0, "", "")

    monkeypatch.setattr(vf, "gcloud", flaky)
    vf.download(CFG, "gs://b/runs/r/model/uco_finetune.json", tmp_path / "m.json")
    assert len(calls) == 3 and (tmp_path / "m.json").read_text() == "{}"


def test_a_failed_download_after_a_finished_job_says_the_outputs_are_safe(monkeypatch):
    monkeypatch.setattr(vf, "sleep", lambda s: None)

    def broken(cfg, *args, check=True):
        raise vf.GcloudError("network down")

    monkeypatch.setattr(vf, "gcloud", broken)
    job = finished_job()
    with pytest.raises(SystemExit, match=r"(?s)SUCCEEDED, and its outputs are safe in "
                                         r"gs://arctrac-team-vertex/runs/r/model/.*--attach 123"):
        vf.finish(CFG, job, [], (Path("w.pt"), Path("m.json"), Path("smoke")), Path("."))
