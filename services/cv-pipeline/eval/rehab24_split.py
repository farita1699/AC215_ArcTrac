"""Subject-level train/test split of REHAB24-6 arm abduction (exercise 1), stored in
the team bucket so that every training run uses the same data (DVC stage
rehab24-abduction-split; docs/cv/rehab24_split.md). The abduction counterpart of
uco_split.py, and dealt the same way (uco_split.assign).

A volunteer's recordings (one or more per person, each filmed by Camera17 and Camera18
at once) and their labels always stay together, so no person is both trained on and
tested on. The test subjects are held out for the final comparison only; the training
subjects are divided into `--folds` groups for cross-validation (a single run validates
on fold 0). Assignment is seeded and stratified by annotated 2-D frames (frames of the
30 fps skeleton projection, both cameras); no model output is used.

    uv run --locked --project services/cv-pipeline python services/cv-pipeline/eval/rehab24_split.py \\
        [--seed 0] [--test-subjects 2] [--folds 3]

Writes data/splits/rehab24_abduction.json and docs/cv/rehab24_split.md (git), and
data/processed/rehab24-abduction/{train,test}/ (DVC, pushed to the team bucket): the
raw release's layout for that part's recordings (Ex1/<video_id>-*: both videos, the
2-D and 3-D joint arrays), Segmentation.csv cut to those recordings, joints_names.txt,
and a copy of the split file, so eval/rehab24.py reads a part as it reads the release.
DVC stores files by content, so the copies cost no bucket space beyond the folder
listings. REHAB24-6 is CC BY-NC 4.0: whatever is trained on it stays non-commercial.
Settings: params.yaml `rehab24_split` (passed in by dvc.yaml). Do not change them once a
test result has been reported: a new split is a new test set."""

import argparse
import csv
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # services/cv-pipeline

import numpy as np

from eval import rehab24
from eval.uco_split import assign, dvc_md5, write_text

REPO = Path(__file__).resolve().parents[3]
RAW = REPO / "data/raw/rehab24-6"
SPLIT_FILE = REPO / "data/splits/rehab24_abduction.json"
OUT = REPO / "data/processed/rehab24-abduction"
REPORT = REPO / "docs/cv/rehab24_split.md"
EXERCISE = 1  # arm abduction, right arm (rehab24.EXERCISES)


def recordings(raw: Path) -> list[rehab24.Recording]:
    seg = rehab24.read_segmentation(raw / "Segmentation.csv")
    return sorted((r for r in seg.values() if r.exercise == EXERCISE),
                  key=lambda r: (int(r.person), r.video_id))


def orientations(raw: Path) -> dict[str, list[str]]:
    """Person -> every orientation towards Camera17 among their abduction repetitions. It
    can change within a recording (rehab24.Recording keeps the first rep's)."""
    out: dict[str, set[str]] = {}
    with open(raw / "Segmentation.csv", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f, delimiter=";"):
            if int(row["exercise_id"]) == EXERCISE:
                out.setdefault(row["person_id"], set()).add(row["cam17_orientation"].strip())
    return {p: sorted(v) for p, v in out.items()}


def subject_stats(raw: Path, recs: list[rehab24.Recording], orients: list[str]) -> dict:
    """Per person: recordings, videos on disk, annotated 2-D frames (rows of both
    cameras' 30 fps projections), repetitions by label, orientations towards Camera17."""
    videos = frames = 0
    for rec in recs:
        for cam in rehab24.CAMERAS:
            clip = rehab24.Clip(raw, rec, cam)
            if clip.video.is_file():
                videos += 1
            if clip.p2d.is_file():
                frames += int(np.load(clip.p2d, mmap_mode="r").shape[0])
    reps = [rep for rec in recs for rep in rec.reps]
    return {
        "recordings": [r.video_id for r in recs],
        "videos": videos,
        "annotated_2d_frames": frames,
        "reps": len(reps),
        "correct_reps": sum(r.correct for r in reps),
        "incorrect_reps": sum(not r.correct for r in reps),
        "orientations": orients,
    }


def make_split(raw: Path, n_test: int, n_folds: int, seed: int) -> dict:
    recs = recordings(raw)
    missing = rehab24.missing_videos([rehab24.Clip(raw, r, c) for r in recs
                                      for c in rehab24.CAMERAS])
    if missing:
        raise SystemExit(f"{len(missing)} REHAB24-6 abduction videos are not on disk (e.g. "
                         f"{missing[0]}): pull the whole dataset first "
                         "(dvc pull data/raw/rehab24-6.dvc)")
    by_person: dict[str, list[rehab24.Recording]] = {}
    for r in recs:
        by_person.setdefault(r.person, []).append(r)
    people = sorted(by_person, key=int)
    orients = orientations(raw)
    stats = {p: subject_stats(raw, by_person[p], orients.get(p, [])) for p in people}
    parts = assign({p: stats[p]["annotated_2d_frames"] for p in people}, n_test, n_folds, seed)
    part_of = {p: part for part, ps in parts.items() for p in ps}
    folds = [parts[f"fold{i}"] for i in range(n_folds)]
    train = sorted((p for f in folds for p in f), key=int)
    return {
        "dataset": "REHAB24-6, exercise 1: arm abduction (right arm)",
        "licence": "CC BY-NC 4.0 (Zenodo 10.5281/zenodo.13305826)",
        "source": {"data/raw/rehab24-6.dvc": dvc_md5(raw.parent / "rehab24-6.dvc")},
        "exercise": EXERCISE,
        "cameras": list(rehab24.CAMERAS),
        "unit": "subject: all of a volunteer's recordings stay in one part",
        "method": "seeded random, stratified by annotated 2-D frames "
                  "(eval/rehab24_split.py with uco_split.assign)",
        "seed": seed,
        "test": parts["test"],
        "train": train,
        "folds": folds,
        "recordings": {"test": [v for p in parts["test"] for v in stats[p]["recordings"]],
                       "train": [v for p in train for v in stats[p]["recordings"]]},
        "subjects": {p: {"part": part_of[p], **stats[p]} for p in people},
    }


def part_totals(split: dict, subjects: list[str]) -> dict:
    s = [split["subjects"][p] for p in subjects]
    return {"recordings": sum(len(x["recordings"]) for x in s),
            "videos": sum(x["videos"] for x in s),
            "annotated_2d_frames": sum(x["annotated_2d_frames"] for x in s),
            "reps": sum(x["reps"] for x in s),
            "correct_reps": sum(x["correct_reps"] for x in s),
            "incorrect_reps": sum(x["incorrect_reps"] for x in s),
            "orientations": sorted({o for x in s for o in x["orientations"]})}


def report(split: dict) -> str:
    rows = [("test", split["test"])]
    rows += [(f"train, fold {i}", f) for i, f in enumerate(split["folds"])]
    rows += [("train, all folds", split["train"])]
    lines = [
        "# REHAB24-6 abduction split (train / test)",
        "",
        ("Generated by `services/cv-pipeline/eval/rehab24_split.py` (DVC stage "
         "`rehab24-abduction-split`, settings in `params.yaml` `rehab24_split`); do not edit "
         "by hand."),
        "",
        (f"- Recordings: REHAB24-6 exercise 1, arm abduction (right arm), Camera17 and "
         f"Camera18; {split['licence']}; data/raw/rehab24-6.dvc md5 "
         f"`{split['source']['data/raw/rehab24-6.dvc']}`"),
        (f"- Unit: the subject (person_id). {len(split['test'])} test subjects, "
         f"{len(split['train'])} training subjects in {len(split['folds'])} folds; seed "
         f"{split['seed']}, stratified by annotated 2-D frames (no model output used)"),
        ("- Data: `data/processed/rehab24-abduction/train` and `.../test`, in the team bucket "
         "(`dvc pull data/processed/rehab24-abduction/train`); subject and recording lists "
         "in `data/splits/rehab24_abduction.json`"),
        "",
        ("| Part | Subjects | Recordings | Videos | Annotated 2-D frames | Repetitions "
         "(correct / incorrect) | Orientation to Camera17 |"),
        "|---|---|---|---|---|---|---|",
    ]
    for name, subjects in rows:
        t = part_totals(split, subjects)
        lines.append(f"| {name} | {', '.join(subjects)} | {t['recordings']} | {t['videos']} "
                     f"| {t['annotated_2d_frames']:,} | {t['reps']} ({t['correct_reps']} / "
                     f"{t['incorrect_reps']}) | {', '.join(t['orientations'])} |")
    lines += [
        "",
        "How to use it:",
        "",
        ("- **Single training run**: train on folds 1 and 2, validate (early stopping, model "
         "choice) on fold 0."),
        ("- **Cross-validation**: train on all folds but one, validate on that one; repeat "
         "for each fold. With this few subjects, report every fold, not just the mean; "
         "`folds` equal to the number of training subjects gives leave-one-subject-out."),
        ("- **Test set**: score the final model and its pretrained baseline on the test "
         "subjects only, once; never tune on them. A changed seed or size is a new test set."),
        ("- Every recording has correct and deliberately incorrect repetitions, so each part "
         "has both; the labels say whether a repetition is wrong, not what is wrong."),
        "",
    ]
    return "\n".join(lines)


def materialize(split: dict, raw: Path, out: Path) -> None:
    """Copy each part's recordings (every Ex1/<video_id>-* file) into out/<part>/Ex1, with
    Segmentation.csv cut to those recordings, joints_names.txt and the split file."""
    lines = (raw / "Segmentation.csv").read_text(encoding="utf-8").splitlines()
    header = lines[0]
    col = next(csv.reader([header], delimiter=";")).index("video_id")
    folder = f"Ex{split['exercise']}"
    for part in ("train", "test"):
        dest = out / part
        if dest.exists():
            shutil.rmtree(dest)
        keep = set(split["recordings"][part])
        (dest / folder).mkdir(parents=True)
        for video_id in split["recordings"][part]:
            files = sorted((raw / folder).glob(f"{video_id}-*"))
            if not files:
                raise SystemExit(f"no files for recording {video_id} in {raw / folder}")
            for f in files:
                shutil.copyfile(f, dest / folder / f.name)
        rows = [line for line in lines[1:]
                if line.strip() and next(csv.reader([line], delimiter=";"))[col] in keep]
        write_text(dest / "Segmentation.csv", "\n".join([header, *rows]) + "\n")
        shutil.copyfile(raw / "joints_names.txt", dest / "joints_names.txt")
        write_text(dest / "split.json", json.dumps(split, indent=2) + "\n")


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--test-subjects", type=int, default=2)
    p.add_argument("--folds", type=int, default=3)
    p.add_argument("--raw", type=Path, default=RAW)
    p.add_argument("--out", type=Path, default=OUT)
    p.add_argument("--split-file", type=Path, default=SPLIT_FILE)
    p.add_argument("--report", type=Path, default=REPORT)
    args = p.parse_args()

    split = make_split(args.raw, args.test_subjects, args.folds, args.seed)
    write_text(args.split_file, json.dumps(split, indent=2) + "\n")
    write_text(args.report, report(split))
    materialize(split, args.raw, args.out)
    print(f"test {split['test']}; folds {split['folds']}", flush=True)
    for part in ("test", "train"):
        t = part_totals(split, split[part])
        print(f"{part}: {len(split[part])} subjects, {t['recordings']} recordings, "
              f"{t['videos']} videos, {t['annotated_2d_frames']:,} annotated 2-D frames, "
              f"{t['reps']} reps ({t['correct_reps']} correct) -> {args.out / part}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
