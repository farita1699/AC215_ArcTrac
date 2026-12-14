"""The ML workflow's two decisions (docs/ML_WORKFLOW.md): the model gate
(scripts/model_gate.py) and what a change makes the pipeline do (scripts/ml_plan.py)."""

import copy
import json
import runpy
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
gate = runpy.run_path(str(ROOT / "scripts/model_gate.py"))
planner = runpy.run_path(str(ROOT / "scripts/ml_plan.py"))

PARAMS = yaml.safe_load((ROOT / "params.yaml").read_text(encoding="utf-8"))
DVC = yaml.safe_load((ROOT / "dvc.yaml").read_text(encoding="utf-8"))


# ---- model gate ---------------------------------------------------------------

def project(tmp_path, metrics, checks, model="full", dockerfile_model="full", candidate=()):
    """A small repository: one metrics file, a params.yaml and the CV Dockerfile."""
    (tmp_path / "metrics").mkdir()
    (tmp_path / "metrics/eval.json").write_text(json.dumps(metrics))
    (tmp_path / "services/cv-pipeline").mkdir(parents=True)
    (tmp_path / "services/cv-pipeline/Dockerfile").write_text(
        f"FROM python:3.12-slim\nARG POSE_MODEL={dockerfile_model}\n")
    (tmp_path / "params.yaml").write_text(yaml.safe_dump({"model_gate": {
        "serving_model": model, "serving": list(checks), "candidate": list(candidate)}}))
    return tmp_path


def check(path, **bounds):
    return {"file": "metrics/eval.json", "path": path, **bounds}


def test_gate_passes_when_every_number_is_inside_its_bound(tmp_path, capsys):
    root = project(tmp_path, {"full": {"pck": 0.6, "error": 5.0}},
                   [check("{model}.pck", min=0.5), check("{model}.error", max=8.0)])
    assert gate["main"](["--root", str(root)]) == 0
    assert "3 of 3 checks pass." in capsys.readouterr().out  # two metrics and the Dockerfile


@pytest.mark.parametrize("metrics", [
    {"full": {"pck": 0.4, "error": 5.0}},     # below a minimum
    {"full": {"pck": 0.6, "error": 9.0}},     # above a maximum
    {"full": {"pck": 0.6}},                   # a number is missing
    {"full": {"pck": "0.6", "error": 5.0}},   # not a number
    {},                                       # the model was never evaluated
])
def test_gate_closes_on_a_bad_or_missing_number(tmp_path, capsys, metrics):
    root = project(tmp_path, metrics, [check("{model}.pck", min=0.5), check("{model}.error", max=8.0)])
    assert gate["main"](["--root", str(root)]) == 1
    assert "The gate is closed" in capsys.readouterr().out


def test_gate_closes_when_the_metrics_file_is_missing(tmp_path):
    root = project(tmp_path, {"full": {"pck": 0.9}}, [check("{model}.pck", min=0.5)])
    (root / "metrics/eval.json").unlink()
    assert gate["main"](["--root", str(root)]) == 1


def test_bounds_are_inclusive(tmp_path):
    root = project(tmp_path, {"full": {"pck": 0.5, "error": 8.0}},
                   [check("{model}.pck", min=0.5), check("{model}.error", max=8.0)])
    assert gate["main"](["--root", str(root)]) == 0


def test_gate_closes_when_the_image_is_built_with_another_model(tmp_path, capsys):
    root = project(tmp_path, {"full": {"pck": 0.6}}, [check("{model}.pck", min=0.5)], dockerfile_model="lite")
    assert gate["main"](["--root", str(root), "--group", "serving"]) == 1
    assert "ARG POSE_MODEL" in capsys.readouterr().out


def test_another_model_can_be_tried_without_the_dockerfile_check(tmp_path):
    metrics = {"full": {"pck": 0.6}, "lite": {"pck": 0.4}, "heavy": {"pck": 0.7}}
    root = project(tmp_path, metrics, [check("{model}.pck", min=0.5)])
    assert gate["main"](["--root", str(root), "--model", "heavy"]) == 0
    assert gate["main"](["--root", str(root), "--model", "lite"]) == 1


def test_candidate_is_compared_with_the_model_it_started_from(tmp_path):
    better = check("tuned.pck", min_ref="base.pck", margin=0.05)
    no_worse = check("tuned.error", max_ref="base.error")
    for number, (metrics, code) in enumerate([
        ({"base": {"pck": 0.50, "error": 7.0}, "tuned": {"pck": 0.90, "error": 5.0}}, 0),
        ({"base": {"pck": 0.50, "error": 7.0}, "tuned": {"pck": 0.52, "error": 5.0}}, 1),  # inside the margin
        ({"base": {"pck": 0.50, "error": 7.0}, "tuned": {"pck": 0.90, "error": 7.5}}, 1),  # worse on the angle
        ({"tuned": {"pck": 0.90, "error": 5.0}}, 1),                                       # nothing to compare with
    ]):
        (tmp_path / str(number)).mkdir()
        root = project(tmp_path / str(number), metrics, [], candidate=[better, no_worse])
        assert gate["main"](["--root", str(root), "--group", "candidate"]) == code, metrics


def test_groups_are_run_separately(tmp_path):
    root = project(tmp_path, {"full": {"pck": 0.6}, "tuned": {"pck": 0.1}},
                   [check("{model}.pck", min=0.5)], candidate=[check("tuned.pck", min=0.8)])
    assert gate["main"](["--root", str(root), "--group", "serving"]) == 0
    assert gate["main"](["--root", str(root), "--group", "candidate"]) == 1
    assert gate["main"](["--root", str(root)]) == 1


def test_a_check_without_a_bound_is_an_error(tmp_path):
    root = project(tmp_path, {"full": {"pck": 0.6}}, [check("{model}.pck")])
    with pytest.raises(ValueError, match="no min, max"):
        gate["main"](["--root", str(root)])


def test_serving_model_is_printed_for_the_deploy_script(tmp_path, capsys):
    root = project(tmp_path, {}, [], model="heavy")
    assert gate["main"](["--root", str(root), "--serving-model"]) == 0
    assert capsys.readouterr().out.strip() == "heavy"


def test_report_goes_to_the_github_summary(tmp_path, monkeypatch):
    root = project(tmp_path, {"full": {"pck": 0.6}}, [check("{model}.pck", min=0.5)])
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    gate["main"](["--root", str(root)])
    assert "| pass | serving | `full.pck` | 0.6 | >= 0.5 |" in summary.read_text()


def test_the_committed_metrics_pass_the_committed_thresholds():
    """What CI's model-gate job runs: the repository as it is must be deployable."""
    results = gate["run"](ROOT, PARAMS, gate["GROUPS"])
    assert len(results) >= 10
    assert [r for r in results if not r["ok"]] == []


def test_the_lite_model_would_not_be_deployed():
    """The thresholds are real: the smallest MediaPipe model is below them."""
    results = gate["run"](ROOT, PARAMS, ("serving",), "lite")
    assert any(not r["ok"] for r in results)


# ---- what a change makes the pipeline do -------------------------------------

def plan(changed, old=None, retrain="auto"):
    return planner["plan"](changed, DVC, old or PARAMS, PARAMS, retrain)


@pytest.mark.parametrize("changed", [
    ["data/raw/uco-phyrehab.dvc"],                      # new training videos
    ["data/raw/ucophyrehab2_data.jsonl.dvc"],           # new labels
    ["models/yolo26n-pose.pt.dvc"],                     # another base model file
    ["services/cv-pipeline/eval/uco_finetune.py"],      # the training code
    ["services/cv-pipeline/vertex/Dockerfile"],         # the training image
])
def test_new_data_or_training_code_retrains_and_evaluates(changed):
    result = plan(changed)
    assert result["retrain"] and result["evaluate"]
    assert result["reasons"] == [f"retrain: {changed[0]}"]


@pytest.mark.parametrize("changed", [
    ["services/cv-pipeline/app/angles.py"],             # the service's own measuring code
    ["services/cv-pipeline/eval/uco_eval.py"],          # the scoring code
    ["data/raw/rehab24-6.dvc"],                         # evaluation-only data
    ["models/pose_landmarker_full.task.dvc"],           # the serving model's file
])
def test_scoring_changes_evaluate_without_a_paid_retrain(changed):
    result = plan(changed)
    assert not result["retrain"] and result["evaluate"]


@pytest.mark.parametrize("changed", [
    ["README.md"],
    ["frontend/src/live/tracker.ts"],
    ["backend/app/main.py"],
    ["services/cv-pipeline/uv.lock"],                   # a lock-file bump alone
    ["services/cv-pipeline/tests/test_angles.py"],
])
def test_unrelated_changes_do_nothing(changed):
    assert plan(changed) == {"retrain": False, "evaluate": False, "reasons": []}


def changed_params(*path, value):
    old = copy.deepcopy(PARAMS)
    node = old
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    return old


def test_training_settings_retrain():
    result = plan(["params.yaml"], changed_params("uco", "finetune", "epochs", value=3))
    assert result["retrain"] and result["reasons"] == ["retrain: params.yaml: uco.finetune"]
    assert plan(["params.yaml"], changed_params("uco_split", "seed", value=7))["retrain"]


def test_evaluation_settings_only_evaluate():
    result = plan(["params.yaml"], changed_params("uco", "lag", value=4))
    assert not result["retrain"] and result["evaluate"]


def test_logging_machine_and_gate_settings_do_nothing():
    for old in (changed_params("wandb", "project", value="other"),
                changed_params("vertex", "machine_type", value="n1-standard-4"),
                changed_params("model_gate", "serving_model", value="heavy")):
        assert plan(["params.yaml"], old) == {"retrain": False, "evaluate": False, "reasons": []}


def test_retrain_can_be_forced_or_forbidden_by_hand():
    assert plan(["README.md"], retrain="always") == {
        "retrain": True, "evaluate": True, "reasons": ["retrain: asked for (always)"]}
    result = plan(["data/raw/uco-phyrehab.dvc"], retrain="never")
    assert not result["retrain"] and result["evaluate"]  # the data is still scored again


def test_the_training_stage_reads_the_split_through_the_stage_that_writes_it():
    """data/splits/uco_flexion.json is written by uco-flexion-split, so it is not a source
    itself: the raw data and the split's code and settings behind it are."""
    sources, _ = planner["closure"]([planner["TRAIN_STAGE"]], planner["stages"](DVC, PARAMS))
    assert "data/splits/uco_flexion.json" not in sources
    assert {"data/raw/uco-phyrehab", "services/cv-pipeline/eval/uco_split.py"} <= sources


def test_a_commit_without_params_yaml_reads_as_no_settings(tmp_path):
    """The push that first brings the pipeline to a branch: the commit before it has no
    params.yaml, and the plan must still be made."""
    import subprocess

    def git(*args):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
                       cwd=tmp_path, check=True, capture_output=True)

    git("init", "-q")
    (tmp_path / "README.md").write_text("before\n")
    git("add", "."), git("commit", "-q", "-m", "before")
    (tmp_path / "params.yaml").write_text("uco_finetune:\n  epochs: 3\n")
    git("add", "."), git("commit", "-q", "-m", "after")

    assert planner["settings_at"](tmp_path, "HEAD~1") == {}
    assert planner["settings_at"](tmp_path, "HEAD") == {"uco_finetune": {"epochs": 3}}
