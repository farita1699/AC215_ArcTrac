"""The model gate: fail unless a pose model meets its thresholds (docs/ML_WORKFLOW.md).

The thresholds are in params.yaml (`model_gate`); the numbers come from the committed
metrics files that the evaluation stages of dvc.yaml write. Exit code 0 = every check
holds, 1 = at least one does not (or a number is missing), so a CI job or a deploy
script that runs this stops on a model that is not good enough.

    python scripts/model_gate.py                    serving model and candidate
    python scripts/model_gate.py --group serving    the model the CV image is built with
    python scripts/model_gate.py --group candidate  the fine-tuned model
    python scripts/model_gate.py --model heavy      would another model pass?
    python scripts/model_gate.py --serving-model    print the serving model's name

For the serving group it also checks that services/cv-pipeline/Dockerfile builds the
image with the model that was checked.
"""

import argparse
import json
import os
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = "services/cv-pipeline/Dockerfile"
GROUPS = ("serving", "candidate")


def lookup(data, path: str):
    """The value at a dotted path, or None when any step is missing."""
    for key in path.split("."):
        if not isinstance(data, dict) or key not in data:
            return None
        data = data[key]
    return data


def evaluate(check: dict, metrics: dict, model: str) -> dict:
    """One check against the loaded metrics file. A missing number fails."""
    path = check["path"].format(model=model)
    value = lookup(metrics, path)
    margin = check.get("margin", 0)
    bounds = []  # (sign, bound, where the bound comes from)
    for key, sign in (("min", ">="), ("max", "<=")):
        if key in check:
            bounds.append((sign, check[key], ""))
        if f"{key}_ref" in check:
            ref_path = check[f"{key}_ref"].format(model=model)
            ref = lookup(metrics, ref_path)
            if isinstance(ref, (int, float)) and not isinstance(ref, bool):
                ref = ref + margin if key == "min" else ref - margin
            bounds.append((sign, ref, ref_path + (f" with margin {margin}" if margin else "")))
    if not bounds:
        raise ValueError(f"check on {path} has no min, max, min_ref or max_ref")

    def number(x):
        return isinstance(x, (int, float)) and not isinstance(x, bool)

    ok = number(value) and all(
        number(bound) and (value >= bound if sign == ">=" else value <= bound)
        for sign, bound, _ in bounds)
    rule = " and ".join(
        f"{sign} {round(bound, 4) if number(bound) else 'missing'}" + (f" ({source})" if source else "")
        for sign, bound, source in bounds)
    return {"file": check["file"], "path": path, "value": value, "rule": rule, "ok": bool(ok)}


def dockerfile_model(root: Path) -> str | None:
    match = re.search(r"^ARG POSE_MODEL=(\S+)", (root / DOCKERFILE).read_text(encoding="utf-8"), re.MULTILINE)
    return match.group(1) if match else None


def run(root: Path, params: dict, groups, model: str | None = None) -> list[dict]:
    """Every check of the chosen groups, each with its result."""
    gate = params["model_gate"]
    serving = model or gate["serving_model"]
    loaded: dict[str, dict] = {}
    results = []
    for group in groups:
        for check in gate.get(group, []):
            if check["file"] not in loaded:
                file = root / check["file"]
                loaded[check["file"]] = json.loads(file.read_text(encoding="utf-8")) if file.is_file() else {}
            results.append({"group": group, **evaluate(check, loaded[check["file"]], serving)})
    if "serving" in groups and model is None:
        built = dockerfile_model(root)
        results.append({"group": "serving", "file": DOCKERFILE, "path": "ARG POSE_MODEL", "value": built,
                        "rule": f"= {serving} (model_gate.serving_model)", "ok": built == serving})
    return results


def table(results: list[dict], serving: str) -> str:
    lines = [f"### Model gate (serving model: {serving})", "",
             "| | Group | Metric | Value | Must be | File |", "|---|---|---|---|---|---|"]
    for r in results:
        value = "missing" if r["value"] is None else r["value"]
        lines.append(f"| {'pass' if r['ok'] else 'FAIL'} | {r['group']} | `{r['path']}` | {value} "
                     f"| {r['rule']} | `{r['file']}` |")
    failed = sum(not r["ok"] for r in results)
    lines += ["", f"{len(results) - failed} of {len(results)} checks pass."
              + ("" if not failed else " The gate is closed: this model is not deployed.")]
    return "\n".join(lines)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--group", choices=(*GROUPS, "all"), default="all")
    parser.add_argument("--model", help="check this model instead of model_gate.serving_model")
    parser.add_argument("--serving-model", action="store_true", help="print the serving model and exit")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args(argv)

    params = yaml.safe_load((args.root / "params.yaml").read_text(encoding="utf-8"))
    serving = args.model or params["model_gate"]["serving_model"]
    if args.serving_model:
        print(serving)
        return 0
    groups = GROUPS if args.group == "all" else (args.group,)
    results = run(args.root, params, groups, args.model)
    report = table(results, serving)
    print(report)
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as out:
            out.write(report + "\n")
    return 0 if all(r["ok"] for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
