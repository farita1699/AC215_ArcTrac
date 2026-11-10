"""YOLO26-pose and MoveNet inside ArcTrac's unchanged app/pose.py, for comparison.

app/pose.extract decodes a video, samples it at ~15 fps, converts each frame to RGB,
wraps it in a MediaPipe image and asks a MediaPipe PoseLandmarker for landmarks.
`swapped(family)` replaces only that landmarker: decoding, sampling, time stamps and
pixel scaling stay production's, so every model sees the same frames, and its
landmarks are cached and scored exactly like MediaPipe's.

Both models predict the 17 COCO keypoints. They are written into MediaPipe's
33-landmark layout (COCO_TO_MEDIAPIPE; both name the person's own left and right),
with the model's own keypoint confidence as MediaPipe's visibility, so ArcTrac's
unchanged 0.5 threshold (set for MediaPipe) decides which joints it uses. The 16
MediaPipe-only landmarks (eye corners, mouth, hands, feet) stay NaN with visibility
0: app/analysis.py, app/movement.py and the evaluation read none of them. Neither
model has MediaPipe's 3-D world landmarks (left NaN), so both are scored on image
angles only, the production setting.

Each model runs as its authors ship it, on the CPU with one thread, like MediaPipe on
a desktop:

- YOLO26-pose: Ultralytics' `predict` with its defaults (640-pixel input, people with
  box confidence >= 0.25); the most confident person is used. It detects in every
  frame: no tracking between frames.
- MoveNet single-pose: the video loop of Google's MoveNet tutorial
  (https://www.tensorflow.org/hub/tutorials/movenet): the first frame padded to a
  square, then a square crop around the previous frame's body
  (`determine_crop_region`), resized bilinearly (`crop_and_resize`) to 192
  (Lightning) or 256 (Thunder) pixels. MoveNet returns 17 points even with nobody in
  view, so a frame has a person only when the tutorial's own test for a usable body
  passes (`torso_visible`: a shoulder and a hip each scored above 0.2)."""

import math
import os
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from types import SimpleNamespace

import numpy as np

COCO = ("nose", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder",
        "right_shoulder", "left_elbow", "right_elbow", "left_wrist", "right_wrist",
        "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle")
# MediaPipe Pose landmark index of each COCO keypoint, in COCO order.
COCO_TO_MEDIAPIPE = (0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28)
N_LANDMARKS = 33  # MediaPipe Pose


@dataclass(frozen=True)
class Point:
    """The fields app/pose.py reads from a MediaPipe landmark."""

    x: float
    y: float
    z: float = math.nan
    visibility: float = 0.0


@dataclass(frozen=True)
class Detection:
    """The fields app/pose.py reads from a PoseLandmarkerResult."""

    pose_landmarks: list
    pose_world_landmarks: list


NO_PERSON = Detection([], [])
_ABSENT = Point(math.nan, math.nan)


def detection(xy, conf) -> Detection:
    """One person's 17 COCO keypoints (x, y normalised to the frame, and confidence) in
    MediaPipe's 33-landmark layout, with NaN world landmarks."""
    points = [_ABSENT] * N_LANDMARKS
    for j, (x, y), c in zip(COCO_TO_MEDIAPIPE, np.asarray(xy, dtype=float),
                            np.asarray(conf, dtype=float), strict=True):
        points[j] = Point(float(x), float(y), visibility=float(c))
    return Detection([points], [[_ABSENT] * N_LANDMARKS])


def _numpy(values) -> np.ndarray:
    """A torch tensor (or anything array-like) as a NumPy array."""
    return values.cpu().numpy() if hasattr(values, "cpu") else np.asarray(values)


class _Landmarker:
    """The context-manager part of MediaPipe's PoseLandmarker that pose.extract uses."""

    def __enter__(self):
        return self

    def __exit__(self, *exc) -> bool:
        return False


# ---- YOLO26-pose (Ultralytics) ------------------------------------------------------

class Yolo(_Landmarker):
    """Ultralytics YOLO26-pose behind the landmarker interface app/pose.py uses."""

    _loaded: dict = {}  # model path -> YOLO, once per (spawned worker) process

    def __init__(self, path: str):
        self.model = self.load(path)
        self.one_thread = False

    @classmethod
    def load(cls, path: str):
        if path not in cls._loaded:
            # No usage analytics, update checks or downloads, and settings in a private
            # temporary folder instead of the user's home.
            os.environ.setdefault("YOLO_OFFLINE", "1")
            os.environ.setdefault("YOLO_CONFIG_DIR",
                                  tempfile.mkdtemp(prefix="arctrac-ultralytics-"))
            import cv2

            threads = cv2.getNumThreads()
            from ultralytics import YOLO

            cv2.setNumThreads(threads)  # ultralytics turns OpenCV threading off on import
            cls._loaded[path] = YOLO(path, task="pose")
        return cls._loaded[path]

    def detect_for_video(self, image, t_ms: int) -> Detection:
        rgb = image.numpy_view()
        height, width = rgb.shape[:2]
        # Ultralytics reads NumPy frames as OpenCV's BGR.
        result = self.model.predict(np.ascontiguousarray(rgb[..., ::-1]), device="cpu",
                                    verbose=False)[0]
        if not self.one_thread:
            # Setting up its predictor, Ultralytics gives torch 8 threads: back to one,
            # like MediaPipe, so ms/frame compares models rather than thread counts.
            import torch

            torch.set_num_threads(1)
            self.one_thread = True
        if len(result.boxes) == 0:
            return NO_PERSON
        best = int(np.argmax(_numpy(result.boxes.conf)))
        k = _numpy(result.keypoints.data)[best]  # (17, 3): x px, y px, confidence
        return detection(k[:, :2] / [width, height], k[:, 2])


# ---- MoveNet single-pose (LiteRT), with Google's tutorial video loop ------------------

MIN_CROP_KEYPOINT_SCORE = 0.2  # the tutorial's threshold for a trustworthy keypoint
SHOULDERS, HIPS = (5, 6), (11, 12)  # COCO indices


@dataclass(frozen=True)
class Crop:
    """A crop box in coordinates normalised to the frame; it may extend past it."""

    y_min: float
    x_min: float
    y_max: float
    x_max: float

    @property
    def height(self) -> float:
        return self.y_max - self.y_min

    @property
    def width(self) -> float:
        return self.x_max - self.x_min


def init_crop_region(height: int, width: int) -> Crop:
    """The whole frame padded to a square (tutorial: init_crop_region)."""
    if width > height:
        y_min = (height / 2 - width / 2) / height
        return Crop(y_min, 0.0, y_min + width / height, 1.0)
    x_min = (width / 2 - height / 2) / width
    return Crop(0.0, x_min, 1.0, x_min + height / width)


def torso_visible(k: np.ndarray) -> bool:
    """A hip and a shoulder each scored above 0.2 (tutorial: torso_visible).
    k: (17, 3) y, x, score."""
    return bool(max(k[j, 2] for j in HIPS) > MIN_CROP_KEYPOINT_SCORE
                and max(k[j, 2] for j in SHOULDERS) > MIN_CROP_KEYPOINT_SCORE)


def determine_crop_region(k: np.ndarray, height: int, width: int) -> Crop:
    """The next frame's square crop around this frame's body, centred between the hips
    (tutorial: determine_crop_region); the padded frame when the torso is not visible
    or the body would need more than it. k: (17, 3) y, x normalised to the frame, score."""
    if not torso_visible(k):
        return init_crop_region(height, width)
    y, x = k[:, 0] * height, k[:, 1] * width
    cy, cx = (y[HIPS[0]] + y[HIPS[1]]) / 2, (x[HIPS[0]] + x[HIPS[1]]) / 2
    torso = [*SHOULDERS, *HIPS]
    body = k[:, 2] >= MIN_CROP_KEYPOINT_SCORE
    half = max(np.abs(cx - x[torso]).max() * 1.9, np.abs(cy - y[torso]).max() * 1.9,
               np.abs(cy - y[body]).max(initial=0.0) * 1.2,
               np.abs(cx - x[body]).max(initial=0.0) * 1.2)
    half = min(half, max(cx, width - cx, cy, height - cy))
    if half > max(width, height) / 2:
        return init_crop_region(height, width)
    y0, x0 = cy - half, cx - half
    return Crop(y0 / height, x0 / width, (y0 + 2 * half) / height, (x0 + 2 * half) / width)


def crop_and_resize(image: np.ndarray, crop: Crop, size: int) -> np.ndarray:
    """tf.image.crop_and_resize of one box to size x size, as the tutorial feeds
    MoveNet: box corners at pixel centres 0 and h-1 (w-1), bilinear, 0 outside the
    frame; float32 like TensorFlow's output."""
    h, w = image.shape[:2]
    ys = crop.y_min * (h - 1) + np.arange(size) * (crop.height * (h - 1) / (size - 1))
    xs = crop.x_min * (w - 1) + np.arange(size) * (crop.width * (w - 1) / (size - 1))
    fy = (ys - np.floor(ys)).astype(np.float32)[:, None, None]
    fx = (xs - np.floor(xs)).astype(np.float32)[None, :, None]
    top, bottom = (np.clip(f(ys), 0, h - 1).astype(int) for f in (np.floor, np.ceil))
    left, right = (np.clip(f(xs), 0, w - 1).astype(int) for f in (np.floor, np.ceil))
    upper, lower = image[top], image[bottom]
    tl, tr = upper[:, left].astype(np.float32), upper[:, right].astype(np.float32)
    bl, br = lower[:, left].astype(np.float32), lower[:, right].astype(np.float32)
    t, b = tl + (tr - tl) * fx, bl + (br - bl) * fx
    out = t + (b - t) * fy
    out[(ys < 0) | (ys > h - 1)] = 0.0
    out[:, (xs < 0) | (xs > w - 1)] = 0.0
    return out


class MoveNet(_Landmarker):
    """MoveNet single-pose on LiteRT with the tutorial's crop-and-follow loop, behind
    the landmarker interface app/pose.py uses. pose.extract opens one per video, so
    each video starts again from the padded frame."""

    _loaded: dict = {}  # model path -> interpreter, once per (spawned worker) process

    def __init__(self, path: str):
        self.interpreter = self.load(path)
        self.input = self.interpreter.get_input_details()[0]
        self.output = self.interpreter.get_output_details()[0]
        self.size = int(self.input["shape"][1])
        self.crop: Crop | None = None

    @classmethod
    def load(cls, path: str):
        if path not in cls._loaded:
            from ai_edge_litert.interpreter import Interpreter

            interpreter = Interpreter(model_path=path, num_threads=1)
            interpreter.allocate_tensors()
            cls._loaded[path] = interpreter
        return cls._loaded[path]

    def keypoints(self, rgb: np.ndarray, crop: Crop) -> np.ndarray:
        """(17, 3): y, x normalised to the frame, and score (tutorial: run_inference)."""
        x = crop_and_resize(rgb, crop, self.size).astype(np.uint8)  # tf.cast truncates too
        self.interpreter.set_tensor(self.input["index"], x[None].astype(self.input["dtype"]))
        self.interpreter.invoke()
        k = self.interpreter.get_tensor(self.output["index"])[0, 0].astype(float)
        k[:, 0] = crop.y_min + crop.height * k[:, 0]
        k[:, 1] = crop.x_min + crop.width * k[:, 1]
        return k

    def detect_for_video(self, image, t_ms: int) -> Detection:
        rgb = image.numpy_view()
        height, width = rgb.shape[:2]
        if self.crop is None:
            self.crop = init_crop_region(height, width)
        k = self.keypoints(rgb, self.crop)
        self.crop = determine_crop_region(k, height, width)
        if not torso_visible(k):
            return NO_PERSON
        return detection(k[:, 1::-1], k[:, 2])  # (x, y)


ADAPTERS = {"yolo": Yolo, "movenet": MoveNet}


@dataclass(frozen=True)
class _Options:
    """vision.PoseLandmarkerOptions as pose.extract builds it."""

    base_options: object
    running_mode: object
    num_poses: int = 1


@contextmanager
def swapped(family: str):
    """app.pose with MediaPipe's PoseLandmarker replaced by `family`'s adapter (a key of
    ADAPTERS), so the unchanged pose.extract runs that model on the model file it is
    given. MediaPipe's own module is put back on exit."""
    from app import pose

    adapter = ADAPTERS[family]
    original = pose.vision
    pose.vision = SimpleNamespace(
        PoseLandmarkerOptions=_Options,
        RunningMode=SimpleNamespace(VIDEO="VIDEO"),
        PoseLandmarker=SimpleNamespace(
            create_from_options=lambda o: adapter(str(o.base_options.model_asset_path))),
    )
    try:
        yield
    finally:
        pose.vision = original
