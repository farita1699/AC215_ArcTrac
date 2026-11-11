"""The CPU benchmark (eval/uco_speed.py) times the inside of whatever landmarker
pose.extract opens, the same way for every family, and leaves app.pose as it found it."""

import time
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from app import pose
from eval import coco_pose, uco_speed


class SlowLandmarker(coco_pose._Landmarker):
    """Takes 5 ms per frame and sees nobody."""

    def __init__(self, path):
        self.path = path

    def detect_for_video(self, image, t_ms):
        time.sleep(0.005)
        return coco_pose.NO_PERSON


def write_video(path, frames=12, size=(64, 48)):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 25.0, size)
    for i in range(frames):
        writer.write(np.full((size[1], size[0], 3), 10 * i, np.uint8))
    writer.release()


def test_run_video_times_inside_the_landmarker_and_restores_pose(tmp_path, monkeypatch):
    video = tmp_path / "clip.avi"
    write_video(video)
    monkeypatch.setitem(coco_pose.ADAPTERS, "slow", SlowLandmarker)
    mediapipe_vision = pose.vision
    total, inside, frames = uco_speed.run_video(SimpleNamespace(family="slow"), tmp_path / "m.bin",
                                                video, target_fps=15)
    assert frames == 6  # every 2nd frame of a 25 fps video, as pose.extract samples
    assert 6 * 0.005 <= inside <= total
    assert pose.vision is mediapipe_vision


def test_timed_landmarkers_wraps_every_landmarker_opened_and_puts_vision_back():
    made, original = [], pose.vision
    inner = SimpleNamespace(seconds=0)
    fake = SimpleNamespace(
        PoseLandmarkerOptions=object, RunningMode=SimpleNamespace(VIDEO="VIDEO"),
        PoseLandmarker=SimpleNamespace(create_from_options=lambda o: SlowLandmarker(o)))
    pose.vision = fake
    try:
        with uco_speed.timed_landmarkers(made):
            with pose.vision.PoseLandmarker.create_from_options("m.bin") as lm:
                lm.detect_for_video(inner, 0)
                lm.detect_for_video(inner, 80)
            assert pose.vision is not fake
        assert pose.vision is fake
    finally:
        pose.vision = original
    assert len(made) == 1 and made[0].inner.path == "m.bin"
    assert made[0].seconds == pytest.approx(0.010, abs=0.008)
