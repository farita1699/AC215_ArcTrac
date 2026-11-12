"""Subject-level REHAB24-6 abduction split (synthetic release; no REHAB24-6 data)."""

import json

import numpy as np
import pytest

from eval import rehab24
from eval import rehab24_split as rs

HEADER = ("video_id;repetition_number;exercise_id;person_id;first_frame;last_frame;"
          "correctness;exercise_subtype;cam17_orientation;lights_on;extra_person_in_cam17;"
          "extra_person_in_cam18;mocap_erroneous")
PEOPLE = [str(p) for p in range(1, 10)]


def rec_ids(person: str) -> list[str]:
    """Persons 1-4 have two abduction recordings, the others one."""
    return [f"PM_{person}{k}" for k in range(2 if int(person) <= 4 else 1)]


def fake_release(root):
    raw = root / "rehab24-6"
    (raw / "Ex1").mkdir(parents=True)
    (raw / "Ex2").mkdir()
    rows = []
    for p in PEOPLE:
        for k, vid in enumerate(rec_ids(p)):
            n = 10 * int(p) + k
            for cam_file in ("Camera17-30fps.mp4", "Camera18-30fps-transposed.mp4"):
                (raw / "Ex1" / f"{vid}-{cam_file}").write_bytes(f"video {vid}".encode())
            np.save(raw / "Ex1" / f"{vid}-30fps.npy", np.zeros((n, 26, 4)))
            np.save(raw / "Ex1" / f"{vid}-120fps.npy", np.zeros((4 * n, 26, 4)))
            for cam in (17, 18):
                np.save(raw / "Ex1" / f"{vid}-c{cam}-30fps.npy", np.zeros((n, 26, 2)))
            for r, correct in enumerate((1, 1, 0)):
                # orientation can change within a recording: the last rep of PM_50 turns
                orient = "half-profile" if (vid, r) == ("PM_50", 2) else (
                    "front" if k == 0 else "profile")
                rows.append(f"{vid};{r + 1};1;{p};{10 * r};{10 * r + 8};{correct};right arm;"
                            f"{orient};1;0;0;0")
    (raw / "Ex2" / "PM_X-Camera17-30fps.mp4").write_bytes(b"other exercise")
    rows.append("PM_X;1;2;1;0;8;1;;front;1;0;0;0")
    (raw / "Segmentation.csv").write_text("\n".join([HEADER, *rows]) + "\n")
    (raw / "joints_names.txt").write_text("Hips\nSpine\n")
    return raw


def test_make_split_keeps_each_person_in_one_part(tmp_path):
    raw = fake_release(tmp_path)
    split = rs.make_split(raw, 2, 3, seed=0)
    assert len(split["test"]) == 2
    assert sorted(len(f) for f in split["folds"]) == [2, 2, 3]
    assert sorted(split["test"] + split["train"], key=int) == PEOPLE
    for part in ("test", "train"):
        expected = [v for p in split[part] for v in rec_ids(p)]
        assert split["recordings"][part] == expected
    assert "PM_X" not in split["recordings"]["train"] + split["recordings"]["test"]


def test_subject_stats_count_frames_reps_and_views(tmp_path):
    raw = fake_release(tmp_path)
    s1 = rs.make_split(raw, 2, 3, seed=0)["subjects"]["1"]
    assert s1["recordings"] == ["PM_10", "PM_11"]
    assert s1["videos"] == 4
    assert s1["annotated_2d_frames"] == 2 * 10 + 2 * 11  # both cameras, 30 fps rows only
    assert (s1["reps"], s1["correct_reps"], s1["incorrect_reps"]) == (6, 4, 2)
    assert s1["orientations"] == ["front", "profile"]
    s5 = rs.make_split(raw, 2, 3, seed=0)["subjects"]["5"]
    assert s5["orientations"] == ["front", "half-profile"]  # every rep counts, not the first


def test_make_split_is_reproducible(tmp_path):
    raw = fake_release(tmp_path)
    assert rs.make_split(raw, 2, 3, seed=0) == rs.make_split(raw, 2, 3, seed=0)


def test_make_split_refuses_a_missing_video(tmp_path):
    raw = fake_release(tmp_path)
    (raw / "Ex1" / "PM_50-Camera18-30fps-transposed.mp4").unlink()
    with pytest.raises(SystemExit, match="not on disk"):
        rs.make_split(raw, 2, 3, seed=0)


def test_materialize_copies_each_part_as_a_release(tmp_path):
    raw = fake_release(tmp_path)
    split = rs.make_split(raw, 2, 3, seed=0)
    out = tmp_path / "out"
    rs.materialize(split, raw, out)
    for part in ("train", "test"):
        dest = out / part
        seg = rehab24.read_segmentation(dest / "Segmentation.csv")
        assert sorted(seg) == sorted(split["recordings"][part])
        assert {r.person for r in seg.values()} == set(split[part])
        files = sorted(f.name for f in (dest / "Ex1").iterdir())
        assert len(files) == 6 * len(split["recordings"][part])  # 2 videos + 4 arrays each
        vid = split["recordings"][part][0]
        assert ((dest / "Ex1" / f"{vid}-c17-30fps.npy").read_bytes()
                == (raw / "Ex1" / f"{vid}-c17-30fps.npy").read_bytes())
        assert not (dest / "Ex2").exists()
        assert (dest / "joints_names.txt").read_text() == "Hips\nSpine\n"
        assert json.loads((dest / "split.json").read_text()) == split
        assert b"\r\n" not in (dest / "Segmentation.csv").read_bytes()
        clips = rehab24.clips(dest, seg, [1])
        assert not rehab24.missing_videos(clips)


def test_report_lists_each_part(tmp_path):
    raw = fake_release(tmp_path)
    split = rs.make_split(raw, 2, 3, seed=0)
    text = rs.report(split)
    assert f"| test | {', '.join(split['test'])} |" in text
    for i, fold in enumerate(split["folds"]):
        assert f"| train, fold {i} | {', '.join(fold)} |" in text
