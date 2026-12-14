"""What the ML workflow has to do for a range of commits (docs/ML_WORKFLOW.md).

.github/workflows/ml.yml runs this first. It compares two commits and answers two
questions from the pipeline's own description (dvc.yaml, params.yaml):

  retrain    did the training data, the training code or the training settings change?
             Then the fine-tuning job (stage uco-finetune, a Vertex AI GPU job) runs again.
  evaluate   did anything the evaluation stages read change (data, models, the CV
             service's code, the scoring code, their settings)? Then they run again.
             A retrain always brings an evaluation with it.

    python scripts/ml_plan.py --base <commit> --head <commit> [--retrain auto|always|never]

The answers go to stdout and, in GitHub Actions, to the step's outputs.
"""

import argparse
import fnmatch
import os
import re
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
TRAIN_STAGE = "uco-finetune"
EVAL_STAGES = ("uco-eval", "rehab24-eval")
# What retrains: the data and model files the training stage reads (found through
# dvc.yaml), plus the code and settings of the training itself. A change to the CV
# service's angle code alone re-scores the models but does not pay for a new GPU run.
TRAINING_CODE = ("services/cv-pipeline/eval/uco_finetune.py",
                 "services/cv-pipeline/eval/vertex_finetune.py",
                 "services/cv-pipeline/vertex")
TRAINING_PARAMS = ("uco.finetune", "uco_split")
DATA_ROOTS = ("data/", "models/")
# Never a reason on their own: a lock-file bump would otherwise re-extract every video,
# and the W&B and Vertex AI settings say where a run is logged and on which machine.
IGNORED_FILES = ("uv.lock",)
IGNORED_PARAMS = ("wandb", "vertex")


def lookup(data, path: str):
    for key in path.split("."):
        if not isinstance(data, dict) or key not in data:
            return None
        data = data[key]
    return data


def interpolate(text: str, params: dict) -> str:
    """dvc.yaml's ${a.b} filled in from params.yaml; a foreach stage's ${item} becomes *."""
    def value(match):
        found = lookup(params, match.group(1))
        return "*" if match.group(1) == "item" or found is None else str(found)
    return re.sub(r"\$\{([\w.]+)\}", value, text)


def stages(dvc: dict, params: dict) -> dict:
    """name -> {"deps": [...], "outs": [...], "params": [...]}, paths interpolated."""
    def names(entries):
        return [interpolate(e if isinstance(e, str) else next(iter(e)), params) for e in entries or []]

    result = {}
    for name, stage in dvc["stages"].items():
        stage = stage.get("do", stage)
        result[name] = {"deps": names(stage.get("deps")),
                        "outs": names(stage.get("outs")) + names(stage.get("metrics")),
                        "params": [p for p in stage.get("params") or [] if isinstance(p, str)]}
    return result


def within(path: str, folder: str) -> bool:
    return fnmatch.fnmatch(path, folder) or fnmatch.fnmatch(path, folder.rstrip("/") + "/*")


def closure(names, all_stages: dict) -> tuple[set, set]:
    """The source files and the settings a set of stages depends on, through every
    stage upstream of them. A dependency that another stage writes is followed into
    that stage instead of being counted as a source."""
    sources, settings, seen, todo = set(), set(), set(), list(names)
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        settings.update(all_stages[name]["params"])
        for dep in all_stages[name]["deps"]:
            makers = [other for other, stage in all_stages.items() if other != name and any(
                within(dep, out) or within(out, dep) for out in stage["outs"])]
            if makers:
                todo.extend(makers)
            else:
                sources.add(dep)
    return sources, settings


def touched(changed, sources) -> list[str]:
    """The changed files that are one of the sources: the file itself, a file inside a
    source folder, or the .dvc pointer of a source that DVC stores."""
    return sorted(
        file for file in changed
        if not file.endswith(IGNORED_FILES) and any(
            within(file, source) or fnmatch.fnmatch(file, source.rstrip("/") + ".dvc")
            for source in sources))


def changed_settings(keys, old: dict, new: dict) -> list[str]:
    return sorted(key for key in keys
                  if key.split(".")[0] not in IGNORED_PARAMS and lookup(old, key) != lookup(new, key))


def plan(changed, dvc: dict, old_params: dict, new_params: dict, retrain: str = "auto") -> dict:
    """{"retrain": bool, "evaluate": bool, "reasons": [...]} for a list of changed files."""
    all_stages = stages(dvc, new_params)
    train_sources, _ = closure([TRAIN_STAGE], all_stages)
    train_data = {s for s in train_sources if s.startswith(DATA_ROOTS)}
    train = touched(changed, train_data | set(TRAINING_CODE)) + [
        f"params.yaml: {key}" for key in changed_settings(TRAINING_PARAMS, old_params, new_params)]

    eval_sources, eval_keys = closure(EVAL_STAGES, all_stages)
    scored = touched(changed, eval_sources) + [
        f"params.yaml: {key}" for key in changed_settings(eval_keys, old_params, new_params)]

    do_train = bool(train) if retrain == "auto" else retrain == "always"
    reasons = [f"retrain: {r}" for r in train] if retrain == "auto" else [f"retrain: asked for ({retrain})"]
    reasons += [f"evaluate: {r}" for r in scored if r not in train]
    return {"retrain": do_train, "evaluate": do_train or bool(scored), "reasons": reasons}


def git(root: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=root, check=True, capture_output=True,
                          text=True, encoding="utf-8").stdout


def settings_at(root: Path, commit: str) -> dict:
    """params.yaml as it was at a commit; empty when the commit has no such file (the
    first push that brings the pipeline to a branch)."""
    shown = subprocess.run(["git", "show", f"{commit}:params.yaml"], cwd=root, check=False,
                           capture_output=True, text=True, encoding="utf-8")
    return (yaml.safe_load(shown.stdout) or {}) if shown.returncode == 0 else {}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True, help="the commit before the change")
    parser.add_argument("--head", default="HEAD")
    parser.add_argument("--retrain", choices=("auto", "always", "never"), default="auto")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args(argv)

    base = args.base
    # A first push to a branch has no "before" commit (GitHub sends zeros): take the parent.
    if not base.strip("0") or subprocess.run(["git", "cat-file", "-e", f"{base}^{{commit}}"],
                                             cwd=args.root, capture_output=True, check=False).returncode:
        base = f"{args.head}~1"
    changed = git(args.root, "diff", "--name-only", base, args.head).split()
    old_params = settings_at(args.root, base)
    new_params = settings_at(args.root, args.head)
    dvc = yaml.safe_load(git(args.root, "show", f"{args.head}:dvc.yaml"))

    result = plan(changed, dvc, old_params, new_params, args.retrain)
    lines = [f"retrain={str(result['retrain']).lower()}", f"evaluate={str(result['evaluate']).lower()}"]
    print("\n".join(lines))
    print("\n".join(result["reasons"]) or "nothing the pipeline reads has changed")
    if os.getenv("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            out.write("\n".join(lines) + "\n")
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
            out.write(f"### ML plan ({base[:7]} to {args.head[:7]})\n\n"
                      f"Retrain: **{result['retrain']}**, evaluate: **{result['evaluate']}**\n\n"
                      + "".join(f"- {reason}\n" for reason in result["reasons"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
