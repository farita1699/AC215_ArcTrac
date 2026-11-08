"""UCO evaluation helpers on synthetic data (no video, no model, no dataset)."""

import math
import sys
import types

import numpy as np
import pytest

from app.angles import LANDMARKS, angle_between
from app.pose import Frame, VideoPose
from eval import metrics, uco, uco_eval

# ---- parsers ---------------------------------------------------------------------


def test_read_p2d_crlf_trailing_space_and_hand_rows(tmp_path):
    p = tmp_path / "cam0_p2d.txt"
    p.write_bytes(b"720.938 276.095 720.897 369.899 687.837 469.391 \r\n"
                  b"723 278 719 367 693 468 \r\n"
                  b"1.5 2 3 4 5 6\r\n")
    xy, hand = uco.read_p2d(p)
    assert xy.shape == (3, 3, 2)
    assert xy[0, 1].tolist() == [720.897, 369.899]  # elbow of row 0
    assert hand.tolist() == [False, True, False]  # one decimal point makes a row projected


def test_read_p2d_lf_and_malformed_rows_keep_alignment(tmp_path):
    p = tmp_path / "cam1_p2d.txt"
    p.write_text("1.5 2 3 4 5 6\n\n7.5 8 9 10 11 12")  # LF, blank line, no final newline
    xy, hand = uco.read_p2d(p)
    assert len(xy) == 3
    assert np.isnan(xy[1]).all() and not hand[1]
    assert xy[2, 2].tolist() == [11, 12]


def test_read_p3d_zero_rows_are_nan(tmp_path):
    p = tmp_path / "p3d.txt"
    p.write_bytes(b"0.88 -0.92 -0.28 0.85 -0.65 -0.26 0.79 -0.40 -0.32 \r\n0\r\n"
                  b"0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 0.9 \r\n")
    xyz = uco.read_p3d(p)
    assert xyz.shape == (3, 3, 3)
    assert np.isnan(xyz[1]).all()
    assert xyz[2, 2].tolist() == [0.7, 0.8, 0.9]  # wrist of row 2


def test_read_reps_sorted_and_keyed(tmp_path):
    p = tmp_path / "pp.jsonl"
    p.write_text(
        '{"subject_id": "3", "exercise_id": "13", "scores": ['
        '{"init_frame": 116, "final_frame": 242, "score": 4.0},'
        ' {"init_frame": 5, "final_frame": 116, "score": 5.0}]}\n'
        '{"subject_id": "3", "exercise_id": "9", "scores": []}\n')
    reps = uco.read_reps(p)
    assert reps[("3", "13")] == [uco.Rep(5, 116, 5.0), uco.Rep(116, 242, 4.0)]
    assert reps[("3", "09")] == []


# ---- alignment, sampling, landmarks ---------------------------------------------------


def test_annotation_row_is_frame_minus_lag():
    rows = uco.annotation_rows(np.array([0, 4, 5, 6, 104, 105]), n_rows=100, lag=5)
    assert rows.tolist() == [-1, -1, 0, 1, 99, -1]  # first 5 frames and past the end: none


def test_at_frames_fills_nan_where_no_row():
    values = np.arange(10.0).reshape(5, 2)
    out = uco.at_frames(values, np.array([4, 5, 9, 10]), lag=5)
    assert np.isnan(out[0]).all() and np.isnan(out[3]).all()
    assert out[1].tolist() == [0, 1] and out[2].tolist() == [8, 9]


@pytest.mark.parametrize("fps", [25.0, 29.97, 30.0])
def test_frame_index_inverts_pose_extract_timestamps(fps):
    index = np.arange(0, 2000, uco.sample_step(fps, 15.0))
    t_ms = [int(i * 1000 / fps) for i in index]  # how app/pose.py stamps frames
    assert uco.frame_index(t_ms, fps).tolist() == index.tolist()


def test_sample_step_matches_production():
    assert uco.sample_step(25.0, 15.0) == 2  # every 2nd UCO frame
    assert uco.sample_step(30.0, 15.0) == 2
    assert uco.sample_step(10.0, 15.0) == 1


def test_side_maps_to_mediapipe_landmarks():
    assert uco.arm_landmarks("left") == [11, 13, 15]
    assert uco.arm_landmarks("right") == [12, 14, 16]
    assert (LANDMARKS["left"]["hip"], LANDMARKS["right"]["hip"]) == (23, 24)
    assert uco.EXERCISES["09"] == ("flexion", "left")
    assert uco.EXERCISES["13"] == ("flexion", "right")


def test_views():
    # Cams 0-2: near-profile for both arms; cam3/cam4 swap front/rear with the arm.
    assert {uco.view(e, c) for e in ("09", "13") for c in (0, 1, 2)} == {"profile"}
    assert uco.view("09", 3) == uco.view("13", 4) == "front-oblique"
    assert uco.view("09", 4) == uco.view("13", 3) == "rear-oblique"
    assert uco.view("11", 4) == ""
    assert set(uco.VIEWS) == {"profile", "front-oblique", "rear-oblique"}


def test_missing_subjects_checks_the_whole_release_for_all(tmp_path):
    for s in ("0", "1", "2"):
        (tmp_path / s).mkdir()
    assert uco.missing_subjects(tmp_path, [0, "2"]) == []
    assert uco.missing_subjects(tmp_path, ["1", "5"]) == ["5"]
    assert uco.missing_subjects(tmp_path, "all") == [str(s) for s in range(3, 27)]


def test_clip_paths_and_selection(tmp_path):
    for s, e, cams in (("0", "09", (0, 3)), ("10", "13", (3,)), ("2", "13", ())):
        d = tmp_path / s / e
        d.mkdir(parents=True)
        for c in cams:
            (d / f"cam{c}.mp4").touch()
    got = uco.clips(tmp_path, [9, "13"], "all", [0, 3])
    assert [c.name for c in got] == ["09_0_cam0", "09_0_cam3", "13_10_cam3"]
    assert got[0].p2d == tmp_path / "0" / "09" / "cam0_p2d.txt"
    assert got[2].side == "right" and got[2].view == "rear-oblique"
    with pytest.raises(ValueError):
        uco.clips(tmp_path, ["01"])


# ---- angles and peaks ---------------------------------------------------------------


@pytest.mark.parametrize(("vec", "expected"), [
    ((0, 50), 0),  # image y down: arm hanging
    ((50, 0), 90),  # horizontal
    ((0, -50), 180),  # straight up
    ((-50, -50), 135),
    ((0, 0.3, 0), 0),  # 3-D, +y down (UCO p3d, MediaPipe world)
    ((0, 0, 0.3), 90),
    ((0, -0.3, 0), 180),
])
def test_vertical_angle(vec, expected):
    v = np.array(vec, dtype=float)
    assert metrics.vertical_angle(np.zeros_like(v), v) == pytest.approx(expected)


def test_vertical_angle_matches_production_angle_and_handles_gaps():
    rng = np.random.default_rng(1)
    d = rng.normal(size=(50, 3))
    want = [angle_between(v, (0, 1, 0)) for v in d]
    assert metrics.vertical_angle(np.zeros_like(d), d) == pytest.approx(want)
    out = metrics.vertical_angle(np.zeros((2, 2)), np.array([[np.nan, 1.0], [0.0, 0.0]]))
    assert np.isnan(out).all()


def test_peak_uses_production_smoothing():
    s = np.array([0, 0, 100, 0, 0, np.nan, 50, 50, 50, 50, 50], dtype=float)
    assert metrics.peak(s) == pytest.approx(50)  # a 1-frame spike averages away
    assert math.isnan(metrics.peak(np.full(4, np.nan)))


def test_rep_tops():
    frames = np.arange(0, 20, 2)
    series = np.array([1, 5, 2, 1, 9, 3, np.nan, 1, 1, 1], dtype=float)
    reps = [uco.Rep(0, 6, 4.0), uco.Rep(6, 11, 4.0), uco.Rep(12, 13, 4.0)]
    tops = metrics.rep_tops(series, frames, reps)
    assert tops[:2] == [5, 9] and math.isnan(tops[2])


def straight_arm_raise(n_reps=3, peak=160.0, offset=(0.0, -0.04, -0.05), bend=0.0):
    """p3d rows (+y down) of an arm raised forward n times to a humeral `peak`, with the
    shoulder marker displaced from the joint centre the way UCO's sits (up and back),
    and the elbow bending by up to `bend` degrees towards the top."""
    t = np.linspace(0, n_reps * 2 * np.pi, n_reps * 100)
    frac = 0.5 - 0.5 * np.cos(t)
    theta = np.radians(10 + (peak - 10) * frac)
    phi = theta + np.radians(bend * frac)  # elbow flexion turns the forearm further up
    u = np.stack([np.zeros_like(theta), np.cos(theta), np.sin(theta)], axis=1)
    w = np.stack([np.zeros_like(phi), np.cos(phi), np.sin(phi)], axis=1)
    joint = np.array([0.0, -0.5, 0.0])
    elbow = joint + 0.30 * u
    wrist = elbow + 0.27 * w
    marker = np.broadcast_to(joint + np.array(offset), elbow.shape)
    reps = [uco.Rep(5 + 100 * k, 5 + 100 * (k + 1), 5.0) for k in range(n_reps)]  # video frames
    return np.stack([marker, elbow, wrist], axis=1), reps


def test_gt_peaks_forearm_and_marker_definitions():
    p3d, reps = straight_arm_raise(peak=160.0)
    gt = uco_eval.gt_peaks(p3d, reps, step=2, lag=5)
    assert gt["gt_reps"] == 3 and gt["gt_count_reps"] == 3 and gt["gt_censored_reps"] == 0
    assert gt["gt_forearm_peak"] == pytest.approx(160.0, abs=1.5)  # smoothing trims the tip
    assert gt["gt_marker_peak"] < gt["gt_forearm_peak"] - 5  # the offset marker under-reads


def test_gt_peaks_bracket_the_humeral_peak_when_the_elbow_bends():
    # Humerus to 150°, elbow bending 20° at the top, shoulder marker off the joint: the
    # marker reads low and the forearm high, so neither is the truth; both bound it.
    p3d, reps = straight_arm_raise(peak=150.0, bend=20.0)
    gt = uco_eval.gt_peaks(p3d, reps, step=2, lag=5)
    assert gt["gt_marker_peak"] < 150.0 - 3 and gt["gt_forearm_peak"] > 150.0 + 15
    assert gt["gt_bend_top"] > gt["gt_bend_rest"] + 10  # the bend shows in the markers
    straight = uco_eval.gt_peaks(*straight_arm_raise(peak=150.0), step=2, lag=5)
    assert straight["gt_bend_top"] < gt["gt_bend_top"] - 15


def test_gt_peaks_leave_out_reps_whose_top_is_in_a_motion_capture_gap():
    p3d, reps = straight_arm_raise(n_reps=3, peak=160.0)
    full = uco_eval.gt_peaks(p3d, reps, 2, 5)
    peaks = ("gt_forearm_peak", "gt_marker_peak", "gt_censored_reps")
    top = np.arange(len(p3d))[np.abs(np.arange(len(p3d)) % 100 - 50) < 15]  # rows near each top
    hidden = p3d.copy()
    hidden[top[top < 100]] = np.nan  # rep 1: top hidden, reps 2 and 3 complete
    gt = uco_eval.gt_peaks(hidden, reps, 2, 5)
    assert gt["gt_censored_reps"] == 1
    assert gt["gt_forearm_peak"] == pytest.approx(full["gt_forearm_peak"], abs=0.5)
    hidden[top] = np.nan  # every top hidden: no peak rather than a gap edge
    gt = uco_eval.gt_peaks(hidden, reps, 2, 5)
    assert gt["gt_censored_reps"] == 3
    assert gt["gt_forearm_peak"] is None and gt["gt_marker_peak"] is None
    trough = p3d.copy()
    trough[95:105] = np.nan  # a gap at the bottom between reps changes no peak
    got = uco_eval.gt_peaks(trough, reps, 2, 5)
    assert {k: got[k] for k in peaks} == pytest.approx({k: full[k] for k in peaks})
    short = p3d.copy()
    short[48:52] = np.nan  # a 4-row dropout at a top is bridged by the smoothing
    assert uco_eval.gt_peaks(short, reps, 2, 5)["gt_censored_reps"] == 0


def test_rep_tops_censors_a_top_next_to_a_hole():
    frames = np.arange(0, 20, 2)
    series = np.array([1, 5, 2, 1, 9, np.nan, np.nan, 1, 1, 1], dtype=float)
    hole = np.isnan(series)
    reps = [uco.Rep(0, 6, 4.0), uco.Rep(6, 19, 4.0)]
    tops = metrics.rep_tops(series, frames, reps, hole)
    assert math.isnan(tops[1])  # 9 sits next to the hole
    assert tops[0] == 5  # 5 is 4 samples from the hole: kept
    assert metrics.rep_top_indices(series, frames, reps) == [1, 4]  # no hole: no censoring
    assert metrics.long_runs(np.array([1, 1, 0, 1, 1, 1, 0], bool), 3).tolist() == \
        [False, False, False, True, True, True, False]


def test_peak_errors_against_both_bounds_and_the_bracket():
    row = {"peak_deg": 150.0, "vertical_peak_deg": 170.0,
           "gt_marker_peak": 140.0, "gt_forearm_peak": 165.0}
    e = uco_eval.peak_errors(row)
    assert e["peak_err_marker"] == 10 and e["peak_err_forearm"] == -15
    assert e["peak_in_bracket"] and e["peak_err_bracket"] == 0
    assert not e["vertical_in_bracket"] and e["vertical_err_bracket"] == 5  # above the forearm
    below = uco_eval.peak_errors(row | {"peak_deg": 131.0})
    assert below["peak_err_bracket"] == -9 and not below["peak_in_bracket"]
    for gap in ({"gt_marker_peak": math.nan}, {"gt_forearm_peak": None}):
        e = uco_eval.peak_errors(row | gap)
        assert "peak_in_bracket" not in e and "peak_err_bracket" not in e


def test_elbow_bend():
    s, e = np.zeros((3, 2)), np.array([[0, 1.0]] * 3)
    w = np.array([[0, 2.0], [1, 1.0], [np.nan, 0]])
    assert metrics.elbow_bend(s, e, w)[:2].tolist() == pytest.approx([0, 90])
    assert np.isnan(metrics.elbow_bend(s, e, w)[2])


def test_gt_peaks_without_motion_capture_or_labels():
    assert uco_eval.gt_peaks(None, None, 2, 5) == {"gt_reps": None}
    p3d, _ = straight_arm_raise()
    assert "gt_forearm_peak" not in uco_eval.gt_peaks(p3d, None, 2, 5)


# ---- keypoints and statistics -------------------------------------------------------


def test_pck_counts_joints_within_fraction_of_length():
    err = np.array([[1.0, 5.0], [10.0, 20.0]])
    assert metrics.pck(err, length=50, fraction=0.2) == 0.5  # threshold 10 px, strict
    assert metrics.pck(err, length=50, fraction=0.5) == 1.0


def test_keypoint_offset_and_residual():
    rng = np.random.default_rng(0)
    truth = rng.uniform(0, 500, size=(40, 3, 2))
    pred = truth + np.array([[3.0, 4.0], [0, 0], [0, 0]])  # shoulder 5 px off, constant
    m = metrics.keypoint_errors(pred, truth)
    assert m["median"].tolist() == pytest.approx([5, 0, 0])
    assert m["offset"].tolist() == pytest.approx([5, 0, 0])
    assert m["residual"].tolist() == pytest.approx([0, 0, 0])


def test_rest_length_is_the_hanging_upper_arm():
    shoulder = np.zeros((40, 2))
    elbow = np.tile([0.0, 80.0], (40, 1))  # hanging straight down: 80 px
    elbow[:25] = [70.0, 0.0]  # raised horizontally (and the marker arm shrinks): not rest
    elbow[25:28] = [0.0, 60.0]  # a few shorter rest rows do not move the median
    assert metrics.rest_length(shoulder, elbow) == pytest.approx(80)
    assert math.isnan(metrics.rest_length(shoulder[:29], elbow[:29]))  # 4 rest rows: too few
    assert math.isnan(metrics.pck(np.ones(4), math.nan, 0.2))


def test_agreement_limits():
    a = metrics.agreement(np.array([-2.0, 0.0, 2.0, 12.0]))
    assert a["bias"] == pytest.approx(3.0)
    assert a["loa_low"] < a["bias"] < a["loa_high"]
    assert a["within_10"] == 0.75


def test_bootstrap_is_deterministic_and_resamples_subjects():
    values = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
    subjects = ["0", "0", "1", "1", "2", "2"]
    a = metrics.bootstrap_ci(values, subjects, "median", n_boot=500, seed=0)
    assert a == metrics.bootstrap_ci(values, subjects, "median", n_boot=500, seed=0)
    assert a[0] == 3.5 and a[1] <= 3.5 <= a[2]
    assert metrics.bootstrap_ci(values, subjects, "median", n_boot=500, seed=1) != a
    # One person: no interval. Many frames of one person do not narrow it either.
    assert math.isnan(metrics.bootstrap_ci([1.0, 2.0], ["5", "5"], "mean", 100, 0)[1])
    lo, hi = metrics.bootstrap_ci([0.0] * 50 + [10.0], ["0"] * 50 + ["1"], "mean", 2000, 0)[1:]
    assert lo == 0.0 and hi == 10.0


def test_bootstrap_gives_no_interval_below_min_subjects():
    v, lo, hi = metrics.bootstrap_ci([1.0, 2.0, 3.0], ["0", "1", "2"], "mean", 200, 0,
                                     min_subjects=metrics.MIN_CI_SUBJECTS)
    assert v == 2.0 and math.isnan(lo) and math.isnan(hi)
    subjects = [str(i) for i in range(metrics.MIN_CI_SUBJECTS)]
    v, lo, hi = metrics.bootstrap_ci([float(i) for i in range(len(subjects))], subjects, "mean",
                                     200, 0, min_subjects=metrics.MIN_CI_SUBJECTS)
    assert lo < v < hi


def test_bootstrap_ignores_missing_values():
    v, lo, hi = metrics.bootstrap_ci([1.0, np.nan, 3.0], ["0", "1", "2"], "mean", 200, 0)
    assert v == 2.0 and 1.0 <= lo <= hi <= 3.0


# ---- landmark cache and scoring -----------------------------------------------------


def test_pose_cache_round_trip(tmp_path):
    frames = [Frame(t_ms=0, image=np.full((33, 3), 1.0), world=np.full((33, 3), 0.1)),
              Frame(t_ms=80), Frame(t_ms=160, image=np.full((33, 3), 2.0), world=np.zeros((33, 3)))]
    path = tmp_path / "13_0_cam3.npz"
    uco.save_pose(path, VideoPose(fps=25.0, width=1280, height=720, frames=frames), 1.5,
                  {"model": "full", "mediapipe": "1.1.0"})
    cache = uco.load_pose(path)
    assert cache["frame"].tolist() == [0, 2, 4] and cache["model"] == "full"
    video = uco.video_pose(cache)
    assert (video.fps, video.width, video.height) == (25.0, 1280, 720)
    assert video.frames[1].image is None and video.frames[1].world is None
    assert video.frames[2].image[0, 0] == 2.0 and video.frames[2].t_ms == 160
    assert not list(tmp_path.glob("*.partial.npz"))


def synthetic_clip(side="right", n_reps=3, peak=150.0, vis=0.99, other_peak=None):
    """A seated person facing the camera, raising one arm in the image plane, and
    ground truth that agrees exactly: projected 2-D points and +y-down 3-D points.
    With `other_peak` the unmarked arm rises too (UCO volunteers raise both), further,
    with its elbow hidden on 40% of frames."""
    fps, step, lag = 25.0, 2, 5
    n_frames = n_reps * 100 + 40
    t = np.clip((np.arange(n_frames) - 20) / 100, 0, n_reps) * 2 * np.pi
    theta = np.radians(10 + (peak - 10) * (0.5 - 0.5 * np.cos(t)))  # per video frame
    sign = -1 if side == "right" else 1  # facing the camera, the right arm is on image left
    i, o = LANDMARKS[side], LANDMARKS[uco.other_side(side)]
    image, world, sampled = [], [], np.arange(0, n_frames, step)
    for k, f in enumerate(sampled):
        pts = np.zeros((33, 3))
        pts[:, 2] = vis
        for s, x in (("right", 560.0), ("left", 720.0)):
            j = LANDMARKS[s]
            pts[j["shoulder"], :2] = (x, 300)
            pts[j["hip"], :2] = (x, 560)
            pts[j["elbow"], :2] = (x, 400)
            pts[j["wrist"], :2] = (x, 490)
        u = np.array([sign * np.sin(theta[f]), np.cos(theta[f])])
        pts[i["elbow"], :2] = pts[i["shoulder"], :2] + 100 * u
        pts[i["wrist"], :2] = pts[i["elbow"], :2] + 90 * u
        if other_peak is not None:
            a = np.radians(10 + (other_peak - 10) * (0.5 - 0.5 * np.cos(t[f])))
            v = np.array([-sign * np.sin(a), np.cos(a)])
            pts[o["elbow"], :2] = pts[o["shoulder"], :2] + 100 * v
            pts[o["wrist"], :2] = pts[o["elbow"], :2] + 90 * v
            if k % 5 < 2:
                pts[o["elbow"], 2] = 0.1
        image.append(pts)
        world.append(np.c_[(pts[:, :2] - [640, 560]) / 400, np.zeros(33)])
    rows = np.arange(n_frames - lag) + lag  # annotation row r = video frame r + lag
    u2 = np.stack([sign * np.sin(theta[rows]), np.cos(theta[rows])], axis=1)
    sh = np.array([560.0 if side == "right" else 720.0, 300.0])
    p2d = np.stack([np.broadcast_to(sh, u2.shape), sh + 100 * u2, sh + 190 * u2], axis=1)
    p3d = np.concatenate([p2d / 400, np.zeros((len(rows), 3, 1))], axis=2)
    t_ms = np.array([int(f * 1000 / fps) for f in sampled])
    cache = {"t_ms": t_ms, "frame": sampled, "image": np.array(image), "world": np.array(world),
             "fps": fps, "width": 1280, "height": 720, "seconds": 2.0}
    reps = [uco.Rep(20 + 100 * k, 20 + 100 * (k + 1), 5.0) for k in range(n_reps)]
    return cache, uco_eval.Truth(p2d, np.zeros(len(p2d), bool), p3d, reps), step, lag


PRM = {"lag": 5, "lag_scan": [2, 8], "min_keypoint_frames": 30}


def test_score_video_on_perfect_synthetic_clip(tmp_path):
    cache, truth, step, lag = synthetic_clip("right", n_reps=3, peak=150.0)
    clip = uco.Clip(tmp_path, "7", "13", 3)
    gt = uco_eval.gt_peaks(truth.p3d, truth.reps, step, lag)
    rows = uco_eval.score_video(clip, "full", cache, truth, gt, PRM)
    assert [(r["source"], r["side_mode"]) for r in rows] == [
        ("image", "as_is"), ("image", "forced"), ("world", "as_is"), ("world", "forced")]
    img = rows[0]
    assert img["side_correct"] and img["rep_exact"] and img["gate_pass"]
    assert img["gt_forearm_peak"] == pytest.approx(150, abs=1.5)
    assert img["peak_err_forearm"] == pytest.approx(0, abs=1)  # hip straight below the shoulder
    assert img["vertical_err_marker"] == pytest.approx(0, abs=0.5)
    assert img["frame_mae"] == pytest.approx(0, abs=1e-6)
    assert img["kp_median_px_wrist"] == pytest.approx(0, abs=1e-6) and img["pck_0_2"] == 1.0
    assert img["pck_scale_px"] == pytest.approx(100) and img["pck_0_2_shoulder"] == 1.0
    assert img["lag_best"] == 5 and img["swap_share"] == 0.0
    assert rows[2]["frame_mae"] == pytest.approx(0, abs=1e-6)  # world: same plane, +y down
    forced = rows[1]
    assert forced["side_correct"] is None and forced["arctrac_side"] == "right"
    assert forced["peak_deg"] == img["peak_deg"] and forced["gate_pass"]
    # The marked-arm metrics that do not depend on the arm picked sit on as_is rows only.
    assert "pck_0_2" not in forced and "frame_mae" not in forced and "person_share" not in forced


def test_forcing_the_marked_arm_when_both_arms_rise(tmp_path):
    # The unmarked arm sweeps further but is half hidden: as deployed, ArcTrac picks it
    # and the gate fails; with the marked arm forced it measures the right arm and passes.
    cache, truth, step, lag = synthetic_clip("right", n_reps=3, peak=150.0, other_peak=170.0)
    clip = uco.Clip(tmp_path, "7", "13", 0)
    gt = uco_eval.gt_peaks(truth.p3d, truth.reps, step, lag)
    rows = {(r["source"], r["side_mode"]): r
            for r in uco_eval.score_video(clip, "lite", cache, truth, gt, PRM)}
    as_is, forced = rows[("image", "as_is")], rows[("image", "forced")]
    assert as_is["arctrac_side"] == "left" and not as_is["side_correct"]
    assert not as_is["gate_pass"]
    assert forced["arctrac_side"] == "right" and forced["gate_pass"] and forced["rep_exact"]
    assert forced["peak_err_forearm"] == pytest.approx(0, abs=1)
    # Frames with no person stay that way, so person share and the gate are unchanged.
    cache["image"][[3, 4]] = np.nan
    masked = uco_eval.marked_arm_only(cache, "right")
    assert np.isnan(masked["image"][[3, 4]]).all()
    assert masked["image"][0, LANDMARKS["left"]["elbow"], 2] == 0.0
    assert np.array_equal(masked["image"][:, LANDMARKS["right"]["elbow"]],
                          cache["image"][:, LANDMARKS["right"]["elbow"]], equal_nan=True)
    count = [sum(f.image is not None for f in uco.video_pose(c).frames) for c in (cache, masked)]
    assert count[0] == count[1] == len(cache["frame"]) - 2


def test_aggregate_and_headline_cover_both_bounds_and_arm_selections(tmp_path):
    rows = []
    for subject in ("1", "2"):
        cache, truth, step, lag = synthetic_clip("right", n_reps=3, peak=150.0)
        gt = uco_eval.gt_peaks(truth.p3d, truth.reps, step, lag)
        for cam in (0, 3):
            clip = uco.Clip(tmp_path, subject, "13", cam)
            rows += uco_eval.score_video(clip, "full", cache, truth, gt, PRM)
            rows.append(uco_eval.score_perfect(clip, truth, gt, PRM, step))
    agg_rows = uco_eval.aggregate(rows, n_boot=50, seed=0)
    agg = {(r["model"], r["source"], r["side_mode"], r["exercise"], r["view"], r["metric"]): r
           for r in agg_rows}
    assert ("full", "image", "forced", "13", "profile", "peak_in_bracket") in agg
    assert ("full", "image", "as_is", "13", "rear-oblique", "peak_loa_low_marker") in agg
    assert agg[("full", "image", "as_is", "13", "all", "gate_pass")]["ci_low"] is None or \
        math.isnan(agg[("full", "image", "as_is", "13", "all", "gate_pass")]["ci_low"])
    head = uco_eval.headline(agg, ["full"])
    full = head["full"]
    assert full["videos"] == 4  # one flexion exercise: no "flexion" group to look up
    assert set(full) == {"videos", "pck_0_2", "ms_per_frame", "as_is", "forced"}
    assert "side_correct_rate" in full["as_is"] and "side_correct_rate" not in full["forced"]
    for mode in ("as_is", "forced"):
        for key in ("peak_error_vs_marker_median_deg", "peak_error_vs_forearm_median_deg",
                    "peak_in_bracket_rate", "profile_peak_error_vs_forearm_median_deg"):
            assert full[mode][key] is not None, (mode, key)
    assert set(head["perfect"]) == {"marker_segment", "forearm_segment"}
    assert "profile_peak_error_deg" in head["perfect"]["forearm_segment"]
    flat = uco_eval.flatten(head)
    assert "full/forced/peak_in_bracket_rate" in flat and None not in flat.values()


def test_score_video_drops_hand_rows_and_scores_perfect_keypoints(tmp_path):
    cache, truth, step, lag = synthetic_clip("left")
    # Sampled (even) frames use odd rows: label every other one by hand, drifting 7 px.
    truth.hand[1::4] = True
    truth.p2d[1::4] += 7
    clip = uco.Clip(tmp_path, "7", "09", 4)
    gt = uco_eval.gt_peaks(truth.p3d, truth.reps, step, lag)
    img = uco_eval.score_video(clip, "lite", cache, truth, gt, PRM)[0]
    assert img["kp_median_px_elbow"] == pytest.approx(0, abs=1e-6)
    perfect = uco_eval.score_perfect(clip, truth, gt, PRM, step)
    assert perfect["model"] == "perfect" and perfect["view"] == "rear-oblique"
    # Only decimal rows: smoothing over the gaps moves the peak a little, never by much.
    assert perfect["vertical_err_marker"] == pytest.approx(0, abs=1.0)
    assert perfect["forearm_peak_err"] == pytest.approx(0, abs=1.0)  # the forearm segment too


def test_external_rotation_scores_keypoints_only(tmp_path):
    cache, truth, _, _ = synthetic_clip("right")
    rows = uco_eval.score_video(uco.Clip(tmp_path, "1", "15", 0), "full", cache, truth,
                                {"gt_reps": 3}, PRM)
    assert len(rows) == 1 and rows[0]["source"] == "image" and rows[0]["side_mode"] == "as_is"
    assert "peak_deg" not in rows[0] and rows[0]["pck_0_5"] == 1.0


def test_csv_text_is_stable():
    assert [uco_eval.fmt(v) for v in (None, float("nan"), True, np.bool_(False), 1.23456, 7, "x")] \
        == ["", "", "1", "0", "1.235", "7", "x"]


# ---- W&B logging -----------------------------------------------------------------


def test_log_wandb_one_run_per_model_and_never_a_cut_table(monkeypatch, capsys):
    """W&B draws one bar per run: each model gets its own run with unprefixed keys and
    only its own rows, so the charts compare the models. A table over W&B's row limit
    would be cut silently, so it is skipped with a warning instead."""
    runs = []

    class Table:
        MAX_ROWS = 3

        def __init__(self, columns, data, allow_mixed_types=False):
            self.columns, self.data = columns, data

    class Run:
        def __init__(self, **kwargs):
            self.kwargs, self.logged, self.finished = kwargs, {}, False
            self.name, self.id = kwargs["name"], "id"

        def log(self, data):
            self.logged |= data

        def finish(self):
            self.finished = True

    def init(**kwargs):
        runs.append(Run(**kwargs))
        return runs[-1]

    offline = types.SimpleNamespace(settings=types.SimpleNamespace(mode="offline"))
    monkeypatch.setitem(sys.modules, "wandb", types.SimpleNamespace(
        setup=lambda: offline, login=lambda **_: True, init=init, Table=Table))
    head = {"subjects": 2,
            "lite": {"pck_0_2": 0.4, "as_is": {"gate_pass_rate": 0.9}},
            "full": {"pck_0_2": 0.5, "as_is": {"gate_pass_rate": 1.0}},
            "perfect": {"marker_segment": {"profile_peak_error_deg": 1.5}}}
    agg = [{"model": m, "metric": "pck_0_2", "value": 0.5}
           for m in ("lite", "lite", "lite", "lite", "full", "perfect")]
    clips = [{"model": m, "subject": "1"} for m in ("lite", "full", "full", "perfect")]
    uco_eval.log_wandb("proj", None, {"params": {}}, head, agg, clips, ["lite", "full"])

    assert [r.kwargs["name"] for r in runs] == ["lite", "full", "perfect-keypoints"]
    assert all(r.finished for r in runs)
    assert len({r.kwargs["config"]["eval_id"] for r in runs}) == 1
    assert [r.kwargs["config"]["model"] for r in runs] == ["lite", "full", "perfect"]
    lite, full, perfect = (r.logged for r in runs)
    assert lite["pck_0_2"] == 0.4 and full["as_is/gate_pass_rate"] == 1.0
    assert not any(k.startswith(("lite/", "full/")) for r in runs for k in r.logged)
    assert "aggregate" not in lite and "4 rows" in capsys.readouterr().err  # 4 > MAX_ROWS
    assert len(lite["per_clip"].data) == 1
    assert len(full["aggregate"].data) == 1 and len(full["per_clip"].data) == 2
    assert perfect["marker_segment/profile_peak_error_deg"] == 1.5
    row = perfect["per_clip"].data[0]
    assert len(perfect["aggregate"].data) == 1 and row[uco_eval.COLUMNS.index("model")] == "perfect"
