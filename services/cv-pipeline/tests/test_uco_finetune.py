"""The fine-tuning script's data side (eval/uco_finetune.py): which frames it labels,
how UCO's marked arm and the base model's other keypoints become Ultralytics labels,
the val check, and that Ultralytics is kept offline and silent. Training itself is
Ultralytics' and is not run here."""

import cv2
import numpy as np
import pytest

from eval import coco_pose, metrics, uco, uco_finetune


def test_arm_and_flip_indices_match_coco_names():
    for side, idx in uco_finetune.ARM.items():
        assert [coco_pose.COCO[i] for i in idx] == [f"{side}_{j}" for j in uco.JOINTS]
    swap = {"left": "right", "right": "left"}
    for i, name in enumerate(coco_pose.COCO):
        parts = name.split("_")
        mirrored = "_".join(swap.get(p, p) for p in parts)
        assert coco_pose.COCO[uco_finetune.FLIP_IDX[i]] == mirrored
    assert sorted(uco_finetune.FLIP_IDX) == list(range(17))


def test_subject_list():
    assert uco_finetune.subject_list("0-3") == ["0", "1", "2", "3"]
    assert uco_finetune.subject_list("12, 13") == ["12", "13"]
    assert uco_finetune.subject_list([4, 5]) == ["4", "5"]
    assert uco_finetune.subject_list("7") == ["7"]


def test_sample_frames_skip_hand_and_missing_rows_and_follow_the_lag():
    p2d = np.arange(20 * 6, dtype=float).reshape(20, 3, 2)
    hand = np.zeros(20, dtype=bool)
    hand[5] = True  # frame 10
    p2d[10] = np.nan  # frame 15
    assert uco_finetune.sample_frames(p2d, hand, step=5, lag=5).tolist() == [5, 20]
    assert uco_finetune.sample_frames(p2d, hand, step=1, lag=5)[:3].tolist() == [5, 6, 7]


def test_keypoint_labels_put_ucos_arm_over_the_base_models_pseudo_labels():
    pred = np.full((17, 2), 7.0)
    conf = np.full(17, 0.9)
    conf[[0, 8]] = 0.3  # nose below pseudo_conf; right elbow too, but UCO labels it
    arm = np.array([[10.0, 20.0], [30.0, 40.0], [50.0, 999.0]])  # wrist below the frame
    xy, vis = uco_finetune.keypoint_labels(pred, conf, arm, "right", 0.5, width=100, height=80)
    assert vis[0] == 0 and xy[0].tolist() == [0, 0]
    assert vis[6] == vis[8] == 2 and xy[6].tolist() == [10, 20] and xy[8].tolist() == [30, 40]
    assert vis[10] == 0 and xy[10].tolist() == [0, 0]  # outside: not visible
    assert vis[5] == vis[7] == vis[9] == 2 and xy[7].tolist() == [7, 7]  # left arm: the model's


def test_person_box_holds_every_labelled_point_inside_the_frame():
    xy = np.zeros((17, 2))
    vis = np.zeros(17, dtype=int)
    xy[5], vis[5] = (5.0, 70.0), 2
    xy[6], vis[6] = (95.0, 2.0), 0  # not labelled: ignored
    box = uco_finetune.person_box((10, 10, 60, 50), xy, vis, width=100, height=60)
    assert box.tolist() == [5, 10, 60, 60]  # grown left and down, cut at the frame


def test_label_line_is_ultralytics_pose_format():
    xy = np.zeros((17, 2))
    vis = np.zeros(17, dtype=int)
    xy[0], vis[0] = (50.0, 20.0), 2
    tokens = uco_finetune.label_line((0, 0, 100, 40), xy, vis, 100, 40).split()
    assert len(tokens) == 1 + 4 + 17 * 3 and tokens[0] == "0"
    assert [float(t) for t in tokens[1:5]] == [0.5, 0.5, 1.0, 1.0]
    assert [float(t) for t in tokens[5:8]] == [0.5, 0.5, 2.0] and tokens[8:11] == ["0.000000"] * 2 + ["0"]


def write_clip(root, n_frames=40, size=(128, 96)):
    """A video whose frame i is grey level 5 * i, and a p2d file of n_frames - 5 rows
    (UCO's offset): row r is frame r + 5. Row 10 is hand-labelled."""
    folder = root / "3" / "13"
    folder.mkdir(parents=True)
    out = cv2.VideoWriter(str(folder / "cam0.mp4"), cv2.VideoWriter_fourcc(*"mp4v"), 25, size)
    for i in range(n_frames):
        out.write(np.full((size[1], size[0], 3), 5 * i, dtype=np.uint8))
    out.release()
    lines = []
    for r in range(n_frames - 5):
        if r == 10:
            lines.append("10 20 30 40 50 60")
        else:
            lines.append(f"{20 + r}.5 30.0 40.0 {50 + r}.0 60.0 70.0")  # shoulder x tracks r
    (folder / "cam0_p2d.txt").write_text("\r\n".join(lines) + "\r\n")
    return uco.Clip(root, "3", "13", 0)


def test_build_split_writes_aligned_frames_and_labels_and_skips_frames_without_a_person(tmp_path):
    clip = write_clip(tmp_path / "clips")
    calls = []

    def predict(images):
        out = []
        for image in images:
            calls.append(image.shape)
            n = len(calls)
            out.append(None if n == 2 else (np.array([4.0, 4.0, 40.0, 44.0]),
                                            np.full((17, 2), 9.0), np.full(17, 0.8)))
        return out

    built = uco_finetune.build_split([clip], tmp_path / "data", "train", predict, step=5,
                                     imgsz=64, pseudo_conf=0.5)
    # Frames 5..39 have rows 0..34; every 5th frame: 5, 10, 15 (row 10: hand), 20, ...
    sampled = [f for f in range(5, 40, 5) if f - 5 != 10]
    assert built["counts"] == {"videos": 1, "videos_without_labels": 0,
                               "frames": len(sampled) - 1, "no_person": 1}
    assert all(shape == (48, 64, 3) for shape in calls)  # long side resized to imgsz
    written = sorted((tmp_path / "data/images/train").glob("*.jpg"))
    frames = [int(p.stem.split("_")[-1]) for p in written]
    assert frames == [f for i, f in enumerate(sampled) if i != 1]  # the 2nd had no person
    for path, f in zip(written, frames, strict=True):
        assert abs(cv2.imread(str(path)).mean() - 5 * f) < 6  # the frame really is frame f
        label = (tmp_path / "data/labels/train" / f"{path.stem}.txt").read_text().split()
        kpts = np.array([float(t) for t in label[5:]]).reshape(17, 3)
        r = f - 5
        # Right arm (exercise 13): COCO 6, 8, 10 = UCO's row, halved, normalised to 64x48.
        assert kpts[6] == pytest.approx([(20 + r + 0.5) / 2 / 64, 30 / 2 / 48, 2], abs=1e-5)
        assert kpts[8] == pytest.approx([40 / 2 / 64, (50 + r) / 2 / 48, 2], abs=1e-5)
        assert kpts[5] == pytest.approx([9 / 64, 9 / 48, 2], abs=1e-5)  # pseudo-label
    items = built["items"]
    assert len(items) == len(frames) and items[0]["scale"] == (0.5, 0.5)
    assert items[0]["view"] == "profile"
    p2d, hand = uco.read_p2d(clip.p2d)  # PCK scale: rest length of the usable rows
    assert built["rest"][clip.name] == metrics.rest_length(p2d[~hand][:, 0], p2d[~hand][:, 1])
    assert built["videos"] == [{"split": "train", "video": "13_3_cam0", "subject": "3",
                                "exercise": "13", "side": "right", "camera": 0,
                                "view": "profile", "sampled": 6, "labelled": 5,
                                "no_person": 1}]
    rows = {r["keypoint"]: r for r in built["keypoints"]}
    assert rows["right_elbow"] | {"split": None} == {"split": None, "keypoint": "right_elbow",
                                                     "from_uco": 1.0, "from_base_model": 0.0,
                                                     "not_labelled": 0.0}
    assert rows["left_elbow"]["from_base_model"] == 1.0 and rows["nose"]["from_uco"] == 0.0


def check_items(tmp_path, views=("profile", "profile", "profile")):
    image = tmp_path / "f.jpg"
    cv2.imwrite(str(image), np.zeros((8, 8, 3), dtype=np.uint8))
    arm = np.array([[10.0, 10.0], [10.0, 30.0], [10.0, 50.0]])  # resized pixels
    return arm, [{"image": image, "clip": "c", "side": "left", "view": v, "arm": arm,
                  "scale": (0.5, 0.5)} for v in views]


def test_check_scores_the_arm_in_original_pixels_and_both_elbows_side_on(tmp_path):
    arm, items = check_items(tmp_path, ("profile", "profile", "front-oblique"))
    kxy = np.zeros((17, 2))
    kxy[[5, 7, 9]] = arm + (3.0, 4.0)  # 5 resized px off = 10 original px
    kxy[9] = arm[2] + (30.0, 40.0)  # wrist 50 resized px off = 100 original px
    conf = np.full(17, 0.9)
    conf[8] = 0.3  # the right (other) elbow, behind the body
    oblique = conf.copy()
    oblique[8] = 0.95  # not side-on: left out of the elbow numbers
    answers = iter([(None, kxy, conf), None, (None, kxy, oblique)])

    def predict(images):
        return [next(answers) for _ in images]

    out, records = uco_finetune.check(predict, items, {"c": 100.0})
    assert out["frames"] == 3 and out["person_share"] == pytest.approx(0.6667, abs=1e-4)
    assert out["median_px"] == {"shoulder": 10.0, "elbow": 10.0, "wrist": 100.0}
    assert out["pck_0_2"] == pytest.approx(2 / 3, abs=1e-4)  # within 20 px: shoulder, elbow
    assert out["elbow_confidence_side_on"] == {
        "marked": {"median": 0.9, "share_visible": 1.0},
        "other": {"median": 0.3, "share_visible": 0.0}}
    assert [r["found"] for r in records] == [True, False, True]
    # Shoulder and elbow moved together: the upper arm's angle is unchanged.
    assert out["arm_angle_error_deg"] == pytest.approx(0.0, abs=1e-6)


def test_arm_angle_error_is_the_median_over_videos_of_each_videos_mean_error():
    def rec(clip, mine, truth):
        return {"clip": clip, "view": "profile", "found": True, "error": np.zeros(3),
                "elbows": (0.9, 0.1), "arm_angle": (mine, truth)}

    # Video a: 10 and 20 degrees off (mean 15); b: 5; c: 30 -> median 15.
    records = [rec("a", 100.0, 90.0), rec("a", 70.0, 90.0), rec("b", 95.0, 90.0),
               rec("c", 60.0, 90.0), {"clip": "d", "view": "profile", "found": False}]
    out = uco_finetune.summarize(records, {})
    assert out["arm_angle_error_deg"] == 15.0
    assert uco_finetune.summarize(records[-1:], {})["arm_angle_error_deg"] is None


def test_video_rows_put_each_models_check_side_by_side(tmp_path):
    arm, items = check_items(tmp_path, ("profile",))
    good, bad = np.zeros((17, 2)), np.zeros((17, 2))
    good[[5, 7, 9]] = arm
    bad[[5, 7, 9]] = arm + (30.0, 40.0)
    conf = np.full(17, 0.9)
    _, base = uco_finetune.check(lambda imgs: [(None, bad, conf)], items, {"c": 100.0})
    _, tuned = uco_finetune.check(lambda imgs: [(None, good, conf)], items, {"c": 100.0})
    video = {"video": "c", "subject": "12", "exercise": "09", "camera": 0, "view": "profile",
             "labelled": 1}
    (row,) = uco_finetune.video_rows([video], {"base": base, "finetuned": tuned}, {"c": 100.0})
    assert row["base_elbow_px"] == 100.0 and row["finetuned_elbow_px"] == 0.0
    assert row["base_pck_0_2"] == 0.0 and row["finetuned_pck_0_2"] == 1.0
    assert row["video"] == "c" and row["finetuned_person_share"] == 1.0
    assert row["finetuned_arm_angle_error_deg"] == pytest.approx(0.0, abs=1e-6)


class FakeRun:
    def __init__(self, fail=False):
        self.logged, self.fail = [], fail

    def log(self, data):
        if self.fail:
            raise ConnectionError("network down")
        self.logged.append(data)


def test_tracker_does_nothing_without_a_run_and_never_raises():
    off = uco_finetune.Tracker()
    off.log({"a": 1})
    off.table("t", [{"a": 1}])
    off.summary({"a": 1})
    off.finish()
    broken = uco_finetune.Tracker(FakeRun(fail=True))
    broken.log({"a": 1})  # reported, not raised
    assert broken.failed
    broken.log({"a": 2})
    on = uco_finetune.Tracker(FakeRun())
    on.log({"a": 1, "b": None})
    assert on.run.logged == [{"a": 1}]


def test_tracking_callbacks_log_batches_and_each_epoch_once(monkeypatch, tmp_path):
    import types

    import ultralytics

    monkeypatch.setattr(ultralytics, "YOLO", lambda *a, **k: "weights")
    monkeypatch.setattr(uco_finetune, "yolo_predictor", lambda *a, **k: "predict")
    found = {"frames": 4, "person_share": 1.0, "median_px": {"elbow": 7.0}, "pck_0_2": 0.9}
    monkeypatch.setattr(uco_finetune, "check", lambda *a, **k: (found, []))
    callbacks = {}
    model = types.SimpleNamespace(add_callback=lambda name, fn: callbacks.setdefault(name, fn))
    tracker = uco_finetune.Tracker(FakeRun())
    checks = uco_finetune.add_tracking(model, tracker, [], {}, "cpu", 64, every=2)
    last = tmp_path / "last.pt"
    last.write_bytes(b"x")
    trainer = types.SimpleNamespace(
        epoch=0, epochs=1, batch_size=16, loss_items={"pose_loss": 1.5},
        optimizer=types.SimpleNamespace(param_groups=[{"lr": 0.001}]), last=last,
        tloss={"pose_loss": 1.25}, metrics={"metrics/mAP50(P)": 0.5}, lr={"lr/pg0": 0.001},
        epoch_time=12.0, label_loss_items=lambda t: {f"train/{k}": v for k, v in t.items()})
    callbacks["on_train_batch_end"](trainer)
    callbacks["on_train_batch_end"](trainer)  # every 2nd batch is logged
    callbacks["on_fit_epoch_end"](trainer)
    callbacks["on_fit_epoch_end"](trainer)  # the same epoch again: ignored
    trainer.epoch = 1  # final_eval's extra call comes with the epoch one past the last
    callbacks["on_fit_epoch_end"](trainer)
    batch, epoch = tracker.run.logged
    assert batch["iter"] == 2 and batch["batch/pose_loss"] == 1.5 and batch["batch/lr_pg0"] == 0.001
    assert epoch["epoch"] == 1 and epoch["train/pose_loss"] == 1.25
    assert epoch["metrics/mAP50(P)"] == 0.5 and epoch["check/median_px/elbow"] == 7.0
    assert epoch["check/pck_0_2"] == 0.9 and "check/frames" not in epoch
    assert len(checks) == 1 and checks[0]["epoch"] == 1


def test_constants_match_the_code_they_mirror():
    from app import analysis

    assert uco_finetune.VISIBLE == analysis.MIN_VISIBILITY
    assert uco_finetune.COCO == coco_pose.COCO


def test_quiet_ultralytics_turns_every_integration_off_without_writing_settings(tmp_path,
                                                                                monkeypatch):
    monkeypatch.setenv("YOLO_OFFLINE", "0")
    monkeypatch.setenv("YOLO_CONFIG_DIR", str(tmp_path / "before"))
    from ultralytics.utils import SETTINGS

    saved = dict(SETTINGS)
    stamp = SETTINGS.file.stat().st_mtime_ns if SETTINGS.file.exists() else None
    try:
        uco_finetune.quiet_ultralytics(tmp_path / "cfg")
        assert all(SETTINGS[k] is False for k in (*uco_finetune.INTEGRATIONS, "sync"))
        import os

        assert os.environ["YOLO_OFFLINE"] == "1"
        assert os.environ["YOLO_CONFIG_DIR"] == str(tmp_path / "cfg")
        assert (SETTINGS.file.stat().st_mtime_ns if SETTINGS.file.exists() else None) == stamp
    finally:
        dict.update(SETTINGS, saved)


def test_finetune_subjects_follow_the_team_split_and_keep_the_test_subjects_out(tmp_path):
    import json

    split = {"test": ["8", "10"], "train": ["0", "1", "2", "3"], "folds": [["0", "3"], ["1"], ["2"]]}
    (tmp_path / "split.json").write_text(json.dumps(split))
    got = uco.finetune_subjects({"split": "split.json", "val_fold": 0}, tmp_path)
    assert got["train"] == ["1", "2"] and got["val"] == ["0", "3"] and got["test"] == ["8", "10"]
    assert got["data"] == tmp_path / "data/processed/uco-flexion/train/clips_mp4"
    assert not set(got["test"]) & set(got["train"] + got["val"])
    with pytest.raises(ValueError, match="val_fold 3"):
        uco.finetune_subjects({"split": "split.json", "val_fold": 3}, tmp_path)
    # Without a split: explicit lists, no test set named.
    plain = uco.finetune_subjects({"train_subjects": "0-2", "val_subjects": "5"}, tmp_path)
    assert plain["train"] == ["0", "1", "2"] and plain["val"] == ["5"] and plain["test"] is None


def test_the_committed_split_matches_the_team_document():
    from pathlib import Path

    repo = Path(__file__).resolve().parents[3]
    got = uco.finetune_subjects({"split": "data/splits/uco_flexion.json", "val_fold": 0}, repo)
    assert got["test"] == ["8", "10", "13", "15", "20", "24"]
    assert got["val"] == ["0", "3", "9", "14", "16", "22", "25"]
    assert len(got["train"]) == 14 and not set(got["train"]) & set(got["test"] + got["val"])
