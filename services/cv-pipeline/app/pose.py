"""Video -> per-frame pose landmarks with MediaPipe Pose Landmarker (VIDEO mode).

Frames are sampled at ~TARGET_FPS: a shoulder rep takes 2-4 s, so 15 fps follows
it comfortably at half the cost of 30 fps. Each sampled frame yields 33 landmarks
in pixels (image) and metres (world), or None when no person was found."""

import os
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

MODEL_PATH = os.getenv("ARCTRAC_POSE_MODEL", "/models/pose_landmarker_full.task")
TARGET_FPS = 15.0
MAX_SECONDS = 180  # longer uploads are cut here
DEFAULT_FPS = 30.0
PLAUSIBLE_FPS = (5.0, 120.0)


@dataclass
class Frame:
    t_ms: int
    image: np.ndarray | None = None  # (33, 3): x px, y px, visibility
    world: np.ndarray | None = None  # (33, 3): x, y, z metres from the hip midpoint


@dataclass
class VideoPose:
    fps: float
    width: int
    height: int
    frames: list[Frame] = field(default_factory=list)

    @property
    def duration_s(self) -> float:
        return self.frames[-1].t_ms / 1000 if self.frames else 0.0


def frame_rate(reported: float) -> float:
    """The frame rate to trust for a video. Recordings made in the browser (WebM
    from MediaRecorder) often carry none, and OpenCV then reports 0, NaN or the
    container's time base (1000). Outside what a camera records, assume 30: the
    sampling step and every timestamp are derived from this number."""
    low, high = PLAUSIBLE_FPS
    return reported if low <= reported <= high else DEFAULT_FPS  # NaN fails both comparisons


def model_name(path: str = MODEL_PATH) -> str:
    return Path(path).stem  # e.g. "pose_landmarker_full"


def extract(video_path: Path, model_path: str = MODEL_PATH, target_fps: float = TARGET_FPS) -> VideoPose:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError("could not open the video file")
    fps = frame_rate(cap.get(cv2.CAP_PROP_FPS))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    step = max(1, round(fps / target_fps))
    options = vision.PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=model_path),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
    )
    result = VideoPose(fps=fps, width=width, height=height)
    try:
        with vision.PoseLandmarker.create_from_options(options) as landmarker:
            index = 0
            while True:
                ok, bgr = cap.read()
                if not ok:
                    break
                t_ms = int(index * 1000 / fps)
                if t_ms > MAX_SECONDS * 1000:
                    break
                if index % step == 0:
                    height, width = bgr.shape[:2]  # after any rotation OpenCV applied
                    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)  # OpenCV reads BGR
                    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                    detected = landmarker.detect_for_video(image, t_ms)
                    frame = Frame(t_ms=t_ms)
                    if detected.pose_landmarks:
                        frame.image = np.array(
                            [[p.x * width, p.y * height, p.visibility]
                             for p in detected.pose_landmarks[0]]
                        )
                        frame.world = np.array(
                            [[p.x, p.y, p.z] for p in detected.pose_world_landmarks[0]]
                        )
                    result.frames.append(frame)
                index += 1
    finally:
        cap.release()
    result.width, result.height = width, height
    return result
