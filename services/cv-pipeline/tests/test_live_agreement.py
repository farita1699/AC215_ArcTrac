"""eval/live_agreement.py: the comparison of live coaching with this service, on
synthetic people (the replay through the live tracker itself runs in Node and is
tested in frontend/src/live/replay.test.ts)."""

import numpy as np
import pytest

from eval import live_agreement as la
from tests.test_movement import FPS, reps, video


@pytest.fixture(scope="module")
def clean():
    """Two seconds standing, then three clean repetitions facing the camera."""
    return video([5.0] * (2 * FPS) + reps([100, 100, 100]))


TOP = 105.09  # the smoothed top of a repetition of `clean`


def live_set(**over) -> dict:
    """A set as frontend/src/live/replay.ts reports it: here the three repetitions
    of `clean`, each ending two samples after the service's (it looks backward)."""
    return {"start_ms": 1533, "end_ms": 14000, "ended": "manual", "side": "right",
            "view": "front", "peaks_deg": [TOP, TOP, TOP],
            "rep_end_ms": [5133, 8733, 12333], "faults": {}} | over


META = {"video": "PM_000_cam17", "subject": "1", "camera": 17, "dataset_view": "front"}


def test_recording_holds_the_landmarks_the_tracker_reads(clean):
    clean.frames[3].image = None
    rec = la.recording(clean)
    assert (rec["exercise"], rec["width"], rec["height"]) == ("abduction", 640, 480)
    assert rec["joints"] == la.JOINTS and len(rec["frames"]) == len(clean.frames)
    first = rec["frames"][0]
    assert first[0] == 0 and len(first) == 1 + 3 * len(la.JOINTS)
    nose = clean.frames[0].image[0]
    assert first[1:4] == [round(nose[0], 1), round(nose[1], 1), round(nose[2], 3)]
    assert rec["frames"][3] == [clean.frames[3].t_ms]  # nobody found: the time alone
    clean.frames[3].image = clean.frames[2].image


def test_window_keeps_the_frames_of_one_set_rounded_like_the_export(clean):
    part = la.window(clean, 1000, 3000)
    assert [f.t_ms for f in part.frames] == [f.t_ms for f in clean.frames if 1000 <= f.t_ms <= 3000]
    assert (part.fps, part.width, part.height) == (clean.fps, clean.width, clean.height)
    assert np.array_equal(part.frames[0].image[:, :2], np.round(part.frames[0].image[:, :2], 1))
    assert clean.frames[20].image is not part.frames[0].image  # the video itself is untouched


def test_server_result_gives_each_repetition_its_top_and_its_end(clean):
    r = la.server_result(clean)
    assert (r["side"], r["view"], r["reps"], r["gate_pass"]) == ("right", "front", 3, True)
    assert r["peak"] == pytest.approx(max(r["rep_peaks"]), abs=0.05)
    assert len(r["rep_peaks"]) == len(r["rep_end_ms"]) == 3
    assert r["rep_end_ms"] == sorted(r["rep_end_ms"]) and r["rep_end_ms"][-1] <= clean.frames[-1].t_ms
    assert set(r["checks"]) == set(la.CHECKS) and r["flagged"] == {}


def test_server_result_names_what_was_flagged():
    r = la.server_result(video([5.0] * (2 * FPS) + reps([100] * 3), lean=20))
    assert r["flagged"] == {"trunk_lean": [1, 2, 3]} and r["checks"]["trunk_lean"] == "flagged"


def test_server_result_of_frames_without_a_person():
    empty = la.window(video([5.0] * 10), 10_000, 20_000)
    assert la.server_result(empty) | {"quality_score": 0} == {
        "side": None, "view": None, "reps": 0, "peak": 0.0, "quality_score": 0,
        "gate_pass": False, "rep_peaks": [], "rep_end_ms": [], "checks": {}, "flagged": {}}


def test_server_result_counts_with_the_plans_target():
    low = video([5.0] * FPS + reps([40] * 3))  # 35 degrees up and down
    assert la.server_result(low, target_deg=90)["reps"] == 3  # a swing of 27 degrees
    assert la.server_result(low, target_deg=150)["rep_peaks"] == []  # 40 degrees
    assert la.server_result(low, target_deg=150)["reps"] == 0


def test_a_video_that_ends_mid_repetition_ends_the_repetition_at_its_last_frame():
    angles = [5.0] * FPS + reps([100])
    cut = video(angles[: len(angles) - int(1.5 * FPS)])  # stops while the arm is still up
    r = la.server_result(cut)
    assert r["reps"] == 1 and r["rep_end_ms"] == [cut.frames[-1].t_ms]


def test_match_reps_pairs_the_nearest_ends_once_each():
    assert la.match_reps([1000, 5000, 9000], [1100, 5200, 9050]) == [(0, 0), (1, 1), (2, 2)]
    # An extra repetition on the live side stays unmatched, and so does one too far away.
    assert la.match_reps([1000, 9000], [1100, 5000, 9050]) == [(0, 0), (1, 2)]
    assert la.match_reps([1000], [4000]) == []
    # Two live ends near one service end: the nearer one is the pair.
    assert la.match_reps([5000], [4200, 5100]) == [(0, 1)]
    assert la.match_reps([], [100]) == []


def test_labelled_in_counts_the_repetitions_that_begin_inside_the_set():
    assert la.labelled_in([500, 2000, 4000, 9000], 1500, 8000) == 2
    assert la.labelled_in([], 0, 1000) == 0


def test_compare_of_a_set_both_sides_agree_on(clean):
    live = live_set()
    server = la.server_result(la.window(clean, live["start_ms"], live["end_ms"]))
    row = la.compare(META | {"set": 1}, live, server, labelled=3)
    assert row["video"] == "PM_000_cam17" and row["set"] == 1
    assert (row["start_s"], row["end_s"], row["ended"]) == (1.5, 14.0, "manual")
    assert (row["live_reps"], row["server_reps"], row["labelled_reps"]) == (3, 3, 3)
    assert row["side_agrees"] and row["view_agrees"] and row["server_gate_pass"]
    assert (row["rep_diff"], row["live_rep_error"], row["server_rep_error"]) == (0, 0, 0)
    assert row["matched_reps"] == 3 and row["peak_diff"] == pytest.approx(0, abs=0.01)
    assert row["rep_peak_diffs"] == pytest.approx([0, 0, 0], abs=0.01)
    assert row["live_flagged"] == [] and row["server_flagged"] == []


def test_compare_of_a_set_the_sides_differ_on(clean):
    live = live_set(side="left", view="oblique", peaks_deg=[TOP, 60.0, TOP, 80.0],
                    rep_end_ms=[5133, 7000, 8733, 12333],
                    faults={"uneven_reps": [2], "trunk_lean": [1]})
    server = la.server_result(la.window(clean, live["start_ms"], live["end_ms"]))
    row = la.compare(META | {"set": 2}, live, server, labelled=3)
    assert not row["side_agrees"] and not row["view_agrees"]
    assert (row["rep_diff"], row["live_rep_error"], row["server_rep_error"]) == (1, 1, 0)
    assert row["matched_reps"] == 3 and row["live_flagged"] == ["trunk_lean", "uneven_reps"]
    assert row["rep_peak_diffs"] == pytest.approx([0, 0, 80 - TOP], abs=0.01)


def test_compare_when_the_service_finds_no_repetition():
    still = la.server_result(video([5.0] * (4 * FPS)))
    row = la.compare(META | {"set": 1}, live_set(peaks_deg=[40.0], rep_end_ms=[2000]), still, 0)
    assert row["server_reps"] == 0 and row["peak_diff"] is None and row["matched_reps"] == 0


def test_blocked_by_names_the_instruction_that_held_a_video_up():
    assert la.blocked_by({"hold_still": 400, "face_camera": 90, "no_person": 5}) == "face_camera"
    assert la.blocked_by({"hold_still": 23}) is None and la.blocked_by({}) is None


def rows(clean) -> tuple[list[dict], list[dict]]:
    """Two videos: one with a set both sides agree on and one they do not; one that
    never started."""
    agree = live_set()
    differ = live_set(peaks_deg=[TOP, 80.0], rep_end_ms=[5133, 30_000],
                      faults={"shoulder_hiking": [1]})
    live = {"target_deg": 150, "started_ms": 1533, "sets": [agree, differ],
            "setup_frames": {"hold_still": 23}}
    first, sets = la.rows_of(META, clean, live, [2000, 6500, 10200])
    never = {"target_deg": 150, "started_ms": None, "sets": [],
             "setup_frames": {"face_camera": 300, "hold_still": 2}}
    second, none = la.rows_of(META | {"video": "PM_000_cam18", "camera": 18,
                                      "dataset_view": "side"}, clean, never, [2000, 6500])
    assert none == []
    return [first, second], sets


def test_rows_of_gives_the_video_and_each_set(clean):
    videos, sets = rows(clean)
    assert videos[0] | {"blocked_by": None} == META | {
        "started": True, "started_s": 1.5, "blocked_by": None, "sets": 2, "labelled_reps": 3}
    assert videos[1]["started"] is False and videos[1]["started_s"] is None
    assert videos[1]["blocked_by"] == "face_camera" and videos[1]["sets"] == 0
    assert [s["set"] for s in sets] == [1, 2] and all(s["labelled_reps"] == 3 for s in sets)


def test_summarize_counts_agreement_over_sets(clean):
    videos, sets = rows(clean)
    s = la.summarize(videos, sets)
    assert (s["videos"], s["videos_started"], s["sets"]) == (2, 1, 2)
    assert (s["side_agrees"], s["reps_exact"], s["reps_within_1"]) == (2, 1, 2)
    assert (s["live_reps_as_labelled"], s["server_reps_as_labelled"]) == (1, 2)
    assert (s["live_reps"], s["server_reps"], s["labelled_reps"], s["matched_reps"]) == (5, 6, 6, 4)
    assert s["median_abs_peak_diff"] == pytest.approx(0, abs=0.01) and s["max_abs_peak_diff"] < 0.01
    assert s["rep_peaks_within_1"] == 4 and s["gate_pass"] == 2
    empty = la.summarize(videos[1:], [])
    assert empty["sets"] == 0 and empty["median_abs_peak_diff"] is None
    assert empty["max_abs_peak_diff"] is None and empty["mean_abs_rep_peak_diff"] is None


def test_check_table_splits_each_check_four_ways(clean):
    _, sets = rows(clean)
    sets[0]["server_flagged"] = ["shoulder_hiking", "trunk_lean"]
    sets[0]["live_flagged"] = ["trunk_lean"]
    sets[1]["server_checks"] = sets[1]["server_checks"] | {"fast_lowering": "not_assessed"}
    by = {c["check"]: c for c in la.check_table(sets)}
    assert list(by) == list(la.CHECKS)
    assert by["trunk_lean"] | {"check": 0} == {
        "check": 0, "sets": 2, "both": 1, "server_only": 0, "live_only": 0, "neither": 1,
        "not_assessed_by_server": 0}
    hiking = by["shoulder_hiking"]
    assert (hiking["both"], hiking["server_only"], hiking["live_only"], hiking["neither"]) == (0, 1, 1, 0)
    assert by["fast_lowering"]["not_assessed_by_server"] == 1


PROV = {"videos": 2, "subjects": 1, "cameras": "17, 18", "model": "full",
        "model_sha256": "5134a3aad27a58b9" * 4, "mediapipe": "1.1.0", "target_fps": "15.0",
        "live_version": "live-3", "reps_version": "reps-0.2", "checks_version": "checks-0.2",
        "target_deg": 150, "swing_deg": 40.0, "git": "abc1234"}


def test_report_has_the_headline_the_checks_and_every_set(clean):
    videos, sets = rows(clean)
    text = la.report(videos, sets, PROV)
    assert text.startswith("# Live coaching against the CV service")
    assert "model `full` (sha256 `5134a3aad27a…`" in text and "`live-3`" in text
    assert "repetition rule `reps-0.2`" in text
    assert "plan target of 150°: a repetition is a swing of at least 40°" in text
    lines = text.splitlines()
    head = next(i for i, line in enumerate(lines) if line.startswith("| View | Videos"))
    assert [line.split(" | ")[0] for line in lines[head + 2: head + 5]] == ["| all", "| front", "| side"]
    assert lines[head + 2].startswith("| all | 2 | 1/2 | 2 | 2/2 | 1/2 | 2/2 | 1/2 | 2/2 |")
    assert lines[head + 4].startswith("| side | 1 | 0/1 | 0 | – | – |")
    assert "Not started: 1 of 2 videos (1 not facing the camera)." in text
    assert "| shoulder hiking | 2 | 0 | 0 | 1 | 1 | 1/2 | 0 |" in text
    assert "| PM_000_cam17 | 1 | front | 1 | 1.5 | 14.0 | end of video | right / right | 3 / 3 / 3 |" in text
    assert "Videos with no set: PM_000_cam18 (side: not facing the camera)." in text
    assert text.endswith("\n")


def test_report_without_a_video_that_never_started(clean):
    videos, sets = rows(clean)
    text = la.report(videos[:1], sets, PROV)
    assert "Not started" not in text and "Videos with no set" not in text


def test_small_helpers():
    assert la.table(["a", "b"], [[1, None]]) == "| a | b |\n|---|---|\n| 1 | – |"
    assert la.frac(3, 4) == "3/4" and la.frac(0, 0) == "–"
    assert la.signed(1.26) == "+1.3" and la.signed(-0.04) == "-0.0" and la.signed(None) is None
    assert la._names(["trunk_lean", "uneven_reps"]) == "trunk lean, uneven reps"
    assert la._names([]) == "none"
    assert la.git_rev()


def test_run_replay_needs_the_frontends_packages(tmp_path):
    with pytest.raises(SystemExit, match="node_modules is missing"):
        la.run_replay(tmp_path, frontend=tmp_path)
