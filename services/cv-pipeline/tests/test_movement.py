"""Movement checks on synthetic people with known faults (no MediaPipe needed).

The generator builds a standing person in image pixels (x right, y DOWN), raises
one arm through `angles`, and adds a fault in proportion to how high the arm is:
trunk lean, shoulder hiking or a bent elbow. Tempo is controlled by the angle
sequence itself."""

import numpy as np
import pytest

from app.analysis import analyze
from app.angles import LANDMARKS
from app.movement import camera_view
from app.pose import Frame, VideoPose

FPS = 15
NOSE, EARS = 0, {"left": 7, "right": 8}
UPPER_ARM, FOREARM = 100, 90


def person(angle, peak, *, view="front", side="right", lean=0.0, hike=0.0, bend=0.0,
           wrist_vis=0.99) -> np.ndarray:
    frac = angle / peak if peak else 0.0
    pts = np.zeros((33, 3))
    pts[:, 2] = 0.99
    if view == "front":  # facing the camera: the person's right is on the image left
        xs = {"right": (290, 310, 335), "left": (430, 410, 385)}  # shoulder, hip, ear
        pts[NOSE, :2] = (360, 150)
        outward = {"right": -1, "left": 1}
    else:  # side-on, facing image right
        xs = {"right": (355, 358, 350), "left": (365, 362, 352)}
        pts[NOSE, :2] = (400, 150)
        outward = {"right": 1, "left": 1}  # flexion: the arm swings forward
    for s, (sx, hx, ex) in xs.items():
        i = LANDMARKS[s]
        pts[i["shoulder"], :2] = (sx, 200)
        pts[i["hip"], :2] = (hx, 400)
        pts[EARS[s], :2] = (ex, 140)
    for s in LANDMARKS:
        i = LANDMARKS[s]
        shoulder = pts[i["shoulder"], :2].copy()
        if s == side:
            shoulder[1] -= hike * frac  # shoulder rises toward the ear
            pts[i["shoulder"], :2] = shoulder
            a = np.radians(angle)
            u = np.array([outward[s] * np.sin(a), np.cos(a)])  # 0° = arm down
            b = np.radians(bend)
            f = np.array([[np.cos(b), -np.sin(b)], [np.sin(b), np.cos(b)]]) @ u
        else:
            u = f = np.array([0.0, 1.0])
        pts[i["elbow"], :2] = shoulder + UPPER_ARM * u
        pts[i["wrist"], :2] = pts[i["elbow"], :2] + FOREARM * f
    pts[LANDMARKS[side]["wrist"], 2] = wrist_vis
    if lean:  # rotate everything above the hips about the hip midpoint
        hips = [LANDMARKS[s]["hip"] for s in LANDMARKS]
        pivot = pts[hips, :2].mean(axis=0)
        t = np.radians(lean * frac)
        rot = np.array([[np.cos(t), -np.sin(t)], [np.sin(t), np.cos(t)]])
        upper = list(range(23))  # face, shoulders, arms, hands
        pts[upper, :2] = (pts[upper, :2] - pivot) @ rot.T + pivot
    return pts


def video(angles, **kw) -> VideoPose:
    peak = max(angles)
    frames = [Frame(t_ms=int(n * 1000 / FPS), image=person(a, peak, **kw))
              for n, a in enumerate(angles)]
    return VideoPose(fps=FPS, width=640, height=480, frames=frames)


def reps(peaks, up_s=1.5, down_s=1.5, rest_s=0.7, low=5.0) -> list[float]:
    """Raise to each peak over up_s, lower over down_s, rest between reps."""
    out = [low] * int(rest_s * FPS)
    for p in peaks:
        up = np.linspace(0, np.pi, int(up_s * FPS))
        down = np.linspace(np.pi, 2 * np.pi, int(down_s * FPS))
        out += list(low + (p - low) * (0.5 - 0.5 * np.cos(up)))
        out += list(low + (p - low) * (0.5 - 0.5 * np.cos(down)))
        out += [low] * int(rest_s * FPS)
    return out


def checks(result) -> dict[str, dict]:
    return {c["check"]: c for c in result.movement_checks}


def test_clean_front_recording_passes_every_check():
    r = analyze(video(reps([100] * 5)), "abduction")
    assert r.quality_issues == []
    assert r.camera_view == "front"
    c = checks(r)
    assert set(c) == {"trunk_lean", "shoulder_hiking", "bent_elbow", "uneven_reps", "fast_lowering"}
    assert all(v["status"] == "ok" for v in c.values()), c
    assert c["fast_lowering"]["value"] == pytest.approx(100, abs=15)


def test_sideways_lean_away_from_the_arm_is_flagged():
    r = analyze(video(reps([100] * 5), lean=15), "abduction")
    lean = checks(r)["trunk_lean"]
    assert lean["status"] == "flagged"
    assert lean["severity"] == "mild"
    assert lean["value"] == pytest.approx(15, abs=2)
    assert lean["reps"] == [1, 2, 3, 4, 5]
    assert lean["detail"] == "sideways, away from the exercising arm"
    assert r.rep_count == 5
    # Leaning away from the arm inflates the measured elevation a little (~5° here):
    # one reason the lean is worth reporting next to the peak angle.
    assert 100 < r.peak_angle_deg < 110


def test_lean_toward_the_arm_and_left_arm():
    r = analyze(video(reps([100] * 4), side="left", lean=25), "abduction")
    lean = checks(r)["trunk_lean"]
    assert r.side == "left"
    assert lean["severity"] == "moderate"
    assert lean["detail"] == "sideways, toward the exercising arm"


def test_shoulder_hiking_is_flagged():
    r = analyze(video(reps([100] * 4), hike=25), "abduction")  # rest gap is 60 px
    hike = checks(r)["shoulder_hiking"]
    assert hike["status"] == "flagged"
    # Up to 25 px * 0.9 = 37% at the 90° cap; smoothing and frame spacing trim it a little.
    assert 30 <= hike["value"] <= 38
    assert hike["unit"] == "%"


def test_bent_elbow_is_flagged_and_hidden_wrist_is_not_assessed():
    bent = checks(analyze(video(reps([100] * 4), bend=55), "abduction"))["bent_elbow"]
    assert bent["status"] == "flagged" and bent["severity"] == "mild"
    assert bent["value"] == pytest.approx(55, abs=3)
    hidden = checks(analyze(video(reps([100] * 4), bend=55, wrist_vis=0.1), "abduction"))
    assert hidden["bent_elbow"]["status"] == "not_assessed"


def test_ordinary_elbow_bend_is_not_flagged():
    # Healthy UCO volunteers bend the elbow ~20° at the top (median): not a fault.
    bent = checks(analyze(video(reps([100] * 4), bend=35), "abduction"))["bent_elbow"]
    assert bent["status"] == "ok" and bent["value"] == pytest.approx(35, abs=3)


def test_fading_repetitions_are_flagged():
    u = checks(analyze(video(reps([120, 120, 118, 92, 88])), "abduction"))["uneven_reps"]
    assert u["status"] == "flagged"
    assert u["value"] == pytest.approx(32, abs=3)
    assert u["reps"] == [4, 5]
    assert "later repetitions were lower" in u["detail"]


def test_dropping_the_arm_is_flagged():
    r = analyze(video(reps([100] * 4, up_s=1.8, down_s=0.5)), "abduction")
    fast = checks(r)["fast_lowering"]
    assert fast["status"] == "flagged"
    assert fast["value"] < 40
    assert fast["severity"] == "moderate"
    assert "lowering took" in fast["detail"]


def test_side_view_flexion_leaning_back():
    r = analyze(video(reps([120] * 4), view="side", lean=-15), "flexion")
    assert r.camera_view == "side"
    c = checks(r)
    assert c["shoulder_hiking"]["status"] == "not_assessed"
    assert c["trunk_lean"]["status"] == "flagged"
    assert c["trunk_lean"]["detail"] == "backward"


def test_single_rep_skips_pattern_checks():
    c = checks(analyze(video(reps([100])), "abduction"))
    assert c["uneven_reps"]["status"] == "not_assessed"
    assert c["fast_lowering"]["status"] == "not_assessed"
    assert c["trunk_lean"]["status"] == "ok"  # per-rep checks still run


def test_camera_view_from_body_proportions():
    front = video(reps([100]))
    side = video(reps([100]), view="side")
    assert camera_view(front, np.arange(10)) == "front"
    assert camera_view(side, np.arange(10)) == "side"
    assert camera_view(VideoPose(fps=FPS, width=1, height=1, frames=[Frame(0)]), np.arange(1)) == "unknown"


def test_unsupported_exercise_has_no_checks():
    assert analyze(video(reps([60] * 3)), "external_rotation").movement_checks == []
