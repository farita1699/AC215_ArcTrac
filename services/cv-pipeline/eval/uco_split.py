"""Subject-level train/test split of UCO's shoulder-flexion clips, stored in the team
bucket so that every training run, on any machine or on Vertex AI, uses the same data
(DVC stage uco-flexion-split; docs/cv/uco_split.md).

A volunteer's ten flexion videos (exercise 09, left arm, and 13, right arm; five
cameras each) and their annotations always stay together, so no person is both
trained on and tested on. The test subjects are held out for the final comparison
only. The training subjects are divided into `--folds` groups: cross-validation trains
on all but one group and validates on that one; a single run validates on fold 0.

Assignment is random (seeded) but stratified by annotation volume, so that no part
gets all the short or partly unannotated subjects: subjects sorted by their annotated
2-D frames are dealt in blocks, one subject per part per block. Subjects differ a lot
(about 2,500 to 23,600 annotated frames), and three lack some annotation files. Which
block is the short one (27 subjects do not divide evenly) is random as well. No model
output is used: the split cannot favour a model.

    uv run --locked --project services/cv-pipeline python services/cv-pipeline/eval/uco_split.py \\
        [--seed 0] [--test-subjects 6] [--folds 3]

Writes data/splits/uco_flexion.json and docs/cv/uco_split.md (git), and
data/processed/uco-flexion/{train,test}/ (DVC, pushed to the team bucket): the raw
release's layout (clips_mp4/<subject>/<exercise>/cam*.mp4, cam*_p2d.txt, p3d.txt) for
that part's subjects, their UCOPhyRehab++ repetition labels, and a copy of the split
file. DVC stores each file by content, so the copies cost no bucket space beyond the
folder listings. Settings: params.yaml `uco_split` (passed in by dvc.yaml). Do not
change them once a test result has been reported: a new split is a new test set."""

import argparse
import json
import random
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # services/cv-pipeline

import numpy as np

from eval import uco

REPO = Path(__file__).resolve().parents[3]
RAW = REPO / "data/raw/uco-phyrehab"
REPS = REPO / "data/raw/ucophyrehab2_data.jsonl"
SPLIT_FILE = REPO / "data/splits/uco_flexion.json"
OUT = REPO / "data/processed/uco-flexion"
REPORT = REPO / "docs/cv/uco_split.md"
FLEXION = tuple(sorted(e for e, (movement, _) in uco.EXERCISES.items() if movement == "flexion"))


def subject_stats(clips_root: Path, subject: str, exercises=FLEXION) -> dict:
    """Videos, videos with a 2-D annotation file, annotated 2-D frames (rows that
    parse, hand-labelled ones included) and clips with any 3-D row, for one subject."""
    videos = with_2d = rows_2d = clips_3d = 0
    for ex in exercises:
        folder = clips_root / subject / ex
        for cam in uco.CAMERAS:
            if not (folder / f"cam{cam}.mp4").is_file():
                continue
            videos += 1
            p2d = folder / f"cam{cam}_p2d.txt"
            if p2d.is_file():
                values, _ = uco.read_p2d(p2d)
                with_2d += 1
                rows_2d += int((~np.isnan(values).any(axis=(1, 2))).sum())
        p3d = folder / "p3d.txt"
        if p3d.is_file() and (~np.isnan(uco.read_p3d(p3d)).any(axis=(1, 2))).any():
            clips_3d += 1
    return {"videos": videos, "videos_with_2d": with_2d, "annotated_2d_frames": rows_2d,
            "clips_with_3d": clips_3d}


def capacities(n_subjects: int, n_test: int, n_folds: int) -> dict[str, int]:
    if not 0 < n_test < n_subjects or n_folds < 1 or n_subjects - n_test < n_folds:
        raise ValueError(f"cannot split {n_subjects} subjects into {n_test} test subjects "
                         f"and {n_folds} non-empty folds")
    rest = n_subjects - n_test
    caps = {"test": n_test}
    for i in range(n_folds):
        caps[f"fold{i}"] = rest // n_folds + (1 if i < rest % n_folds else 0)
    return caps


def assign(volume: dict[str, int], n_test: int, n_folds: int, seed: int) -> dict[str, list[str]]:
    """Subject -> part ("test", "fold0", ...), stratified by `volume` (see module doc).

    Subjects are sorted by volume (ties by number) and cut into blocks of one subject
    per part; the block sizes are shuffled, so the short block falls anywhere. Within
    a block each subject goes to a part not yet used in that block, choosing the part
    with the most room left (ties at random), so every part fills to its capacity."""
    caps = capacities(len(volume), n_test, n_folds)
    parts = list(caps)
    rng = random.Random(seed)
    order = sorted(volume, key=lambda s: (volume[s], int(s)))
    k = len(parts)
    sizes = [k] * (len(order) // k) + ([len(order) % k] if len(order) % k else [])
    rng.shuffle(sizes)
    out: dict[str, list[str]] = {p: [] for p in parts}
    start = 0
    for size in sizes:
        block = order[start:start + size]
        start += size
        rng.shuffle(block)
        used: set[str] = set()
        for s in block:
            open_parts = [p for p in parts if len(out[p]) < caps[p]]
            fresh = [p for p in open_parts if p not in used] or open_parts
            rng.shuffle(fresh)
            part = max(fresh, key=lambda p: caps[p] - len(out[p]))  # first maximum: random tie
            out[part].append(s)
            used.add(part)
    return {p: sorted(v, key=int) for p, v in out.items()}


def dvc_md5(pointer: Path) -> str | None:
    """md5 of a `dvc add` pointer, for provenance (None without the pointer file)."""
    if not pointer.is_file():
        return None
    m = re.search(r"md5:\s*(\S+)", pointer.read_text(encoding="utf-8"))
    return m.group(1) if m else None


def make_split(clips_root: Path, n_test: int, n_folds: int, seed: int) -> dict:
    missing = uco.missing_subjects(clips_root, "all")
    if missing:
        raise SystemExit(f"UCO subjects {missing} are not in {clips_root}: pull the whole "
                         "dataset first (dvc pull data/raw/uco-phyrehab.dvc)")
    stats = {s: subject_stats(clips_root, s) for s in uco.SUBJECTS}
    parts = assign({s: st["annotated_2d_frames"] for s, st in stats.items()}, n_test, n_folds, seed)
    part_of = {s: p for p, ss in parts.items() for s in ss}
    folds = [parts[f"fold{i}"] for i in range(n_folds)]
    return {
        "dataset": "UCO Physical Rehabilitation, shoulder flexion",
        "source": {"data/raw/uco-phyrehab.dvc": dvc_md5(clips_root.parent.parent / "uco-phyrehab.dvc"),
                   "data/raw/ucophyrehab2_data.jsonl.dvc":
                       dvc_md5(clips_root.parent.parent / "ucophyrehab2_data.jsonl.dvc")},
        "exercises": list(FLEXION),
        "cameras": list(uco.CAMERAS),
        "unit": "subject: all of a volunteer's flexion videos stay in one part",
        "method": "seeded random, stratified by annotated 2-D frames (eval/uco_split.py)",
        "seed": seed,
        "test": parts["test"],
        "train": sorted((s for f in folds for s in f), key=int),
        "folds": folds,
        "subjects": {s: {"part": part_of[s], **stats[s]} for s in uco.SUBJECTS},
    }


def part_totals(split: dict, subjects: list[str]) -> dict:
    keys = ("videos", "videos_with_2d", "annotated_2d_frames", "clips_with_3d")
    return {k: sum(split["subjects"][s][k] for s in subjects) for k in keys}


def report(split: dict) -> str:
    rows = [("test", split["test"])]
    rows += [(f"train, fold {i}", f) for i, f in enumerate(split["folds"])]
    rows += [("train, all folds", split["train"])]
    lines = [
        "# UCO flexion split (train / test)",
        "",
        ("Generated by `services/cv-pipeline/eval/uco_split.py` (DVC stage `uco-flexion-split`, "
         "settings in `params.yaml` `uco_split`); do not edit by hand."),
        "",
        (f"- Clips: UCO exercises {', '.join(split['exercises'])} (shoulder flexion, left and "
         f"right arm), cameras {', '.join(map(str, split['cameras']))}; "
         f"data/raw/uco-phyrehab.dvc md5 `{split['source']['data/raw/uco-phyrehab.dvc']}`"),
        (f"- Unit: the subject. {len(split['test'])} test subjects, {len(split['train'])} "
         f"training subjects in {len(split['folds'])} folds; seed {split['seed']}, "
         "stratified by annotated 2-D frames (no model output used)"),
        ("- Data: `data/processed/uco-flexion/train` and `.../test`, in the team bucket "
         "(`dvc pull data/processed/uco-flexion/train`); subject lists in "
         "`data/splits/uco_flexion.json`"),
        "",
        "| Part | Subjects | Videos | With 2-D annotation | Annotated 2-D frames | Clips with 3-D |",
        "|---|---|---|---|---|---|",
    ]
    for name, subjects in rows:
        t = part_totals(split, subjects)
        lines.append(f"| {name} | {', '.join(subjects)} | {t['videos']} | {t['videos_with_2d']} "
                     f"| {t['annotated_2d_frames']:,} | {t['clips_with_3d']} |")
    lines += [
        "",
        "How to use it:",
        "",
        ("- **Single training run**: train on folds 1 and 2, validate (early stopping, model "
         "choice) on fold 0."),
        ("- **Cross-validation**: train on all folds but one, validate on that one; repeat "
         "for each fold. Report the spread across folds, then train once on all training "
         "subjects for the final model."),
        ("- **Test set**: score the final model and its pretrained baseline on the test "
         "subjects only, once; never tune on them. A changed seed or size is a new test set."),
        ("- The movement-check thresholds (checks-0.2, `docs/cv/check_calibration.md`) were "
         "calibrated on all 27 subjects, test subjects included: a fine-tuned versus "
         "pretrained comparison on the test set is unaffected (both use the same "
         "thresholds), but false-alarm rates on these subjects are not independent of that "
         "calibration."),
        "",
    ]
    return "\n".join(lines)


def materialize(split: dict, clips_root: Path, reps: Path, out: Path) -> None:
    """Copy each part's clips into out/<part>/clips_mp4, with its repetition labels and
    the split file. Files are copied byte for byte, so DVC finds the same content
    hashes as in data/raw and stores nothing twice."""
    entries = [line for line in reps.read_text(encoding="utf-8").splitlines() if line.strip()]
    for part in ("train", "test"):
        dest = out / part
        if dest.exists():
            shutil.rmtree(dest)
        keep = set(split[part])
        for s in split[part]:
            for ex in split["exercises"]:
                shutil.copytree(clips_root / s / ex, dest / "clips_mp4" / s / ex)
        labels = [e for e in entries
                  if str(json.loads(e)["subject_id"]) in keep
                  and str(json.loads(e)["exercise_id"]).zfill(2) in split["exercises"]]
        write_text(dest / "ucophyrehab2_data.jsonl", "".join(f"{e}\n" for e in labels))
        write_text(dest / "split.json", json.dumps(split, indent=2) + "\n")


def write_text(path: Path, text: str) -> None:
    """LF on every OS, so the bytes (and DVC's hashes) match on Windows and macOS."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--test-subjects", type=int, default=6)
    p.add_argument("--folds", type=int, default=3)
    p.add_argument("--raw", type=Path, default=RAW)
    p.add_argument("--reps", type=Path, default=REPS)
    p.add_argument("--out", type=Path, default=OUT)
    p.add_argument("--split-file", type=Path, default=SPLIT_FILE)
    p.add_argument("--report", type=Path, default=REPORT)
    args = p.parse_args()

    split = make_split(args.raw / "clips_mp4", args.test_subjects, args.folds, args.seed)
    write_text(args.split_file, json.dumps(split, indent=2) + "\n")
    write_text(args.report, report(split))
    materialize(split, args.raw / "clips_mp4", args.reps, args.out)
    print(f"test {split['test']}; folds {split['folds']}", flush=True)
    for part in ("test", "train"):
        t = part_totals(split, split[part])
        print(f"{part}: {len(split[part])} subjects, {t['videos']} videos, "
              f"{t['annotated_2d_frames']:,} annotated 2-D frames -> {args.out / part}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
