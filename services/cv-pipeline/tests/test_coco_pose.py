"""The YOLO26-pose and MoveNet adapters (eval/coco_pose.py), without the models: fake
detectors stand in for Ultralytics and LiteRT, so the tests check the plumbing
(layout, YOLO's colour order, person choice, MoveNet's input pixels and crop loop, the
swap in pose.py)."""

import math
import sys
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from app import movement, pose
from app.angles import LANDMARKS
from eval import coco_pose, pose_models
from eval.coco_pose import COCO, COCO_TO_MEDIAPIPE, Crop


def frame(rgb):
    """What pose.extract hands the landmarker: a MediaPipe image (only numpy_view is read)."""
    return SimpleNamespace(numpy_view=lambda: rgb)


def test_coco_keypoints_land_on_the_mediapipe_joints_arctrac_reads():
    for side in ("left", "right"):
        for joint in ("shoulder", "elbow", "wrist", "hip"):
            assert COCO_TO_MEDIAPIPE[COCO.index(f"{side}_{joint}")] == LANDMARKS[side][joint]
        assert COCO_TO_MEDIAPIPE[COCO.index(f"{side}_ear")] == movement.EARS[side]
    assert COCO_TO_MEDIAPIPE[COCO.index("nose")] == movement.NOSE
    assert len(set(COCO_TO_MEDIAPIPE)) == len(COCO) == 17


def test_detection_layout():
    xy = np.linspace(0.1, 0.9, 34).reshape(17, 2)
    conf = np.linspace(0.05, 0.95, 17)
    d = coco_pose.detection(xy, conf)
    points, world = d.pose_landmarks[0], d.pose_world_landmarks[0]
    assert len(points) == len(world) == 33
    for k, j in enumerate(COCO_TO_MEDIAPIPE):
        assert (points[j].x, points[j].y, points[j].visibility) == pytest.approx(
            (*xy[k], conf[k]))
    for j in set(range(33)) - set(COCO_TO_MEDIAPIPE):
        assert math.isnan(points[j].x) and points[j].visibility == 0.0
    assert all(math.isnan(p.x) and math.isnan(p.z) for p in world)


class _Boxes:
    def __init__(self, conf):
        self.conf = conf

    def __len__(self):
        return len(self.conf)


class FakeYolo:
    """Ultralytics' YOLO.predict, returning fixed people (box confidence, keypoints)."""

    def __init__(self, conf, keypoints):
        self.conf, self.keypoints = np.array(conf, float), np.array(keypoints, float)
        self.calls = []

    def predict(self, image, **kwargs):
        self.calls.append((image, kwargs))
        return [SimpleNamespace(boxes=_Boxes(self.conf),
                                keypoints=SimpleNamespace(data=self.keypoints))]


def yolo(fake):
    adapter = coco_pose.Yolo.__new__(coco_pose.Yolo)
    adapter.model, adapter.one_thread = fake, True
    return adapter


def test_yolo_uses_the_most_confident_person_and_gets_bgr():
    rgb = np.zeros((40, 80, 3), np.uint8)
    rgb[..., 0], rgb[..., 2] = 10, 200  # R, B
    people = np.zeros((2, 17, 3))
    people[0, :, :2], people[0, :, 2] = (8.0, 4.0), 0.3
    k = np.arange(17)
    people[1, :, 0], people[1, :, 1], people[1, :, 2] = 4 * k + 2, 2 * k + 1, 0.5 + k / 100
    fake = FakeYolo([0.4, 0.8], people)
    d = yolo(fake).detect_for_video(frame(rgb), 0)
    sent, kwargs = fake.calls[0]
    assert sent[0, 0].tolist() == [200, 0, 10] and sent.flags["C_CONTIGUOUS"]  # BGR
    assert kwargs["device"] == "cpu"
    points = d.pose_landmarks[0]
    for side in ("left", "right"):  # every joint at its own off-centre pixel: no x/y swap, no flip
        for joint in ("shoulder", "elbow", "hip"):
            c = COCO.index(f"{side}_{joint}")
            p = points[LANDMARKS[side][joint]]
            assert (p.x, p.y, p.visibility) == pytest.approx(((4 * c + 2) / 80, (2 * c + 1) / 40,
                                                              0.5 + c / 100))


def test_yolo_sets_torch_to_one_thread_after_its_first_frame(monkeypatch):
    threads = []
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(set_num_threads=threads.append))
    adapter = yolo(FakeYolo([0.9], np.zeros((1, 17, 3))))
    adapter.one_thread = False
    rgb = np.zeros((8, 8, 3), np.uint8)
    adapter.detect_for_video(frame(rgb), 0)
    adapter.detect_for_video(frame(rgb), 80)
    assert threads == [1]  # after the first predict (Ultralytics' set-up), not again


def test_yolo_without_a_person():
    fake = FakeYolo([], np.zeros((0, 17, 3)))
    assert yolo(fake).detect_for_video(frame(np.zeros((8, 8, 3), np.uint8)), 0) is \
        coco_pose.NO_PERSON


def test_init_crop_region_pads_the_frame_to_a_square():
    wide = coco_pose.init_crop_region(720, 1280)
    assert (wide.y_min, wide.x_min, wide.height, wide.width) == pytest.approx(
        (-280 / 720, 0.0, 1280 / 720, 1.0))
    tall = coco_pose.init_crop_region(1280, 720)
    assert (tall.y_min, tall.x_min, tall.height, tall.width) == pytest.approx(
        (0.0, -280 / 720, 1.0, 1280 / 720))


def torso(height, width, shoulders=(30, 90, 110), hips=(60, 90, 110), score=0.9):
    """(17, 3) y, x normalised, score: a torso only, every other keypoint unseen."""
    k = np.zeros((17, 3))
    for (left, right), (y, xl, xr) in (((5, 6), shoulders), ((11, 12), hips)):
        k[left] = (y / height, xl / width, score)
        k[right] = (y / height, xr / width, score)
    return k


def test_determine_crop_region_follows_the_tutorial():
    # Hips centred at (60, 100) px; the torso reaches 30 px up, so the crop half-length
    # is 1.9 * 30 = 57 px around the hip centre (tutorial: determine_crop_region).
    crop = coco_pose.determine_crop_region(torso(100, 200), 100, 200)
    assert (crop.y_min, crop.x_min, crop.y_max, crop.x_max) == pytest.approx(
        (3 / 100, 43 / 200, 117 / 100, 157 / 200))
    # A keypoint scored >= 0.2 widens it (1.2 x its distance); unseen ones do not.
    k = torso(100, 200)
    k[9] = (60 / 100, 180 / 200, 0.5)  # 80 px right of the hip centre
    assert coco_pose.determine_crop_region(k, 100, 200).x_max == pytest.approx(
        (100 + 96) / 200)
    k[9, 2] = 0.1
    assert coco_pose.determine_crop_region(k, 100, 200).x_max == pytest.approx(157 / 200)
    # No torso, or a body bigger than the frame: the padded frame again.
    assert coco_pose.determine_crop_region(torso(100, 200, score=0.1), 100, 200) == \
        coco_pose.init_crop_region(100, 200)
    assert not coco_pose.torso_visible(torso(100, 200, score=0.2))  # strictly above 0.2


@pytest.mark.parametrize("hips, shoulders, visible", [
    ((0.9, 0.0), (0.0, 0.9), True),   # one hip and one shoulder, either side
    ((0.9, 0.9), (0.1, 0.1), False),  # no shoulder
    ((0.2, 0.2), (0.9, 0.9), False),  # strictly above 0.2
    ((0.9, 0.9), (0.2, 0.2), False),
    ((0.0, 0.0), (0.9, 0.9), False),
])
def test_torso_visible_needs_a_hip_and_a_shoulder(hips, shoulders, visible):
    k = np.zeros((17, 3))
    k[[11, 12], 2], k[[5, 6], 2] = hips, shoulders
    assert coco_pose.torso_visible(k) is visible


@pytest.mark.parametrize("case", ["x torso", "y body", "clamp", "too big"])
def test_determine_crop_region_branches(case):
    h, w = 100, 200
    if case == "x torso":  # wide shoulders: 1.9 x 40 px beats 1.9 x 30 px up the trunk
        k, want = torso(h, w, shoulders=(30, 60, 140)), (-16, 24, 76)
    elif case == "y body":  # a scored keypoint 80 px above the hips: 1.2 x 80 = 96 px
        k = torso(h, w)
        k[0] = (-20 / h, 100 / w, 0.5)
        want = (-36, 4, 96)
    elif case == "clamp":  # 1.2 x 90 = 108 px, cut to the farthest frame edge, 100 px
        k = torso(h, w)
        k[9] = (60 / h, 10 / w, 0.5)
        want = (-40, 0, 100)
    else:  # hips off centre: 1.2 x 150 = 180, clamped to 150 > 200 / 2: the padded frame
        k = torso(h, w, shoulders=(30, 140, 160), hips=(60, 140, 160))
        k[9] = (60 / h, 0.0, 0.5)
        assert coco_pose.determine_crop_region(k, h, w) == coco_pose.init_crop_region(h, w)
        return
    y0, x0, half = want
    crop = coco_pose.determine_crop_region(k, h, w)
    assert vars(crop) == pytest.approx({"y_min": y0 / h, "x_min": x0 / w,
                                        "y_max": (y0 + 2 * half) / h,
                                        "x_max": (x0 + 2 * half) / w})


def tf_crop_and_resize(image, crop, size):
    """tf.image.crop_and_resize's CPU kernel for one box, bilinear, extrapolation 0."""
    h, w = image.shape[:2]
    img = image.astype(float)
    out = np.zeros((size, size, image.shape[2]))
    hs = crop.height * (h - 1) / (size - 1)
    ws = crop.width * (w - 1) / (size - 1)
    for i in range(size):
        in_y = crop.y_min * (h - 1) + i * hs
        if in_y < 0 or in_y > h - 1:
            continue
        t, b = math.floor(in_y), math.ceil(in_y)
        for j in range(size):
            in_x = crop.x_min * (w - 1) + j * ws
            if in_x < 0 or in_x > w - 1:
                continue
            left, right = math.floor(in_x), math.ceil(in_x)
            top = img[t, left] + (img[t, right] - img[t, left]) * (in_x - left)
            bottom = img[b, left] + (img[b, right] - img[b, left]) * (in_x - left)
            out[i, j] = top + (bottom - top) * (in_y - t)
    return out


@pytest.mark.parametrize("crop", [Crop(0, 0, 1, 1), Crop(-0.3, 0.1, 1.2, 0.9),
                                  Crop(0.2, -0.5, 0.6, 0.3), Crop(0.05, 0.3, 0.95, 0.7),
                                  Crop(0.1, 0.6, 0.5, 1.4)])  # past the right edge
def test_crop_and_resize_matches_tensorflow(crop):
    image = np.random.default_rng(0).integers(0, 256, (23, 37, 3)).astype(np.uint8)
    got = coco_pose.crop_and_resize(image, crop, 16)
    assert got.dtype == np.float32
    assert np.allclose(got, tf_crop_and_resize(image, crop, 16), atol=1e-3)
    if crop == Crop(0, 0, 1, 1):
        assert np.array_equal(coco_pose.crop_and_resize(image, crop, 23)[:, 0], image[:, 0])


class FakeInterpreter:
    """LiteRT's Interpreter, returning fixed keypoints in crop coordinates."""

    def __init__(self, keypoints):
        self.keypoints, self.inputs = keypoints, []

    def get_input_details(self):
        return [{"index": 0, "shape": np.array([1, 8, 8, 3]), "dtype": np.uint8}]

    def get_output_details(self):
        return [{"index": 1}]

    def set_tensor(self, index, value):
        self.inputs.append(value)

    def invoke(self):
        pass

    def get_tensor(self, index):
        return self.keypoints[None, None].astype(np.float32)


def test_movenet_follows_the_body_and_needs_a_torso(monkeypatch):
    height, width = 100, 200
    first = coco_pose.init_crop_region(height, width)  # y_min -0.5, height 2
    k = torso(height, width)
    in_crop = k.copy()
    in_crop[:, 0] = (k[:, 0] - first.y_min) / first.height  # where the model sees them
    fake = FakeInterpreter(in_crop)
    monkeypatch.setattr(coco_pose.MoveNet, "load", classmethod(lambda cls, path: fake))
    net = coco_pose.MoveNet("movenet.tflite")
    rgb = np.full((height, width, 3), 7, np.uint8)
    d = net.detect_for_video(frame(rgb), 0)
    assert fake.inputs[0].shape == (1, 8, 8, 3) and fake.inputs[0].dtype == np.uint8
    hip = d.pose_landmarks[0][LANDMARKS["left"]["hip"]]
    assert (hip.x, hip.y, hip.visibility) == pytest.approx((90 / 200, 60 / 100, 0.9))
    want = coco_pose.determine_crop_region(k, height, width)  # next frame's crop
    assert vars(net.crop) == pytest.approx(vars(want))  # float32 model output
    second = net.crop
    d = net.detect_for_video(frame(rgb), 80)  # same crop-relative output, new crop
    hip = d.pose_landmarks[0][LANDMARKS["left"]["hip"]]
    assert hip.y == pytest.approx(second.y_min + second.height * in_crop[11, 0])
    fake.keypoints = in_crop * [1, 1, 0.1]  # nothing scored above 0.2: no person
    assert net.detect_for_video(frame(rgb), 160) is coco_pose.NO_PERSON
    assert net.crop == first


def test_movenet_is_fed_the_tutorial_crop_and_maps_both_axes_back(monkeypatch):
    height, width = 120, 160
    rgb = np.random.default_rng(1).integers(0, 256, (height, width, 3)).astype(np.uint8)
    k = torso(height, width, shoulders=(40, 50, 90), hips=(80, 50, 90))
    first = coco_pose.init_crop_region(height, width)
    in_crop = k.copy()
    in_crop[:, 0] = (k[:, 0] - first.y_min) / first.height
    in_crop[:, 1] = (k[:, 1] - first.x_min) / first.width
    fake = FakeInterpreter(in_crop)
    monkeypatch.setattr(coco_pose.MoveNet, "load", classmethod(lambda cls, path: fake))
    net = coco_pose.MoveNet("movenet.tflite")
    net.detect_for_video(frame(rgb), 0)
    # RGB, cut from the padded frame, truncated to uint8 like the tutorial's tf.cast
    assert np.array_equal(fake.inputs[0][0],
                          coco_pose.crop_and_resize(rgb, first, 8).astype(np.uint8))
    second = net.crop
    assert second.x_min < 0 < second.x_max < 1  # a real follow crop on both axes
    d = net.detect_for_video(frame(rgb), 80)
    assert np.array_equal(fake.inputs[1][0],
                          coco_pose.crop_and_resize(rgb, second, 8).astype(np.uint8))
    hip = d.pose_landmarks[0][LANDMARKS["left"]["hip"]]
    assert (hip.x, hip.y) == pytest.approx((second.x_min + second.width * in_crop[11, 1],
                                            second.y_min + second.height * in_crop[11, 0]))
    seen = in_crop.copy()  # frame 2's keypoints in the frame, and the crop they give
    seen[:, 0] = second.y_min + second.height * in_crop[:, 0]
    seen[:, 1] = second.x_min + second.width * in_crop[:, 1]
    assert vars(net.crop) == pytest.approx(vars(coco_pose.determine_crop_region(
        seen, height, width)))


class FakeAdapter(coco_pose._Landmarker):
    """A landmarker that sees a person on every other call."""

    def __init__(self, path):
        self.path, self.calls = path, 0

    def detect_for_video(self, image, t_ms):
        self.calls += 1
        if self.calls % 2 == 0:
            return coco_pose.NO_PERSON
        h, w = image.numpy_view().shape[:2]
        assert (h, w) == (48, 64)
        xy = np.tile([[16 / w, 12 / h]], (17, 1))
        return coco_pose.detection(xy, np.full(17, 0.75))


def test_pose_extract_runs_unchanged_around_a_swapped_landmarker(tmp_path, monkeypatch):
    video = tmp_path / "clip.avi"
    writer = cv2.VideoWriter(str(video), cv2.VideoWriter_fourcc(*"MJPG"), 25.0, (64, 48))
    for i in range(12):
        writer.write(np.full((48, 64, 3), 20 * i, np.uint8))
    writer.release()
    monkeypatch.setitem(coco_pose.ADAPTERS, "fake", FakeAdapter)
    mediapipe_vision = pose.vision
    with coco_pose.swapped("fake"):
        result = pose.extract(video, model_path="fake.bin", target_fps=15)
    assert pose.vision is mediapipe_vision
    assert [f.t_ms for f in result.frames] == [0, 80, 160, 240, 320, 400]  # every 2nd frame
    first, second = result.frames[0], result.frames[1]
    assert first.image[LANDMARKS["right"]["elbow"]].tolist() == pytest.approx([16, 12, 0.75])
    assert np.isnan(first.world).all()
    assert np.isnan(first.image[1, :2]).all() and first.image[1, 2] == 0  # not a COCO point
    assert second.image is None and second.world is None
    assert (result.width, result.height) == (64, 48)


def test_swapped_puts_mediapipe_back_after_an_error():
    original = pose.vision
    with pytest.raises(RuntimeError), coco_pose.swapped("movenet"):
        assert pose.vision is not original
        raise RuntimeError
    assert pose.vision is original


def test_every_comparison_family_has_an_adapter():
    assert {m.family for m in pose_models.MODELS.values()} - {"mediapipe"} == set(
        coco_pose.ADAPTERS)
