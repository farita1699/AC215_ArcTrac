"""REHAB24-6 for the pose-model evaluation: recording listing, segmentation labels,
joint arrays and frame alignment. The landmark cache is shared with the UCO
evaluation (uco.save_pose / load_pose / video_pose).

REHAB24-6 (Černek, Sedmidubský, Budíková; SISAP 2024; Zenodo 10.5281/zenodo.13305826,
CC BY-NC 4.0): 10 volunteers, 6 exercises, two synchronised RGB cameras and a full-body
motion-capture skeleton. Exercise 1, arm abduction ("sideways raising of the
straightened right arm"), is the one ArcTrac prescribes; the others are not shoulder
exercises. A physiotherapist asked for at least five correct and five deliberately
incorrect repetitions per recording and labelled each one, so every repetition has a
correctness label (Segmentation.csv). Facts this module encodes (checked on the local
copy; docs/DATA_VERSIONING.md):

- Layout: Ex<n>/<video_id>-Camera17-30fps.mp4 (landscape 1920x1080),
  <video_id>-Camera18-30fps-transposed.mp4 (stored portrait, 1080x1920),
  <video_id>-30fps.npy (3-D joints, (frames, 26, 4): x y z + a constant 1),
  <video_id>-c17-30fps.npy / -c18-30fps.npy (2-D joints, (frames, 26, 2), pixels in
  that camera's stored frame, so Camera18's in the portrait frame). The 120 fps
  arrays are not used: ArcTrac samples the 30 fps video.
- Row i of every array is video frame i: no lag (each video has as many frames as its
  arrays, or one fewer). Joint order: joints_names.txt (BVH names: RightArm is the
  shoulder joint, RightForeArm the elbow, RightHand the wrist, RightUpLeg the hip).
- 3-D units are metres, +y UP (the floor is y = 0); unsigned angles do not care.
- Segmentation.csv (semicolon-separated): one row per repetition with first/last video
  frame, correctness (1/0), the person's orientation towards Camera17 (front,
  half-profile, profile); Camera18 stands orthogonally, so front -> side,
  half-profile -> half-profile, profile -> front.
- The 2-D joints are projections of the skeleton, present on every frame whether or
  not the joint is visible to that camera.
"""

import csv
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple

import numpy as np

FPS = 30.0  # every REHAB24-6 video; rehab24_poses.py records the real value per file
CAMERAS = (17, 18)
EXERCISES = {1: "abduction", 2: "arm_vw", 3: "push_ups", 4: "leg_abduction", 5: "leg_lunge",
             6: "squats"}
ELEVATION = {1}  # exercises ArcTrac measures (arm elevation)
# Skeleton joint indices (joints_names.txt) of what ArcTrac's angle uses, per arm.
JOINTS = {
    "right": {"shoulder": 12, "elbow": 13, "wrist": 14, "hip": 21},
    "left": {"shoulder": 7, "elbow": 8, "wrist": 9, "hip": 16},
}
JOINT_NAMES = ("shoulder", "elbow", "wrist", "hip")
# The person's orientation towards each camera -> ArcTrac's camera_view vocabulary
# (app/movement.camera_view: front / side / oblique).
VIEW17 = {"front": "front", "half-profile": "oblique", "profile": "side"}
VIEW18 = {"front": "side", "half-profile": "oblique", "profile": "front"}
VIEWS = ("front", "oblique", "side")


class Rep(NamedTuple):
    """One labelled repetition, in video frame numbers (inclusive). The field names
    init_frame / final_frame match uco.Rep so metrics.rep_tops works on both."""

    number: int
    init_frame: int
    final_frame: int
    correct: bool
    mocap_erroneous: bool


@dataclass(frozen=True)
class Recording:
    """One video_id: a person doing one exercise, filmed by both cameras at once."""

    video_id: str
    exercise: int
    person: str
    side: str  # exercising arm for the arm exercises ("right" / "left"), else ""
    orientation17: str  # front / half-profile / profile, towards Camera17
    lights_on: bool
    extra_person: dict[int, int]  # camera -> 0..3 (Segmentation.txt)
    reps: tuple[Rep, ...]

    def view(self, camera: int) -> str:
        return (VIEW17 if camera == 17 else VIEW18).get(self.orientation17, "")


@dataclass(frozen=True)
class Clip:
    """One camera's video of one recording."""

    root: Path  # .../rehab24-6
    rec: Recording
    camera: int

    @property
    def video_id(self) -> str:
        return self.rec.video_id

    @property
    def exercise(self) -> int:
        return self.rec.exercise

    @property
    def movement(self) -> str:
        return EXERCISES[self.rec.exercise]

    @property
    def side(self) -> str:
        return self.rec.side

    @property
    def subject(self) -> str:
        return self.rec.person

    @property
    def view(self) -> str:
        return self.rec.view(self.camera)

    @property
    def folder(self) -> Path:
        return self.root / f"Ex{self.rec.exercise}"

    @property
    def video(self) -> Path:
        suffix = "Camera17-30fps.mp4" if self.camera == 17 else "Camera18-30fps-transposed.mp4"
        return self.folder / f"{self.video_id}-{suffix}"

    @property
    def p2d(self) -> Path:
        return self.folder / f"{self.video_id}-c{self.camera}-30fps.npy"

    @property
    def p3d(self) -> Path:
        return self.folder / f"{self.video_id}-30fps.npy"

    @property
    def name(self) -> str:
        return f"{self.video_id}_cam{self.camera}"


def _bool(text: str) -> bool:
    return text.strip() == "1"


def read_segmentation(path: Path) -> dict[str, Recording]:
    """Segmentation.csv -> recordings by video_id, repetitions sorted by start frame."""
    rows: dict[str, list[dict]] = {}
    with open(path, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f, delimiter=";"):
            rows.setdefault(row["video_id"], []).append(row)
    out = {}
    for video_id, rs in rows.items():
        rs.sort(key=lambda r: int(r["first_frame"]))
        first = rs[0]
        subtype = first.get("exercise_subtype", "").strip().lower()
        side = subtype.split()[0] if subtype.endswith("arm") else ""
        reps = tuple(Rep(int(r["repetition_number"]), int(r["first_frame"]),
                         int(r["last_frame"]), _bool(r["correctness"]),
                         _bool(r["mocap_erroneous"])) for r in rs)
        out[video_id] = Recording(
            video_id=video_id, exercise=int(first["exercise_id"]), person=first["person_id"],
            side=side, orientation17=first["cam17_orientation"].strip(),
            lights_on=_bool(first["lights_on"]),
            extra_person={17: int(first["extra_person_in_cam17"]),
                          18: int(first["extra_person_in_cam18"])},
            reps=reps)
    return out


def normalize(exercises, subjects, cameras, seg: dict[str, Recording]):
    """Params/CLI values -> sorted exercise ids, person ids, camera numbers.
    `subjects` may be "all": every person the segmentation lists for those exercises."""
    ex = sorted({int(e) for e in exercises})
    unknown = [e for e in ex if e not in EXERCISES]
    if unknown:
        raise ValueError(f"unknown exercise(s) {unknown}; REHAB24-6 has {sorted(EXERCISES)}")
    if subjects in (None, "all"):
        subj = sorted({r.person for r in seg.values() if r.exercise in ex}, key=int)
    else:
        subj = sorted({str(s) for s in subjects}, key=int)
    cams = sorted({int(c) for c in cameras})
    unknown_cams = [c for c in cams if c not in CAMERAS]
    if unknown_cams:
        raise ValueError(f"unknown camera(s) {unknown_cams}; REHAB24-6 has {CAMERAS}")
    return ex, subj, cams


def clips(root: Path, seg: dict[str, Recording], exercises, subjects="all",
          cameras=CAMERAS) -> list[Clip]:
    """Every selected clip the segmentation lists, sorted by exercise, person, video,
    camera; the video file may be missing (missing_videos)."""
    ex, subj, cams = normalize(exercises, subjects, cameras, seg)
    recs = sorted((r for r in seg.values() if r.exercise in ex and r.person in subj),
                  key=lambda r: (r.exercise, int(r.person), r.video_id))
    return [Clip(root, r, c) for r in recs for c in cams]


def missing_videos(selected: list[Clip]) -> list[str]:
    """Clips of the selection whose video is not on disk. A partial copy must not be
    scored (or re-versioned by dvc repro) as if it were the whole dataset."""
    return [str(c.video) for c in selected if not c.video.is_file()]


def load_p3d(path: Path) -> np.ndarray:
    """(frames, 26, 3) metres, +y up; the constant 4th column is dropped."""
    a = np.load(path)
    if a.ndim != 3 or a.shape[1] != 26 or a.shape[2] < 3:
        raise ValueError(f"{path}: expected (frames, 26, 3+), got {a.shape}")
    return np.asarray(a[:, :, :3], dtype=float)


def load_p2d(path: Path) -> np.ndarray:
    """(frames, 26, 2) pixels in the camera's stored frame."""
    a = np.load(path)
    if a.ndim != 3 or a.shape[1] != 26 or a.shape[2] != 2:
        raise ValueError(f"{path}: expected (frames, 26, 2), got {a.shape}")
    return np.asarray(a, dtype=float)


def at_frames(values: np.ndarray, frames: np.ndarray) -> np.ndarray:
    """values[frame] per sampled video frame (row i = frame i), NaN past the end."""
    f = np.asarray(frames, dtype=int)
    out = np.full((len(f),) + values.shape[1:], np.nan)
    ok = (f >= 0) & (f < len(values))
    out[ok] = values[f[ok]]
    return out


def elevation_series(points: np.ndarray, side: str) -> np.ndarray:
    """ArcTrac's arm elevation (app/angles.elevation_angle: angle at the shoulder between
    shoulder -> hip and shoulder -> elbow) per row of a (rows, 26, 2 or 3) joint array.
    NaN where a point is missing or a segment has zero length."""
    j = JOINTS[side]
    s = np.asarray(points[:, j["shoulder"]], dtype=float)
    a = np.asarray(points[:, j["elbow"]], dtype=float) - s
    b = np.asarray(points[:, j["hip"]], dtype=float) - s
    norm = np.linalg.norm(a, axis=-1) * np.linalg.norm(b, axis=-1)
    with np.errstate(invalid="ignore", divide="ignore"):
        cos = np.sum(a * b, axis=-1) / norm
    return np.where(norm > 0, np.degrees(np.arccos(np.clip(cos, -1.0, 1.0))), np.nan)


def rep_of_frame(reps, frame: int) -> int | None:
    """Index into `reps` of the repetition whose [init_frame, final_frame] holds `frame`."""
    for k, r in enumerate(reps):
        if r.init_frame <= frame <= r.final_frame:
            return k
    return None
