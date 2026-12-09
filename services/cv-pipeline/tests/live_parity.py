"""The parity fixture between this service and live coaching in the browser.

Live coaching (frontend/src/live) repeats this service's arithmetic in TypeScript:
the elevation angle, the camera view, repetition counting and the movement checks.
Two implementations drift apart unless something holds them together. This module
writes one file, frontend/src/test/live-parity.json, that both sides test against:

- the landmarks of a few synthetic recordings (the person of tests/test_movement.py:
  clean sets, one fault each, a gap in tracking), frame by frame;
- what THIS service's code makes of them (app.analysis.analyze and its parts).

tests/test_live_parity.py checks that the stored results are still what the service
computes, so a change to a threshold or a definition here fails until the file is
written again. frontend/src/live/parity.test.ts feeds the same landmarks to the live
tracker and compares, so the browser side then fails until it follows.

Write the file again after a deliberate change (from services/cv-pipeline):

    uv run --locked python -m tests.live_parity      # or: make live-parity

Landmarks are stored in pixels with one decimal, and the results are computed from
those rounded values, so both sides read exactly the same input."""

import json
import re
from pathlib import Path

import numpy as np

from app.analysis import analyze, side_series
from app.angles import LANDMARKS, segment_reps, smooth, swing_for
from app.movement import CHECKS_VERSION
from app.pose import Frame, VideoPose
from tests.test_movement import person, reps

FIXTURE = Path(__file__).resolve().parents[3] / "frontend/src/test/live-parity.json"

FPS = 15
WIDTH, HEIGHT = 640, 480
# The landmarks either side reads: nose, ears, shoulders, elbows, wrists, hips.
JOINTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]
VISIBLE, HIDDEN = 0.99, 0.2
ANGLE_EVERY = 5  # raw elevation is stored for every 5th frame
# Standing still before the first repetition: live coaching starts counting only
# after its set-up check has held for 1.5 s.
LEAD_IN_S = 2.4
# The target angle of the exercise plan in every scenario: it sets the swing that
# counts as a repetition, on both sides (app/angles.py swing_for).
TARGET_DEG = 90
TEMPO = {"up_s": 1.2, "down_s": 1.2, "rest_s": 0.6}

# name -> what is recorded. `peaks` are the tops of the repetitions; the other
# keys go to person() (view, side, lean, hike, bend) or reps() (up_s, down_s).
SCENARIOS: dict[str, dict] = {
    "front_abduction_clean": {"exercise": "abduction", "peaks": [100, 100, 100]},
    "front_abduction_left_arm": {"exercise": "abduction", "peaks": [95, 100, 105], "side": "left"},
    "side_flexion_clean": {"exercise": "flexion", "peaks": [120, 120, 120], "view": "side"},
    "trunk_lean": {"exercise": "abduction", "peaks": [100, 100, 100], "lean": 20},
    "shoulder_hiking": {"exercise": "abduction", "peaks": [100, 100, 100], "hike": 30},
    "bent_elbow": {"exercise": "abduction", "peaks": [100, 100, 100], "bend": 65},
    "uneven_reps": {"exercise": "scaption", "peaks": [120, 120, 88, 120]},
    "fast_lowering": {"exercise": "abduction", "peaks": [100, 100, 100, 100],
                      "up_s": 2.0, "down_s": 0.6},
    # The person is lost for three frames on the way up in the second repetition.
    "tracking_gap": {"exercise": "abduction", "peaks": [100, 100, 100], "lost": (88, 91)},
    # The wrist is never seen, so the elbow cannot be judged.
    "wrist_hidden": {"exercise": "abduction", "peaks": [100, 100, 100], "bend": 65,
                     "hidden": [LANDMARKS["right"]["wrist"]]},
    # Two low repetitions, then two full ones: all four count, whatever follows them.
    "low_repetitions_first": {"exercise": "abduction", "peaks": [70, 72, 140, 140], "bend": 65},
    # The arm comes down only to 60 degrees between repetitions: each is still a
    # repetition, but its lowering does not pass the middle band, so it is not timed.
    "not_lowered_fully": {"exercise": "abduction", "peaks": [125, 125, 125], "floor": 60},
}


def landmarks(spec: dict) -> list[np.ndarray | None]:
    """One (11, 2) array of pixel positions per frame, rounded as they are stored;
    None where the person was not found."""
    spec = dict(spec)
    peaks, lost, floor = spec.pop("peaks"), spec.pop("lost", None), spec.pop("floor", None)
    for key in ("exercise", "hidden"):
        spec.pop(key, None)
    tempo = {k: spec.pop(k, v) for k, v in TEMPO.items()}
    angles = [5.0] * int(LEAD_IN_S * FPS) + reps(peaks, **tempo)
    if floor is not None:
        angles = [5.0] * int(LEAD_IN_S * FPS) + hovering(peaks, floor, **tempo)
    top = max(angles)
    out: list[np.ndarray | None] = [np.round(person(a, top, **spec)[JOINTS, :2], 1) for a in angles]
    if lost:
        for n in range(*lost):
            out[n] = None
    return out


def hovering(peaks, floor: float, up_s: float, down_s: float, rest_s: float, low: float = 5.0) -> list[float]:
    """Like reps(), but between two repetitions the arm comes down only to `floor`."""
    def glide(a: float, b: float, seconds: float) -> list[float]:
        return list(a + (b - a) * (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, int(seconds * FPS)))))

    out, at = [low] * int(rest_s * FPS), low
    for n, peak in enumerate(peaks):
        down_to = low if n == len(peaks) - 1 else floor
        out += glide(at, peak, up_s) + glide(peak, down_to, down_s)
        at = down_to
    return out + [low] * int(rest_s * FPS)


def video(frames: list[np.ndarray | None], hidden: list[int] = ()) -> VideoPose:
    """The recording as the service sees it. Landmarks that are not stored sit at
    the origin with no visibility; nothing reads them."""
    built = []
    for n, xy in enumerate(frames):
        image = None
        if xy is not None:
            image = np.zeros((33, 3))
            image[JOINTS, :2] = xy
            image[JOINTS, 2] = VISIBLE
            image[list(hidden), 2] = HIDDEN
        built.append(Frame(t_ms=int(n * 1000 / FPS), image=image))
    return VideoPose(fps=FPS, width=WIDTH, height=HEIGHT, frames=built)


def _px(v: float) -> float | int:
    return int(v) if float(v).is_integer() else float(v)


def _angle(x: float) -> float | None:
    return None if np.isnan(x) else round(float(x), 4)


def server_view(rec: VideoPose, exercise: str) -> dict:
    """What the service computes for one recording, in the terms live coaching has."""
    result = analyze(rec, exercise, target_deg=TARGET_DEG)
    series = smooth(side_series(rec, result.side))
    tracked = series[~np.isnan(series)]
    checks = {}
    for c in result.movement_checks:
        entry = {"status": c["status"]}
        if "value" in c:
            entry["value"] = c["value"]
        if c["status"] == "flagged":
            entry["reps"] = c["reps"]
        checks[c["check"]] = entry
    return {
        "side": result.side,
        "camera_view": result.camera_view,
        "rep_count": result.rep_count,
        "peak_angle_deg": result.peak_angle_deg,
        # The top of each repetition on the smoothed angle, as the checks use it.
        "rep_peaks_deg": [round(float(tracked[r.peak]), 2)
                          for r in segment_reps(series, swing_for(TARGET_DEG))],
        "quality_issues": result.quality_issues,
        "checks": checks,
    }


def scenario(name: str) -> dict:
    spec = SCENARIOS[name]
    frames = landmarks(spec)
    hidden = spec.get("hidden", [])
    rec = video(frames, hidden)
    return {
        "exercise": spec["exercise"],
        "hidden": hidden,
        "frames": [None if xy is None else [_px(v) for v in xy.ravel()] for xy in frames],
        # The unsmoothed elevation of each arm on every ANGLE_EVERY-th frame.
        "raw_angles_deg": {side: [_angle(x) for x in side_series(rec, side)[::ANGLE_EVERY]]
                           for side in LANDMARKS},
        "server": server_view(rec, spec["exercise"]),
    }


def build() -> dict:
    return {
        "about": "Written by services/cv-pipeline/tests/live_parity.py; do not edit by hand.",
        "checks_version": CHECKS_VERSION,
        "fps": FPS,
        "width": WIDTH,
        "height": HEIGHT,
        "joints": JOINTS,
        "visibility": {"seen": VISIBLE, "hidden": HIDDEN},
        "angle_every": ANGLE_EVERY,
        "target_deg": TARGET_DEG,
        "scenarios": {name: scenario(name) for name in SCENARIOS},
    }


def load(path: Path = FIXTURE) -> dict:
    return json.loads(path.read_text())


def stored_video(stored: dict) -> VideoPose:
    """A scenario of the stored file as a recording."""
    frames = [None if f is None else np.array(f).reshape(len(JOINTS), 2) for f in stored["frames"]]
    return video(frames, stored["hidden"])


def dump(fixture: dict) -> str:
    """Indented, with every list of numbers on one line: one frame per line."""
    text = json.dumps(fixture, indent=1)
    item = r"(?:-?\d+(?:\.\d+)?|null)"
    return re.sub(rf"\[\s+({item}(?:,\s+{item})*)\s+\]",
                  lambda m: "[" + re.sub(r"\s+", " ", m.group(1)) + "]", text) + "\n"


def main() -> None:
    fixture = build()
    FIXTURE.write_text(dump(fixture))
    frames = sum(len(s["frames"]) for s in fixture["scenarios"].values())
    print(f"{FIXTURE}: {len(fixture['scenarios'])} recordings, {frames} frames, "
          f"{FIXTURE.stat().st_size / 1024:.0f} KB")
    for name, s in fixture["scenarios"].items():
        flagged = [c for c, v in s["server"]["checks"].items() if v["status"] == "flagged"]
        print(f"  {name}: {s['server']['side']} {s['server']['camera_view']} "
              f"reps={s['server']['rep_count']} peaks={s['server']['rep_peaks_deg']} "
              f"flagged={flagged}")


if __name__ == "__main__":
    main()
