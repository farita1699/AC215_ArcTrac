"""Subject-level UCO flexion split (synthetic release tree; no UCO data)."""

import json
import statistics

import pytest

from eval import uco
from eval import uco_split as us


def fake_release(root, rows_of=lambda s: int(s) + 1, reps=True):
    """A tiny release: every subject, both flexion exercises and one external-rotation
    clip, one camera each; subject s has rows_of(s) 2-D rows per flexion clip."""
    clips = root / "uco-phyrehab" / "clips_mp4"
    for s in uco.SUBJECTS:
        for ex in ("09", "11", "13"):
            folder = clips / s / ex
            folder.mkdir(parents=True)
            (folder / "cam0.mp4").write_bytes(f"video {s} {ex}".encode())
            (folder / "cam0_p2d.txt").write_text("1.5 2.5 3.5 4.5 5.5 6.5 \r\n" * rows_of(s))
            (folder / "p3d.txt").write_text("0\n0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 0.9\n")
    labels = root / "ucophyrehab2_data.jsonl"
    if reps:
        labels.write_text("".join(
            json.dumps({"subject_id": int(s), "exercise_id": int(ex),
                        "scores": [{"init_frame": 5, "final_frame": 40, "score": 1.0}]}) + "\n"
            for s in uco.SUBJECTS for ex in ("09", "11", "13")))
    return clips, labels


def test_capacities_fill_the_folds_evenly():
    assert us.capacities(27, 6, 3) == {"test": 6, "fold0": 7, "fold1": 7, "fold2": 7}
    assert us.capacities(27, 5, 5) == {"test": 5, "fold0": 5, "fold1": 5, "fold2": 4,
                                       "fold3": 4, "fold4": 4}
    with pytest.raises(ValueError):
        us.capacities(27, 0, 3)
    with pytest.raises(ValueError):
        us.capacities(5, 4, 3)


def test_assign_puts_every_subject_in_exactly_one_part():
    volume = {s: int(s) * 100 for s in uco.SUBJECTS}
    parts = us.assign(volume, 6, 3, seed=0)
    assert {p: len(v) for p, v in parts.items()} == us.capacities(27, 6, 3)
    every = [s for v in parts.values() for s in v]
    assert sorted(every, key=int) == list(uco.SUBJECTS)


def test_assign_is_reproducible_and_depends_on_the_seed():
    volume = {s: (int(s) * 37) % 11 for s in uco.SUBJECTS}  # ties on purpose
    assert us.assign(volume, 6, 3, seed=0) == us.assign(dict(reversed(volume.items())), 6, 3, 0)
    assert us.assign(volume, 6, 3, seed=0) != us.assign(volume, 6, 3, seed=1)


def test_assign_spreads_every_part_over_the_volume_range():
    # Stratified: each part takes one subject per block of four, so its mean volume
    # rank stays near the middle (13); an unstratified draw of 6 can land near 2.5.
    volume = {s: int(s) for s in uco.SUBJECTS}
    for seed in range(100):
        parts = us.assign(volume, 6, 3, seed)
        for subjects in parts.values():
            assert 9 <= statistics.mean(int(s) for s in subjects) <= 17, (seed, parts)


def test_subject_stats_counts_annotated_rows_and_3d_clips(tmp_path):
    folder = tmp_path / "7" / "09"
    folder.mkdir(parents=True)
    (folder / "cam0.mp4").write_bytes(b"x")
    (folder / "cam1.mp4").write_bytes(b"x")  # no annotation file
    (folder / "cam0_p2d.txt").write_text("1 2 3 4 5 6\n1.5 2 3 4 5 6\nbad row\n")
    (folder / "p3d.txt").write_text("0\n")  # no 3-D row at all
    stats = us.subject_stats(tmp_path, "7")
    assert stats == {"videos": 2, "videos_with_2d": 1, "annotated_2d_frames": 2,
                     "clips_with_3d": 0}


def test_make_split_refuses_a_partial_pull(tmp_path):
    clips, _ = fake_release(tmp_path)
    for p in (clips / "26").rglob("*"):
        if p.is_file():
            p.unlink()
    for p in sorted((clips / "26").rglob("*"), reverse=True):
        p.rmdir()
    (clips / "26").rmdir()
    with pytest.raises(SystemExit, match="26"):
        us.make_split(clips, 6, 3, 0)


def test_make_split_records_parts_folds_and_stats(tmp_path):
    clips, _ = fake_release(tmp_path)
    split = us.make_split(clips, 6, 3, seed=0)
    assert split["exercises"] == ["09", "13"]
    assert len(split["test"]) == 6 and len(split["folds"]) == 3
    assert sorted(split["test"] + split["train"], key=int) == list(uco.SUBJECTS)
    assert split["train"] == sorted((s for f in split["folds"] for s in f), key=int)
    s0 = split["subjects"]["0"]  # 1 row in each of its two flexion clips; 09 and 13 only
    assert (s0["videos"], s0["annotated_2d_frames"], s0["clips_with_3d"]) == (2, 2, 2)
    assert {s["part"] for s in split["subjects"].values()} == {"test", "fold0", "fold1", "fold2"}


def test_materialize_copies_each_part_with_its_labels(tmp_path):
    clips, labels = fake_release(tmp_path)
    split = us.make_split(clips, 6, 3, seed=0)
    out = tmp_path / "out"
    us.materialize(split, clips, labels, out)
    for part in ("train", "test"):
        dest = out / part
        assert sorted((p.name for p in (dest / "clips_mp4").iterdir()), key=int) == split[part]
        s = split[part][0]
        assert sorted(p.name for p in (dest / "clips_mp4" / s).iterdir()) == ["09", "13"]
        copied = dest / "clips_mp4" / s / "09" / "cam0_p2d.txt"
        assert copied.read_bytes() == (clips / s / "09" / "cam0_p2d.txt").read_bytes()
        kept = [json.loads(line) for line in (dest / "ucophyrehab2_data.jsonl").read_text().splitlines()]
        assert {str(e["subject_id"]) for e in kept} == set(split[part])
        assert {e["exercise_id"] for e in kept} == {9, 13}
        assert json.loads((dest / "split.json").read_text()) == split
        assert b"\r\n" not in (dest / "split.json").read_bytes()


def test_materialize_replaces_a_stale_part(tmp_path):
    clips, labels = fake_release(tmp_path)
    split = us.make_split(clips, 6, 3, seed=0)
    stale = tmp_path / "out" / "test" / "clips_mp4" / "99"
    stale.mkdir(parents=True)
    us.materialize(split, clips, labels, tmp_path / "out")
    assert not stale.exists()


def test_report_lists_each_part(tmp_path):
    clips, _ = fake_release(tmp_path)
    split = us.make_split(clips, 6, 3, seed=0)
    text = us.report(split)
    assert f"| test | {', '.join(split['test'])} | 12 |" in text
    for i, fold in enumerate(split["folds"]):
        assert f"| train, fold {i} | {', '.join(fold)} |" in text
