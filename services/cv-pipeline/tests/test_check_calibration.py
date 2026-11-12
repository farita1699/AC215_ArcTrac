"""Movement-check calibration on clean videos (synthetic per_clip rows; no UCO data)."""

import csv
import random
import statistics

import pytest

from app.movement import RULES, Rule
from eval import check_calibration as cc

FIELDS = ["model", "source", "side_mode", "movement", "subject", "view",
          *[f"{c}_{k}" for c in RULES for k in ("status", "value")]]


def row(subject, view="profile", **values):
    r = {"model": "full", "source": "image", "side_mode": "forced", "movement": "flexion",
         "subject": str(subject), "view": view}
    for check in RULES:
        v = values.get(check)
        r[f"{check}_status"] = "not_assessed" if v is None else "ok"
        r[f"{check}_value"] = "" if v is None else str(v)
    return r


GEOMETRY_LEAN = Rule(10, 20, "deg")  # fixed rules, independent of today's RULES
GEOMETRY_ELBOW = Rule(30, 50, "deg")


def test_threshold_only_moves_toward_fewer_flags():
    rule = GEOMETRY_LEAN  # flagged at >= 10
    values = [2] * 90 + [11] * 6 + [14] * 4  # 10% would be flagged now
    t = cc.least_sensitive_needed(values, rule, 0.05)
    assert t == 12 and cc.flagged(values, rule, t) == 4  # 4/100 <= 5%
    quiet = [1] * 100  # nothing flagged: keep the current, more sensitive threshold
    assert cc.least_sensitive_needed(quiet, rule, 0.05) == rule.threshold


def test_lower_is_worse_moves_down():
    rule = Rule(50, 33, "%", lower_is_worse=True)  # flagged at <= 50 %
    values = [100] * 90 + [45] * 10
    t = cc.least_sensitive_needed(values, rule, 0.05)
    assert t == 44 and cc.flagged(values, rule, t) == 0


def test_subject_split_is_stable_and_disjoint():
    subjects = {str(i) for i in range(27)}
    a, b = cc.split_subjects(subjects, seed=0)
    assert a.isdisjoint(b) and a | b == subjects and len(a) == 18
    assert cc.split_subjects(subjects, seed=0) == (a, b)


def test_proposal_holds_overall_and_on_held_out_subjects():
    # 27 subjects x 10 videos; a few subjects bend the elbow a lot, as on UCO.
    rng = random.Random(1)
    ss = [cc.Sample(str(s), "profile", rng.choice((20, 25, 30, 35, 40, 45, 50, 55, 60))
                    if s < 6 else rng.randint(5, 35)) for s in range(27) for _ in range(10)]
    rule = GEOMETRY_ELBOW
    t = cc.propose(ss, rule, 0.05, splits=50)
    values = [s.value for s in ss]

    def ok(threshold):
        return (cc.flagged(values, rule, threshold) <= 0.05 * len(values)
                and statistics.median(cc.held_out_rates(ss, rule, threshold, 50)) <= 0.05)

    assert t > rule.threshold and ok(t)
    assert not ok(t - 1)  # one step more sensitive fails a condition


def test_load_keeps_only_the_production_setting(tmp_path):
    rows = [row(1, trunk_lean=3), {**row(2, trunk_lean=30), "side_mode": "as_is"},
            {**row(3, trunk_lean=30), "model": "lite"}, {**row(4, trunk_lean=30), "source": "world"}]
    path = tmp_path / "per_clip.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    loaded = cc.load(path)
    assert [r["subject"] for r in loaded] == ["1"]


def test_report_on_a_synthetic_population(tmp_path, capsys):
    rows = []
    for s in range(27):
        for cam, view in enumerate(("profile", "profile", "profile", "front-oblique", "rear-oblique")):
            lean = 14 if (s * 5 + cam) % 10 == 0 else 3  # 14 of 135 clean videos lean 14
            rows.append(row(s, view, trunk_lean=lean, bent_elbow=10, uneven_reps=5,
                            fast_lowering=95, shoulder_hiking=None if view == "profile" else 12))
    path = tmp_path / "per_clip.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    cc.main(["--per-clip", str(path)])
    text = capsys.readouterr().out
    lean = next(line for line in text.splitlines() if line.startswith("| trunk_lean | deg |"))
    current = RULES["trunk_lean"].threshold
    assert f"≥ {current:g} → 14/135 (10%)" in lean  # current: every lean of 14 is flagged
    assert "≥ 15 (≥ 25) → 0/135 (0%); 0% (worst 0%)" in lean  # proposed: above the clean leans
    hike = next(line for line in text.splitlines() if line.startswith("| shoulder_hiking"))
    assert "| 54 |" in hike  # side-on videos are not assessed


def test_missing_rows_is_an_error(tmp_path):
    path = tmp_path / "per_clip.csv"
    path.write_text(",".join(FIELDS) + "\n", encoding="utf-8")
    with pytest.raises(SystemExit):
        cc.main(["--per-clip", str(path)])
