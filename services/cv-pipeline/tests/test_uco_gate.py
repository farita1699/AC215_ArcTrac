"""The gate check (eval/uco_gate.py): ArcTrac's unchanged analyze on the near and the far
arm with the visibility threshold lowered, the near-vs-far elbow AUC, the held-out
threshold choice, and its report section."""

import itertools

import numpy as np
import pytest

from app import analysis
from app.angles import LANDMARKS
from eval import uco, uco_eval, uco_gate, uco_report
from tests.test_uco_eval import PRM, synthetic_clip


def brute_auc(pos, neg):
    pairs = list(itertools.product(pos, neg))
    return sum(1.0 if p > n else 0.5 if p == n else 0.0 for p, n in pairs) / len(pairs)


def test_auc_ranks_with_ties_and_skips_missing_scores():
    assert uco_gate.auc([0.9, 0.8], [0.1, 0.2]) == 1.0
    assert uco_gate.auc([0.1], [0.9]) == 0.0
    assert uco_gate.auc([0.5, 0.5], [0.5]) == 0.5
    assert uco_gate.auc([0.3, 0.7, 0.7], [0.7, 0.1]) == pytest.approx(4 / 6)
    assert uco_gate.auc([0.9, np.nan], [0.1]) == 1.0
    assert uco_gate.auc([], [0.1]) is None and uco_gate.auc([np.nan], [0.2]) is None
    rng = np.random.default_rng(0)
    pos, neg = rng.random(40).round(1), rng.random(30).round(1)  # many ties
    assert uco_gate.auc(pos, neg) == pytest.approx(brute_auc(pos, neg))


def test_min_visibility_sets_the_threshold_and_always_puts_it_back():
    before = analysis.MIN_VISIBILITY
    with uco_gate.min_visibility(0.3):
        assert analysis.MIN_VISIBILITY == 0.3
    assert analysis.MIN_VISIBILITY == before
    with pytest.raises(RuntimeError), uco_gate.min_visibility(0.2):
        raise RuntimeError
    assert analysis.MIN_VISIBILITY == before


def test_thresholds_run_highest_first_and_always_include_production():
    assert uco_gate.thresholds([0.3, 0.4, 0.4]) == [0.5, 0.4, 0.3]
    assert uco_gate.thresholds([0.3, 0.7]) == [0.7, 0.5, 0.3]
    assert uco_gate.key(0.35) == "at_0_35" and uco_gate.key(0.5) == "at_0_50"
    # At 0 the elbow marked_arm_only hides would count again (and NaN hides nothing).
    for bad in ([0.0], [-0.1], [float("nan")], [1.5]):
        with pytest.raises(ValueError, match=r"in \(0, 1\]"):
            uco_gate.thresholds(bad)
    with pytest.raises(ValueError, match="two decimals"):  # 0.499 would overwrite 0.5's key
        uco_gate.thresholds([0.499])


def test_gate_video_passes_the_near_arm_and_stops_the_far_one_until_the_threshold_drops(tmp_path):
    # Both arms rise, as in UCO; the far (left) elbow scores 0.3 on every frame, as a
    # model that sees it is behind the body would score it.
    cache, truth, step, lag = synthetic_clip("right", n_reps=3, peak=150.0, other_peak=150.0)
    cache["image"][:, LANDMARKS["left"]["elbow"], 2] = 0.3
    clip = uco.Clip(tmp_path, "7", "13", 0)  # right arm, profile cam
    gt = uco_eval.gt_peaks(truth.p3d, truth.reps, step, lag)
    rows, elbows = uco_eval.gate_video(clip, "full", cache, gt, [0.5, 0.3])
    by = {(r["arm"], r["threshold"]): r for r in rows}
    assert set(by) == {("near", 0.5), ("near", 0.3), ("far", 0.5), ("far", 0.3)}
    near, far = by[("near", 0.5)], by[("far", 0.5)]
    assert near["gate_pass"] and near["arctrac_side"] == "right" and near["rep_exact"]
    assert near["peak_err_forearm"] == pytest.approx(0, abs=1)
    assert not far["gate_pass"] and "hidden" in far["issues"]
    assert by[("far", 0.3)]["gate_pass"] and by[("far", 0.3)]["arctrac_side"] == "left"
    assert analysis.MIN_VISIBILITY == 0.5
    assert np.all(elbows["far"] == 0.3) and len(elbows["near"]) == len(cache["frame"])
    # At production's threshold the near arm is the forced row of score_video.
    scored = uco_eval.score_video(clip, "full", cache, truth, gt, PRM)
    forced = next(r for r in scored if r["side_mode"] == "forced" and r["source"] == "image")
    assert all(forced[k] == near[k] for k in ("gate_pass", "quality_score", "peak_deg",
                                              "rep_count"))
    uco_eval.check_gate_sweep(scored, rows)  # agrees: no exit
    with pytest.raises(SystemExit):
        uco_eval.check_gate_sweep(scored, [near | {"peak_deg": near["peak_deg"] + 1}])


def sweep_rows(model, fail_near=(), far_from=0.3, rep_miss=()):
    """Rows of four subjects, one video each: the near arm passes except at the
    (subject, threshold) pairs in fail_near; the far arm passes at far_from and below."""
    rows = []
    for s in ("0", "1", "2", "3"):
        for t in (0.6, 0.5, 0.4, 0.3):
            for arm in uco_gate.ARMS:
                near = arm == "near"
                rows.append({
                    "model": model, "exercise": "09", "subject": s, "camera": 0, "arm": arm,
                    "threshold": t,
                    "gate_pass": (s, t) not in fail_near if near else t <= far_from,
                    "peak_err_marker": 5.0 if t == 0.5 else 7.0, "peak_in_bracket": True,
                    "rep_exact": (s, t) not in rep_miss})
    return rows


def summary():
    rows = (sweep_rows("movenet_thunder", fail_near={("0", 0.6), ("0", 0.5)},
                       rep_miss={("3", 0.5)})
            + sweep_rows("full", far_from=0.0)
            + sweep_rows("movenet_lightning", fail_near={(s, t) for s in "01"
                                                         for t in (0.6, 0.5, 0.4, 0.3)}))
    scores = {m: {"near": [np.array([0.9, 0.8])], "far": [np.array([0.2, 0.84])]}
              for m in ("movenet_thunder", "full", "movenet_lightning")}
    return uco_gate.summarize(rows, scores, ["full", "movenet_lightning", "movenet_thunder"],
                              ["0", "1", "2", "3"], [0.6, 0.5, 0.4, 0.3], 0.95)


def test_summarize_chooses_on_the_first_half_of_the_subjects_and_tests_on_the_second():
    s = summary()
    assert s["setup"] == {"thresholds": [0.6, 0.5, 0.4, 0.3], "production": 0.5,
                          "target_pass": 0.95, "tune_subjects": ["0", "1"],
                          "test_subjects": ["2", "3"]}
    e = s["models"]["movenet_thunder"]
    assert e["videos"] == 4 and e["elbow_auc_near_vs_far"] == 0.75
    assert e["elbow_score_median"] == {"near": 0.85, "far": 0.52}
    assert e["gate_passes"] == {"at_0_60": {"near": 3, "far": 0}, "at_0_50": {"near": 3, "far": 0},
                                "at_0_40": {"near": 4, "far": 0}, "at_0_30": {"near": 4, "far": 4}}
    held = e["held_out"]
    assert held["threshold"] == 0.4  # subject 0 fails at 0.5: half the tuning videos
    assert held["test"]["at_0_50"] == {
        "videos": 2, "near_pass": 2, "far_pass": 0, "peak_error_vs_marker_median_deg": 5.0,
        "peak_in_bracket": 2, "bracket_videos": 2, "reps_exact": 1, "reps_videos": 2}
    assert held["test"]["at_0_40"]["peak_error_vs_marker_median_deg"] == 7.0
    full = s["models"]["full"]["held_out"]  # passes at 0.6 too: the choice stops at 0.5
    assert full["threshold"] == 0.5 and list(full["test"]) == ["at_0_50"]
    never = s["models"]["movenet_lightning"]["held_out"]
    assert never["threshold"] is None and list(never["test"]) == ["at_0_50"]


def test_gate_section_shows_both_arms_and_the_held_out_threshold():
    text = "\n".join(uco_report.gate_section(summary(), ["full", "yolo26n", "movenet_lightning",
                                                         "movenet_thunder"]))
    assert text.startswith("### The gate and each model's confidence")
    assert "| Model | Elbow score, near / far (median) | AUC, near vs far | Gate pass, near / " \
           "far, at 0.6 | at 0.5 (ArcTrac) | at 0.4 | at 0.3 |" in text
    assert "| movenet_thunder | 0.85 / 0.52 | 0.75 | 3 / 0 | 3 / 0 | 4 / 0 | 4 / 4 |" in text
    assert "yolo26n" not in text  # no gate rows: not shown
    assert "chosen on subjects 0–1 only" in text and "tested on subjects 2–3 (2 videos" in text
    assert "at most 0.5, at which the gate passes at least 95%" in text
    assert ("| movenet_thunder | 0.4 | 2/2 → 2/2 | 0/2 → 0/2 | +5.0 → +7.0 | 2/2 → 2/2 | "
            "1/2 → 2/2 |") in text
    assert "| full | 0.5 | 2/2 | 0/2 | +5.0 | 2/2 | 2/2 |" in text
    assert "| movenet_lightning | none reaches 95% | 2/2 |" in text
    assert "more than 20% of the frames" in text


def test_subject_ranges():
    assert uco_report.subject_ranges(["0", "1", "2", "5", "7", "8"]) == "0–2, 5, 7–8"
    assert uco_report.subject_ranges(["14"]) == "14"
