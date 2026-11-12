"""Calibrate the movement-check thresholds (app/movement.py RULES) on UCO's clean videos.

UCO's volunteers are healthy and do shoulder flexion as instructed, so a movement
check that flags them is mostly a false alarm. For each check this reads its value on
every clean video from per_clip.csv (uco_eval.py), in ArcTrac's production setting:
MediaPipe full, image angles, the marked arm (side_mode forced). It then proposes the
threshold that flags at most --target of those videos, but never a more sensitive one
than the current threshold: clean videos say what normal looks like, not whether a real
fault would still be caught (that needs recordings with deliberate faults, docs/cv
experiment 6). The moderate level keeps its current distance from the threshold.

The threshold must also hold on subjects it did not see. Subjects differ (some bend
the elbow far more than others), so over --splits seeded splits into two thirds and
one third of the subjects (a subject's ten videos never sit on both sides), the median
false-alarm rate on the held-out third must be at most --target too; the report gives
that median and the worst split.

    uv run --project services/cv-pipeline python services/cv-pipeline/eval/check_calibration.py \\
        [--per-clip data/processed/uco-phyrehab/eval/per_clip.csv] [--model full] \\
        [--target 0.05] [--splits 50]

Prints a markdown report. The new thresholds are copied into app/movement.py by hand
(and CHECKS_VERSION bumped), so a change to production stays a reviewed code change."""

import argparse
import csv
import math
import random
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # services/cv-pipeline
from app.movement import RULES, Rule

DEFAULT_PER_CLIP = Path("data/processed/uco-phyrehab/eval/per_clip.csv")
ASSESSED = ("flagged", "ok")  # not_assessed rows carry no value


@dataclass
class Sample:
    subject: str
    view: str
    value: float


def load(per_clip: Path, model: str = "full", source: str = "image",
         side_mode: str = "forced", movement: str = "flexion") -> list[dict]:
    with per_clip.open(newline="", encoding="utf-8") as f:
        return [r for r in csv.DictReader(f)
                if r["model"] == model and r["source"] == source
                and r["side_mode"] == side_mode and r["movement"] == movement]


def samples(rows: list[dict], check: str) -> list[Sample]:
    return [Sample(r["subject"], r["view"], float(r[f"{check}_value"])) for r in rows
            if r.get(f"{check}_status") in ASSESSED and r.get(f"{check}_value") not in ("", None)]


def flagged(values: list[float], rule: Rule, threshold: float) -> int:
    return sum(rule.reached(v, threshold) for v in values)


def least_sensitive_needed(values: list[float], rule: Rule, target: float) -> float:
    """The threshold, starting from the current one and moving only toward fewer
    flags, at which at most `target` of `values` are flagged. Values are whole
    numbers (movement.py rounds them), so whole-number steps are exact."""
    allowed = math.floor(target * len(values))
    step = -1 if rule.lower_is_worse else 1
    t = rule.threshold
    while flagged(values, rule, t) > allowed:
        t += step
    return t


def split_subjects(subjects: set[str], seed: int, calib_share: float = 2 / 3) -> tuple[set, set]:
    ordered = sorted(subjects, key=lambda s: (len(s), s))
    random.Random(seed).shuffle(ordered)
    cut = round(len(ordered) * calib_share)
    return set(ordered[:cut]), set(ordered[cut:])


def held_out_rates(ss: list[Sample], rule: Rule, threshold: float, splits: int) -> list[float]:
    """False-alarm rate on the held-out third of the subjects, one per seeded split."""
    subjects = {s.subject for s in ss}
    rates = []
    for seed in range(splits):
        _, held = split_subjects(subjects, seed)
        vs = [s.value for s in ss if s.subject in held]
        if vs:
            rates.append(flagged(vs, rule, threshold) / len(vs))
    return rates


def propose(ss: list[Sample], rule: Rule, target: float, splits: int) -> float:
    """The first threshold, from the current one toward fewer flags, that flags at
    most `target` of all clean videos AND of the held-out subjects (median over splits)."""
    values = [s.value for s in ss]
    step = -1 if rule.lower_is_worse else 1
    t = least_sensitive_needed(values, rule, target)
    while np.median(held_out_rates(ss, rule, t, splits)) > target:
        t += step
    return t


def quantiles(values: list[float], lower_is_worse: bool) -> str:
    qs = (50, 10, 5, 1) if lower_is_worse else (50, 90, 95, 99)
    v = np.asarray(values)
    return " / ".join(f"{np.percentile(v, q):.0f}" for q in qs)


def _rate(n: int, total: int) -> str:
    return f"{n}/{total} ({100 * n / total:.0f}%)" if total else "–"


def _held(rates: list[float]) -> str:
    return f"{np.median(rates):.0%} (worst {max(rates):.0%})" if rates else "–"


def calibrate(rows: list[dict], target: float, splits: int) -> list[dict]:
    """One result per check: distribution, current and proposed thresholds, and the
    false-alarm rate of each on all clean videos and on held-out subjects."""
    out = []
    for check, rule in RULES.items():
        ss = samples(rows, check)
        values = [s.value for s in ss]
        if not values:
            out.append({"check": check, "n": 0})
            continue
        proposed = propose(ss, rule, target, splits)
        gap = rule.moderate - rule.threshold
        out.append({
            "check": check, "rule": rule, "n": len(values), "values": values, "samples": ss,
            "quantiles": quantiles(values, rule.lower_is_worse),
            "current_flags": flagged(values, rule, rule.threshold),
            "current_held": held_out_rates(ss, rule, rule.threshold, splits),
            "proposed": proposed, "proposed_moderate": proposed + gap,
            "proposed_flags": flagged(values, rule, proposed),
            "proposed_held": held_out_rates(ss, rule, proposed, splits),
        })
    return out


def report(results: list[dict], model: str, target: float, splits: int, n_videos: int,
           n_subjects: int) -> str:
    lines = [
        "# Movement-check calibration on UCO clean videos",
        "",
        (f"- Videos: {n_videos} ({n_subjects} subjects), MediaPipe `{model}`, image angles, "
         "marked arm (side_mode forced), shoulder flexion"),
        (f"- Target: at most {target:.0%} of clean videos flagged, overall and on held-out "
         "subjects; a threshold only ever moves toward fewer flags"),
        (f"- Held-out: {splits} seeded splits of the subjects into 2/3 and 1/3; the false-alarm "
         "rate on the held-out third, median (and worst split)"),
        "",
        ("| Check | Unit | Assessed | Clean values: median / P90 / P95 / P99 "
         "(fast_lowering: median / P10 / P5 / P1) | Current: threshold → flagged; held-out | "
         "Proposed: threshold (moderate) → flagged; held-out |"),
        "|---|---|---|---|---|---|",
    ]
    for r in results:
        if not r["n"]:
            lines.append(f"| {r['check']} | | 0 | – | – | – |")
            continue
        rule = r["rule"]
        op = "≤" if rule.lower_is_worse else "≥"
        lines.append(
            f"| {r['check']} | {rule.unit} | {r['n']} | {r['quantiles']} "
            f"| {op} {rule.threshold:g} → {_rate(r['current_flags'], r['n'])}; "
            f"{_held(r['current_held'])} "
            f"| {op} {r['proposed']:g} ({op} {r['proposed_moderate']:g}) → "
            f"{_rate(r['proposed_flags'], r['n'])}; {_held(r['proposed_held'])} |")
    lines += ["", "## By view, proposed thresholds", "",
              "| Check | profile | front-oblique | rear-oblique |",
              "|---|---|---|---|"]
    for r in results:
        if not r["n"]:
            continue
        cells = []
        for view in ("profile", "front-oblique", "rear-oblique"):
            vs = [s.value for s in r["samples"] if s.view == view]
            cells.append(_rate(flagged(vs, r["rule"], r["proposed"]), len(vs)))
        lines.append(f"| {r['check']} | " + " | ".join(cells) + " |")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--per-clip", type=Path, default=DEFAULT_PER_CLIP)
    p.add_argument("--model", default="full", help="MediaPipe model the service runs")
    p.add_argument("--target", type=float, default=0.05, help="largest share of clean videos flagged")
    p.add_argument("--splits", type=int, default=50, help="seeded subject splits for the held-out check")
    args = p.parse_args(argv)
    rows = load(args.per_clip, args.model)
    if not rows:
        raise SystemExit(f"no {args.model}/image/forced flexion rows in {args.per_clip}")
    results = calibrate(rows, args.target, args.splits)
    print(report(results, args.model, args.target, args.splits, len(rows),
                 len({r["subject"] for r in rows})), end="")


if __name__ == "__main__":
    main()
