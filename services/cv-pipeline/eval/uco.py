"""UCO Physical Rehabilitation for the pose-model evaluation: clip listing,
annotation parsers, frame alignment, repetition labels and the landmark cache.

Facts this module encodes (checked on the local copy; docs/DATA_VERSIONING.md):

- Annotation row i belongs to video frame i + LAG (5). Every camN_p2d.txt has
  exactly 5 fewer lines than its video: the authors dropped the first 5 frames.
- camN_p2d.txt rows are "x1 y1 x2 y2 x3 y3": pixels of the marked arm's shoulder,
  elbow and wrist. Rows written with decimals are projections of p3d.txt; rows of
  integers were labelled by hand (~5 px off the projection), so 2-D metrics skip them.
- p3d.txt rows are the same joints in metres with +y pointing DOWN (gravity); a line
  "0" means no 3-D for that row. The frame is MIRRORED (left-handed: det = -1 in
  every camera fit), so flip one axis before any cross product or signed rotation,
  e.g. a future external-rotation direction. Unsigned angles are unaffected.
- Files use CRLF (a few use LF) and end lines with a space.
- UCOPhyRehab++ repetition frames are video frame numbers (the first rep starts at 5).
- Videos are not mirrored: UCO's left arm is MediaPipe's left.
- Volunteers raise BOTH arms in 09/13 ("raise both arms straight as high as
  possible"); only the named arm is annotated. ArcTrac's patients exercise one arm."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple

import numpy as np

from app.angles import LANDMARKS
from app.pose import Frame, VideoPose

LAG = 5
FPS = 25.0  # every UCO video; uco_poses.py records the real value per file
CAMERAS = (0, 1, 2, 3, 4)
SUBJECTS = tuple(str(s) for s in range(27))  # the release's 27 volunteers (folders 0-26)
JOINTS = ("shoulder", "elbow", "wrist")
# exercise folder -> (movement, marked arm). External rotation (11/15) is a signed
# rotation: mind the mirrored p3d frame (module docstring) when one is computed.
EXERCISES = {
    "09": ("flexion", "left"),
    "11": ("external_rotation", "left"),
    "13": ("flexion", "right"),
    "15": ("external_rotation", "right"),
}
# Camera roles for flexion, from camera matrices fitted to p3d vs the projected 2-D
# rows (docs/DATA_VERSIONING.md). Cams 0-2 share one horizontal angle (15 / 180 /
# 100 cm high) and face the exercised arm about 80° from the subject's forward
# direction: the near-profile (side-on) views that ArcTrac asks patients to film
# flexion from, and the cameras most square-on to the elbow and wrist paths. Cam3
# and cam4 stand ~45° either side of them: one front-oblique (~35° from forward),
# one rear-oblique (~125°, filming the subject from behind); they swap with the
# arm. The shoulder->elbow segment (UCO's shoulder marker and MediaPipe's shoulder
# alike) sweeps a plane ~20° off the elbow path, so for that segment alone the
# rear-oblique camera is the most square-on; the earlier "square-on" label came
# from that segment, not from the movement.
FRONT_OBLIQUE = {"09": 3, "13": 4}
REAR_OBLIQUE = {"09": 4, "13": 3}
VIEWS = ("profile", "front-oblique", "rear-oblique")


class Rep(NamedTuple):
    """One UCOPhyRehab++ repetition, in video frame numbers (inclusive)."""

    init_frame: int
    final_frame: int
    score: float


def view(exercise: str, camera: int) -> str:
    """profile (cams 0-2) / front-oblique / rear-oblique for flexion clips, "" otherwise."""
    if exercise not in FRONT_OBLIQUE:
        return ""
    if camera == FRONT_OBLIQUE[exercise]:
        return "front-oblique"
    return "rear-oblique" if camera == REAR_OBLIQUE[exercise] else "profile"


def other_side(side: str) -> str:
    return "right" if side == "left" else "left"


def arm_landmarks(side: str) -> list[int]:
    """MediaPipe indices of the shoulder, elbow and wrist that UCO marks on `side`."""
    return [LANDMARKS[side][j] for j in JOINTS]


@dataclass(frozen=True)
class Clip:
    """One camera's view of one subject doing one exercise."""

    root: Path  # .../uco-phyrehab/clips_mp4
    subject: str
    exercise: str
    camera: int

    @property
    def movement(self) -> str:
        return EXERCISES[self.exercise][0]

    @property
    def side(self) -> str:
        return EXERCISES[self.exercise][1]

    @property
    def view(self) -> str:
        return view(self.exercise, self.camera)

    @property
    def folder(self) -> Path:
        return self.root / self.subject / self.exercise

    @property
    def video(self) -> Path:
        return self.folder / f"cam{self.camera}.mp4"

    @property
    def p2d(self) -> Path:
        return self.folder / f"cam{self.camera}_p2d.txt"

    @property
    def p3d(self) -> Path:
        return self.folder / "p3d.txt"

    @property
    def name(self) -> str:
        return f"{self.exercise}_{self.subject}_cam{self.camera}"


def subjects_in(root: Path) -> list[str]:
    return sorted((p.name for p in root.iterdir() if p.is_dir() and p.name.isdigit()), key=int)


def missing_subjects(root: Path, subjects) -> list[str]:
    """Subject folders a selection asks for that are not on disk. "all" means the
    release's 27 subjects, not whatever a partial pull left: a partial copy must not
    be scored (or re-versioned by dvc repro) as if it were the whole dataset."""
    wanted = SUBJECTS if subjects in (None, "all") else sorted({str(s) for s in subjects}, key=int)
    return [s for s in wanted if not (root / s).is_dir()]


def normalize(exercises, subjects, cameras, root: Path) -> tuple[list[str], list[str], list[int]]:
    """Params/CLI values -> sorted exercise folders, subject folders, camera numbers.
    `subjects` may be "all"; exercises may arrive as ints from YAML (9 -> "09")."""
    ex = sorted({str(e).zfill(2) for e in exercises})
    unknown = [e for e in ex if e not in EXERCISES]
    if unknown:
        raise ValueError(f"unknown exercise(s) {unknown}; the UCO shoulder folders are "
                         f"{sorted(EXERCISES)}")
    if subjects in (None, "all"):
        subj = subjects_in(root)
    else:
        subj = sorted({str(s) for s in subjects}, key=int)
    cams = sorted({int(c) for c in cameras})
    return ex, subj, cams


def clips(root: Path, exercises, subjects="all", cameras=CAMERAS) -> list[Clip]:
    """Every selected clip whose video exists, sorted by exercise, subject, camera.
    Annotation files may be missing (check Clip.p2d / Clip.p3d)."""
    ex, subj, cams = normalize(exercises, subjects, cameras, root)
    out = [Clip(root, s, e, c) for e in ex for s in subj for c in cams]
    return [c for c in out if c.video.is_file()]


def read_p2d(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """(rows, 3, 2) pixels of shoulder, elbow, wrist, and a mask of hand-labelled
    rows (every value an integer). Malformed rows become NaN so rows stay aligned."""
    values, hand = [], []
    with open(path, encoding="ascii") as f:  # universal newlines: CRLF and LF
        for line in f:
            tokens = line.split()
            if len(tokens) != 6:
                values.append([np.nan] * 6)
                hand.append(False)
                continue
            values.append([float(t) for t in tokens])
            hand.append(all("." not in t for t in tokens))
    return np.array(values, dtype=float).reshape(-1, 3, 2), np.array(hand, dtype=bool)


def read_p3d(path: Path) -> np.ndarray:
    """(rows, 3, 3) metres of shoulder, elbow, wrist (+y down); NaN where the
    line is "0" (no 3-D for that row). The frame is mirrored (left-handed): flip
    one axis before a cross product or a signed rotation angle."""
    rows = []
    with open(path, encoding="ascii") as f:
        for line in f:
            tokens = line.split()
            rows.append([float(t) for t in tokens] if len(tokens) == 9 else [np.nan] * 9)
    return np.array(rows, dtype=float).reshape(-1, 3, 3)


def annotation_rows(frames: np.ndarray, n_rows: int, lag: int = LAG) -> np.ndarray:
    """Annotation row of each video frame index, -1 where there is none: the first
    `lag` frames, and frames past the end of a file (cameras differ by a frame)."""
    rows = np.asarray(frames, dtype=int) - lag
    return np.where((rows >= 0) & (rows < n_rows), rows, -1)


def at_frames(values: np.ndarray, frames: np.ndarray, lag: int = LAG) -> np.ndarray:
    """values[annotation row of each frame], NaN where a frame has no row."""
    rows = annotation_rows(frames, len(values), lag)
    out = np.full((len(rows),) + values.shape[1:], np.nan)
    ok = rows >= 0
    out[ok] = values[rows[ok]]
    return out


def subject_list(spec) -> list[str]:
    """[0, 1, 2], "0-11" or "0,1,5" -> subject folder names."""
    if isinstance(spec, str):
        if "-" in spec:
            first, last = (int(x) for x in spec.split("-"))
            return [str(s) for s in range(first, last + 1)]
        return [s.strip() for s in spec.split(",") if s.strip()]
    return [str(s) for s in spec]


def finetune_subjects(finetune: dict, repo: Path) -> dict:
    """The fine-tuning subjects from params `uco.finetune`: {train, val, test (never
    trained or validated on; None without a split file), data (the clips_mp4 folder to
    train from), split (the split file's path or None)}. With `split` (the team's
    subject-level split, data/splits/uco_flexion.json, docs/cv/uco_split.md) it
    validates on fold `val_fold` and trains on the other folds, reading the split's own
    train folder, so the test subjects' videos are not even on the training machine.
    Without it, `train_subjects` and `val_subjects` are subject lists."""
    if finetune.get("split"):
        path = repo / finetune["split"]
        split = json.loads(path.read_text(encoding="utf-8"))
        folds = [[str(s) for s in fold] for fold in split["folds"]]
        k = int(finetune.get("val_fold", 0))
        if not 0 <= k < len(folds):
            raise ValueError(f"val_fold {k} is not a fold of {path} ({len(folds)} folds)")
        train = [s for i, fold in enumerate(folds) if i != k for s in fold]
        return {"train": sorted(train, key=int), "val": sorted(folds[k], key=int),
                "test": sorted((str(s) for s in split["test"]), key=int),
                "data": repo / "data/processed/uco-flexion/train/clips_mp4",
                "split": finetune["split"]}
    return {"train": subject_list(finetune["train_subjects"]),
            "val": subject_list(finetune["val_subjects"]), "test": None,
            "data": repo / "data/raw/uco-phyrehab/clips_mp4", "split": None}


def sample_step(fps: float, target_fps: float) -> int:
    """Frame step of app.pose.extract (same expression): 2 for 25 fps at 15 fps."""
    return max(1, round(fps / target_fps))


def frame_index(t_ms, fps: float) -> np.ndarray:
    """Video frame index of each sampled frame. pose.extract stamps frame i with
    int(i * 1000 / fps); rounding back is exact while frames are > 1 ms apart."""
    return np.rint(np.asarray(t_ms, dtype=float) * fps / 1000).astype(int)


def read_reps(path: Path) -> dict[tuple[str, str], list[Rep]]:
    """UCOPhyRehab++ repetitions per (subject, exercise), sorted by start frame
    (the file lists them in no particular order)."""
    out = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            entry = json.loads(line)
            reps = sorted(Rep(int(r["init_frame"]), int(r["final_frame"]), float(r["score"]))
                          for r in entry["scores"])
            out[(str(entry["subject_id"]), str(entry["exercise_id"]).zfill(2))] = reps
    return out


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(1 << 20):
            digest.update(block)
    return digest.hexdigest()


# ---- landmark cache (uco_poses.py writes, uco_eval.py reads) -----------------

def pose_file(poses_dir: Path, model: str, clip: Clip) -> Path:
    return poses_dir / model / f"{clip.name}.npz"


def save_pose(path: Path, video: VideoPose, seconds: float, stamp: dict[str, str]) -> None:
    """One video's landmarks: video frame index per sampled frame, image (n, 33, 3)
    px + visibility and world (n, 33, 3) metres with NaN rows where no person was
    found, plus fps, size, extraction seconds and `stamp` (model hash, versions).
    Written to a temporary name first so an interrupted run leaves no partial file."""
    n = len(video.frames)
    image = np.full((n, 33, 3), np.nan)
    world = np.full((n, 33, 3), np.nan)
    for k, f in enumerate(video.frames):
        if f.image is not None:
            image[k] = f.image
        if f.world is not None:
            world[k] = f.world
    t_ms = np.array([f.t_ms for f in video.frames], dtype=np.int64)
    tmp = path.with_name(path.stem + ".partial.npz")
    np.savez_compressed(
        tmp, t_ms=t_ms, frame=frame_index(t_ms, video.fps), image=image, world=world,
        fps=video.fps, width=video.width, height=video.height, seconds=seconds,
        **{k: np.str_(v) for k, v in stamp.items()},
    )
    tmp.replace(path)


def load_pose(path: Path, keys: tuple[str, ...] | None = None) -> dict:
    """Arrays of one cache file; scalars and stamps as Python values."""
    out = {}
    with np.load(path) as d:
        for k in keys or d.files:
            v = d[k]  # each access decompresses, so read once
            out[k] = v if v.ndim else v.item()
    return out


def video_pose(cache: dict) -> VideoPose:
    """The cached landmarks as the VideoPose app/pose.extract returned."""
    video = VideoPose(fps=float(cache["fps"]), width=int(cache["width"]),
                      height=int(cache["height"]))
    for t, image, world in zip(cache["t_ms"], cache["image"], cache["world"], strict=True):
        person = not np.isnan(image).all()
        video.frames.append(Frame(t_ms=int(t), image=image if person else None,
                                  world=world if person else None))
    return video
