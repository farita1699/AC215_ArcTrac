"""REHAB24-6 evaluation on synthetic data (no video, no model, no dataset)."""

import sys
import types

import numpy as np
import pytest

from app.angles import LANDMARKS
from eval import metrics, rehab24, rehab24_eval, rehab24_report, uco

SEG = (
    "video_id;repetition_number;exercise_id;person_id;first_frame;last_frame;cam17_orientation;"
    "mocap_erroneous;exercise_subtype;lights_on;extra_person_in_cam17;extra_person_in_cam18;"
    "correctness\n"
    "PM_001;2;1;1;380;620;front;0;right arm;0;3;0;0\n"
    "PM_001;1;1;1;180;377;front;0;right arm;0;3;0;1\n"
    "PM_009;1;1;2;40;300;half-profile;1;right arm;1;0;0;1\n"
    "PM_050;1;3;2;10;90;profile;0;;1;0;0;1\n"
)


def write_seg(tmp_path):
    p = tmp_path / "Segmentation.csv"
    p.write_text(SEG, encoding="utf-8")
    return p


# ---- labels, listing, arrays -----------------------------------------------------------


def test_read_segmentation_groups_and_sorts_reps(tmp_path):
    seg = rehab24.read_segmentation(write_seg(tmp_path))
    r = seg["PM_001"]
    assert (r.exercise, r.person, r.side, r.orientation17) == (1, "1", "right", "front")
    assert [x.number for x in r.reps] == [1, 2]  # sorted by start frame, not file order
    assert r.reps[0] == rehab24.Rep(1, 180, 377, True, False)
    assert not r.reps[1].correct and not r.lights_on and r.extra_person == {17: 3, 18: 0}
    assert seg["PM_009"].reps[0].mocap_erroneous and seg["PM_009"].lights_on
    assert seg["PM_050"].side == "" and seg["PM_050"].exercise == 3


def test_views_follow_the_orientation_towards_camera17(tmp_path):
    seg = rehab24.read_segmentation(write_seg(tmp_path))
    assert (seg["PM_001"].view(17), seg["PM_001"].view(18)) == ("front", "side")
    assert (seg["PM_009"].view(17), seg["PM_009"].view(18)) == ("oblique", "oblique")
    assert (seg["PM_050"].view(17), seg["PM_050"].view(18)) == ("side", "front")


def test_clip_paths_selection_and_missing_videos(tmp_path):
    seg = rehab24.read_segmentation(write_seg(tmp_path))
    clips = rehab24.clips(tmp_path, seg, [1], "all", (17, 18))
    assert [c.name for c in clips] == ["PM_001_cam17", "PM_001_cam18", "PM_009_cam17",
                                       "PM_009_cam18"]
    c = clips[1]
    assert c.video == tmp_path / "Ex1" / "PM_001-Camera18-30fps-transposed.mp4"
    assert c.p2d == tmp_path / "Ex1" / "PM_001-c18-30fps.npy"
    assert c.p3d == tmp_path / "Ex1" / "PM_001-30fps.npy"
    assert (c.movement, c.side, c.subject, c.view) == ("abduction", "right", "1", "side")
    assert clips[0].video == tmp_path / "Ex1" / "PM_001-Camera17-30fps.mp4"
    only = rehab24.clips(tmp_path, seg, ["1"], ["2"], [17])
    assert [c.name for c in only] == ["PM_009_cam17"]
    assert len(rehab24.missing_videos(only)) == 1
    only[0].video.parent.mkdir()
    only[0].video.write_bytes(b"")
    assert rehab24.missing_videos(only) == []
    with pytest.raises(ValueError):
        rehab24.clips(tmp_path, seg, [9], "all")
    with pytest.raises(ValueError):
        rehab24.clips(tmp_path, seg, [1], "all", [3])


def test_load_arrays_drop_the_constant_column_and_check_shapes(tmp_path):
    p3 = tmp_path / "a-30fps.npy"
    np.save(p3, np.concatenate([np.arange(2 * 26 * 3).reshape(2, 26, 3), np.ones((2, 26, 1))],
                               axis=2))
    a = rehab24.load_p3d(p3)
    assert a.shape == (2, 26, 3) and a[1, 0].tolist() == [78, 79, 80]
    p2 = tmp_path / "a-c17-30fps.npy"
    np.save(p2, np.zeros((3, 26, 2)))
    assert rehab24.load_p2d(p2).shape == (3, 26, 2)
    np.save(p2, np.zeros((3, 17, 2)))
    with pytest.raises(ValueError):
        rehab24.load_p2d(p2)


def test_at_frames_and_elevation_series():
    values = np.arange(10.0).reshape(5, 2)
    out = rehab24.at_frames(values, np.array([0, 4, 5]))
    assert out[0].tolist() == [0, 1] and out[1].tolist() == [8, 9] and np.isnan(out[2]).all()
    pts = np.zeros((2, 26, 3))
    j = rehab24.JOINTS["right"]
    pts[:, j["shoulder"]] = [0, 1.5, 0]
    pts[:, j["hip"]] = [0, 1.0, 0]
    pts[0, j["elbow"]] = [0, 1.2, 0]  # hanging: 0°
    pts[1, j["elbow"]] = [0.3, 1.5, 0]  # horizontal: 90°
    assert rehab24.elevation_series(pts, "right").tolist() == pytest.approx([0.0, 90.0])
    assert rehab24.rep_of_frame([rehab24.Rep(1, 10, 20, True, False)], 15) == 0
    assert rehab24.rep_of_frame([rehab24.Rep(1, 10, 20, True, False)], 21) is None


# ---- a synthetic recording -------------------------------------------------------------


def synthetic(n_reps=3, peaks=(140.0, 140.0, 140.0), bends=(0.0, 0.0, 0.0), vis=0.99,
              camera=17, correct=(True, True, True)):
    """A person facing Camera17, raising the straightened right arm sideways in the image
    plane; the skeleton agrees exactly (3-D in metres with +y up, 2-D its projection).
    Per repetition: the peak and the elbow bend at the top (a fault to flag)."""
    fps, step = 30.0, 2
    n_frames = 60 + 150 * n_reps
    theta = np.full(n_frames, np.radians(15.0))
    bend = np.zeros(n_frames)
    reps = []
    for k in range(n_reps):
        a, b = 60 + 150 * k, 60 + 150 * (k + 1)
        t = np.linspace(0, 2 * np.pi, b - a)
        theta[a:b] = np.radians(15 + (peaks[k] - 15) * (0.5 - 0.5 * np.cos(t)))
        bend[a:b] = np.radians(bends[k]) * (0.5 - 0.5 * np.cos(t))
        reps.append(rehab24.Rep(k + 1, a, b - 1, correct[k], False))
    # Skeleton in metres: shoulder above hip, the arm rotating in the x-y plane.
    j = rehab24.JOINTS["right"]
    p3d = np.zeros((n_frames, 26, 3))
    p3d[:, 0] = [0, 1.0, 0]
    p3d[:, 4] = [0, 1.7, 0]
    p3d[:, j["hip"]] = [-0.1, 1.0, 0]
    p3d[:, rehab24.JOINTS["left"]["hip"]] = [0.1, 1.0, 0]
    p3d[:, j["shoulder"]] = [-0.2, 1.5, 0]
    p3d[:, rehab24.JOINTS["left"]["shoulder"]] = [0.2, 1.5, 0]
    u = np.stack([-np.sin(theta), -np.cos(theta), np.zeros(n_frames)], axis=1)
    p3d[:, j["elbow"]] = p3d[:, j["shoulder"]] + 0.3 * u
    phi = theta + bend  # the forearm bends further round
    w = np.stack([-np.sin(phi), -np.cos(phi), np.zeros(n_frames)], axis=1)
    p3d[:, j["wrist"]] = p3d[:, j["elbow"]] + 0.28 * w
    p3d[:, rehab24.JOINTS["left"]["elbow"]] = p3d[:, rehab24.JOINTS["left"]["shoulder"]] + [0, -0.3, 0]
    p3d[:, rehab24.JOINTS["left"]["wrist"]] = p3d[:, rehab24.JOINTS["left"]["elbow"]] + [0, -0.28, 0]
    # Camera17 projection: 400 px per metre, image y down, person centred.
    scale, cx, cy = 400.0, 960.0, 1080.0 - 400 * 1.6
    p2d = np.stack([cx + scale * p3d[:, :, 0], cy - scale * p3d[:, :, 1]], axis=2)
    # The pose model sees the same points, on every 2nd frame, with ears above the shoulders.
    sampled = np.arange(0, n_frames, step)
    image = np.zeros((len(sampled), 33, 3))
    image[:, :, 2] = vis
    for name in rehab24.JOINT_NAMES:
        for side in ("right", "left"):
            image[:, LANDMARKS[side][name], :2] = p2d[sampled, rehab24.JOINTS[side][name]]
    image[:, 8, :2] = p2d[sampled, j["shoulder"]] + [0, -60]  # right ear
    image[:, 7, :2] = p2d[sampled, rehab24.JOINTS["left"]["shoulder"]] + [0, -60]
    image[:, 0, :2] = [cx, p2d[0, j["shoulder"], 1] - 90]  # nose
    world = np.c_["2", (image[:, :, :2] - [cx, cy]) / scale, np.zeros((len(sampled), 33, 1))]
    cache = {"t_ms": np.array([int(f * 1000 / fps) for f in sampled]), "frame": sampled,
             "image": image, "world": world, "fps": fps, "width": 1920, "height": 1080,
             "seconds": 3.0}
    rec = rehab24.Recording("PM_001", 1, "1", "right", "front", True, {17: 0, 18: 0}, tuple(reps))
    truth = rehab24_eval.Truth(sampled, p3d, p2d, tuple(reps), "right")
    return cache, truth, rec


PRM = {"min_keypoint_frames": 30}


def test_gt_fields_peak_rest_and_counter():
    _, truth, _ = synthetic(peaks=(120.0, 140.0, 130.0))
    gt = rehab24_eval.gt_fields(truth)
    assert gt["gt_reps"] == 3 and gt["gt_incorrect_reps"] == 0
    # The hip sits 0.1 m to the side of the shoulder, 0.5 m below: the hip-referenced angle
    # reads atan(0.1 / 0.5) = 11.3° above the arm's angle from vertical. Smoothing shaves
    # the top a little.
    hip = np.degrees(np.arctan2(0.1, 0.5))
    assert gt["gt_peak"] == pytest.approx(140 + hip, abs=1.5)
    assert gt["gt_rest"] == pytest.approx(15 + hip, abs=1)
    assert gt["gt_count_reps"] == 3 and gt["gt2d_count_reps"] == 3
    assert gt["gt2d_peak"] == pytest.approx(gt["gt_peak"], abs=0.1)  # motion in the image plane


def test_score_video_on_a_perfect_clip(tmp_path):
    cache, truth, rec = synthetic()
    clip = rehab24.Clip(tmp_path, rec, 17)
    gt = rehab24_eval.gt_fields(truth)
    rows, reps = rehab24_eval.score_video(clip, "full", cache, truth, gt, PRM)
    assert [r["source"] for r in rows] == ["image", "world"]
    img = rows[0]
    assert img["side_correct"] and img["arctrac_side"] == "right"
    assert img["view"] == "front" and img["view_correct"] and img["camera_view"] == "front"
    assert img["rep_exact"] and img["gate_pass"]
    assert img["peak_err"] == pytest.approx(0, abs=0.5)
    assert img["peak_err_2d"] == pytest.approx(0, abs=0.5)
    assert img["frame_mae"] == pytest.approx(0, abs=1e-6)
    assert img["frames_compared"] == len(cache["frame"])
    assert img["rep_peak_mae"] == pytest.approx(0, abs=0.5) and img["reps_matched"] == 3
    assert img["pck_0_2"] == 1.0 and img["kp_median_px_hip"] == pytest.approx(0, abs=1e-6)
    assert img["pck_scale_px"] == pytest.approx(120)  # 0.3 m upper arm at 400 px/m
    assert "pck_0_2" not in rows[1]  # keypoints are image rows only
    assert len(reps) == 6 and all(r["matched"] for r in reps)
    assert all(not r["flagged"] for r in reps)
    assert reps[0]["rep_peak_err"] == pytest.approx(0, abs=0.5)
    assert [r["rep"] for r in reps[:3]] == [1, 2, 3]


def test_a_video_one_frame_shorter_than_the_skeleton_is_scored_on_the_shared_frames(tmp_path):
    # 8 of the 13 REHAB24-6 recordings have one mocap row more than video frames, so the
    # truth grid can hold one sample the pose cache lacks.
    cache, truth, rec = synthetic()
    assert len(truth.frames) == len(cache["frame"])
    cache = cache | {k: cache[k][:-1] for k in ("t_ms", "frame", "image", "world")}
    clip = rehab24.Clip(tmp_path, rec, 17)
    gt = rehab24_eval.gt_fields(truth)
    rows, reps = rehab24_eval.score_video(clip, "full", cache, truth, gt, PRM)
    img = rows[0]
    assert img["sampled_frames"] == len(truth.frames) - 1
    assert img["frames_compared"] == len(cache["frame"])
    # Smoothing runs to a different last sample on each side: a few hundredths of a degree.
    assert img["frame_mae"] == pytest.approx(0, abs=0.05)
    assert img["frame_mae_2d"] == pytest.approx(0, abs=0.05)
    assert img["rep_peak_mae"] == pytest.approx(0, abs=0.5) and img["reps_matched"] == 3
    assert len(reps) == 6 and all(r["matched"] for r in reps)


def test_a_bent_elbow_flags_only_that_repetition(tmp_path):
    cache, truth, rec = synthetic(bends=(0.0, 60.0, 0.0), correct=(True, False, True))
    clip = rehab24.Clip(tmp_path, rec, 17)
    gt = rehab24_eval.gt_fields(truth)
    rows, reps = rehab24_eval.score_video(clip, "full", cache, truth, gt, PRM)
    img = [r for r in reps if r["source"] == "image"]
    assert [r["flagged"] for r in img] == [False, True, False]
    assert img[1]["flags"] == "bent_elbow" and img[1]["flag_bent_elbow"]
    assert not img[1]["correct"] and img[1]["gt_bend_top"] == pytest.approx(60, abs=5)
    assert rows[0]["bent_elbow_status"] == "flagged"
    faults = rehab24_eval.fault_table(reps)
    f = {(x["source"], x["view"], x["label"]): x for x in faults}
    assert f[("image", "front", "incorrect")]["flagged"] == 1
    assert f[("image", "front", "incorrect")]["reps"] == 1
    assert f[("image", "all", "correct")]["flagged"] == 0 and f[("image", "all", "correct")]["reps"] == 2
    assert f[("image", "all", "incorrect")]["flag_bent_elbow"] == 1


def test_perfect_keypoints_row_and_rep_matching(tmp_path):
    cache, truth, rec = synthetic(peaks=(120.0, 140.0, 100.0))
    clip = rehab24.Clip(tmp_path, rec, 18)
    gt = rehab24_eval.gt_fields(truth)
    row, reps = rehab24_eval.score_perfect(clip, truth, gt)
    assert row["model"] == "perfect" and row["view"] == "side"
    assert row["peak_err"] == pytest.approx(0, abs=0.1) and row["rep_exact"]
    assert len(reps) == 3 and reps[2]["rep_peak_err"] == pytest.approx(0, abs=0.1)
    series = rehab24_eval.arctrac_series(uco.video_pose(cache), "right", "image")
    matched = rehab24_eval.match_reps(series, truth.frames, truth.reps)
    assert matched == {0: [1], 1: [2], 2: [3]}


def test_aggregate_headline_and_report(tmp_path):
    rows, reps, clips = [], [], []
    for subject, bends in (("1", (0.0, 0.0, 0.0)), ("2", (0.0, 60.0, 0.0))):
        cache, truth, rec = synthetic(bends=bends, correct=(True, bends[1] == 0, True))
        rec = rehab24.Recording(f"PM_00{subject}", 1, subject, "right", "front", True,
                                {17: 0, 18: 0}, rec.reps)
        truth = rehab24_eval.Truth(truth.frames, truth.p3d, truth.p2d, rec.reps, "right")
        gt = rehab24_eval.gt_fields(truth)
        for cam in (17, 18):
            clip = rehab24.Clip(tmp_path, rec, cam)
            clips.append(clip)
            for m in ("lite", "full"):
                cr, rr = rehab24_eval.score_video(clip, m, cache, truth, gt, PRM)
                rows += cr
                reps += rr
            pr, pp = rehab24_eval.score_perfect(clip, truth, gt)
            rows.append(pr)
            reps += pp
    agg_rows = (rehab24_eval.aggregate(rows, rehab24_eval.SPECS, 20, 0)
                + rehab24_eval.aggregate(reps, rehab24_eval.REP_SPECS, 20, 0))
    agg = {(r["model"], r["source"], r["view"], r["metric"]): r for r in agg_rows}
    assert agg[("full", "image", "all", "gate_pass")]["videos"] == 4
    assert agg[("full", "image", "front", "peak_error")]["videos"] == 2
    assert agg[("full", "image", "all", "rep_peak_abs_error")]["videos"] == 12  # reps
    assert agg[("perfect", "image", "all", "peak_error")]["value"] == pytest.approx(0, abs=0.1)
    assert np.isnan(agg[("full", "image", "all", "gate_pass")]["ci_low"])  # 2 subjects: no CI
    faults = rehab24_eval.fault_table(reps)
    head = {"subjects": 2} | rehab24_eval.headline(agg, faults, ["lite", "full"], reps)
    assert head["full"]["videos"] == 4 and head["full"]["gate_pass_rate"] == 1.0
    assert head["full"]["faults"]["incorrect"] == {"reps": 2, "flagged": 2, "flag_rate": 1.0}
    assert head["full"]["faults"]["correct"]["flagged"] == 0
    assert head["full"]["front_peak_abs_error_median_deg"] == pytest.approx(0, abs=0.5)
    assert head["perfect"]["peak_error_median_deg"] == pytest.approx(0, abs=0.1)
    assert head["reps"] == 6
    prov = {"git": "abc1234", "data_md5": "ff" * 16 + ".dir", "mediapipe": "1.1.0",
            "model_sha256": {"lite": "ab" * 32, "full": "cd" * 32},
            "model_versions": {"full/image": "pose_landmarker_full-v1+image-angles-0.2"},
            "model_version_default": "pose_landmarker_full-v1+image-angles-0.2"}
    prm = PRM | {"exercises": [1], "subjects": ["1", "2"], "cameras": [17, 18],
                 "target_fps": 15, "bootstrap": 20, "seed": 0}
    text = rehab24_report.render(rows=rows, reps=reps, agg=agg, faults=faults, head=head,
                                 prov=prov, prm=prm, models=["lite", "full"], clips=clips)
    assert "## Headline" in text and "| full | MediaPipe | 4 | 4/4 |" in text
    assert "| perfect keypoints |" in text
    assert "| full | image | front | 2 |" in text and "| full | world | all |" in text
    assert "## Movement checks against the physiotherapist's labels" in text
    # 2 incorrect reps (subject 2's second, both cameras); 10 correct (3 + 2, both cameras)
    assert "| full | image | all | 2/2 (100%) | 0/10 (0%) | bent elbow 2 | none |" in text
    assert "no confidence intervals" in text and "CC BY-NC 4.0" in text


def test_log_wandb_one_run_per_model(monkeypatch, capsys):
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
    head = {"subjects": 2, "lite": {"pck_0_2": 0.4, "faults": {"incorrect": {"flag_rate": 0.5}}},
            "perfect": {"peak_error_median_deg": 1.5}}
    agg = [{"model": m, "metric": "pck_0_2", "value": 0.5} for m in ("lite",) * 4 + ("perfect",)]
    clips = [{"model": m, "subject": "1"} for m in ("lite", "perfect")]
    rehab24_eval.log_wandb("proj", None, {"params": {}}, head,
                           {"aggregate": (agg, rehab24_eval.AGG_COLUMNS),
                            "per_clip": (clips, rehab24_eval.COLUMNS)}, ["lite"])
    assert [r.kwargs["name"] for r in runs] == ["rehab24-6-lite", "rehab24-6-perfect-keypoints"]
    assert all(r.finished for r in runs) and "rehab24-6" in runs[0].kwargs["tags"]
    lite, perfect = (r.logged for r in runs)
    assert lite["pck_0_2"] == 0.4 and lite["faults/incorrect/flag_rate"] == 0.5
    assert "aggregate" not in lite and "4 rows" in capsys.readouterr().err
    assert len(lite["per_clip"].data) == 1 and perfect["peak_error_median_deg"] == 1.5


def test_bootstrap_has_no_interval_for_the_abduction_subject_count():
    value, lo, hi = metrics.bootstrap_ci([1.0] * 9, [str(i) for i in range(9)], "median", 50, 0,
                                         min_subjects=metrics.MIN_CI_SUBJECTS)
    assert value == 1.0 and np.isnan(lo) and np.isnan(hi)
