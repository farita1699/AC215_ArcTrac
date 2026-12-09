"""The parity fixture shared with live coaching (tests/live_parity.py) is current:
what it stores is what this service computes today. The browser side tests its own
code against the same file (frontend/src/live/parity.test.ts)."""

import json

import numpy as np
import pytest

from app.analysis import side_series
from app.angles import LANDMARKS
from app.movement import CHECKS, CHECKS_VERSION
from tests import live_parity

OUT_OF_DATE = ("frontend/src/test/live-parity.json no longer matches this service. If the "
               "change is meant, write it again (make live-parity) and make live coaching "
               "follow (frontend/src/live).")


@pytest.fixture(scope="module")
def stored() -> dict:
    assert live_parity.FIXTURE.is_file(), "run make live-parity"
    return live_parity.load()


def test_the_file_covers_the_scenarios_of_the_generator(stored):
    assert list(stored["scenarios"]) == list(live_parity.SCENARIOS), OUT_OF_DATE
    assert stored["checks_version"] == CHECKS_VERSION, OUT_OF_DATE
    assert (stored["fps"], stored["width"], stored["height"]) == (
        live_parity.FPS, live_parity.WIDTH, live_parity.HEIGHT)
    assert stored["joints"] == live_parity.JOINTS
    assert stored["visibility"] == {"seen": live_parity.VISIBLE, "hidden": live_parity.HIDDEN}


@pytest.mark.parametrize("name", list(live_parity.SCENARIOS))
def test_stored_landmarks_are_the_generators(stored, name):
    kept = stored["scenarios"][name]["frames"]
    made = live_parity.landmarks(live_parity.SCENARIOS[name])
    assert len(kept) == len(made), OUT_OF_DATE
    for n, (k, m) in enumerate(zip(kept, made, strict=True)):
        assert (k is None) == (m is None), f"frame {n}: {OUT_OF_DATE}"
        if m is not None:
            # One decimal is stored; a sine that rounds the other way on another
            # machine may move a value by that much.
            assert np.allclose(np.array(k), m.ravel(), atol=0.11), f"frame {n}: {OUT_OF_DATE}"


@pytest.mark.parametrize("name", list(live_parity.SCENARIOS))
def test_stored_results_are_what_the_service_computes(stored, name):
    """From the landmarks IN THE FILE, so the comparison does not depend on how
    this machine rounds the generator's trigonometry."""
    kept = stored["scenarios"][name]
    rec = live_parity.stored_video(kept)
    now = live_parity.server_view(rec, kept["exercise"])
    then = kept["server"]
    for key in ("side", "camera_view", "rep_count", "quality_issues", "checks"):
        assert now[key] == then[key], f"{key}: {OUT_OF_DATE}"
    assert now["peak_angle_deg"] == pytest.approx(then["peak_angle_deg"], abs=0.05), OUT_OF_DATE
    assert now["rep_peaks_deg"] == pytest.approx(then["rep_peaks_deg"], abs=0.005), OUT_OF_DATE
    for side in LANDMARKS:
        raw = [live_parity._angle(x) for x in side_series(rec, side)[::stored["angle_every"]]]
        assert raw == pytest.approx(kept["raw_angles_deg"][side], abs=1e-4, nan_ok=True), OUT_OF_DATE


def test_the_scenarios_show_every_check_flagged_and_clear(stored):
    """The file is only worth comparing against if each check is seen both ways."""
    statuses: dict[str, set[str]] = {c.__name__: set() for c in CHECKS}
    for s in stored["scenarios"].values():
        for check, result in s["server"]["checks"].items():
            statuses[check].add(result["status"])
    for check, seen in statuses.items():
        assert {"flagged", "ok"} <= seen, f"{check} is only ever {sorted(seen)}"
    views = {s["server"]["camera_view"] for s in stored["scenarios"].values()}
    sides = {s["server"]["side"] for s in stored["scenarios"].values()}
    assert views >= {"front", "side"} and sides == {"left", "right"}
    assert any(None in s["frames"] for s in stored["scenarios"].values())


def test_the_file_is_as_the_generator_writes_it(stored):
    """One frame per line, so a change shows as the frames that changed."""
    text = live_parity.FIXTURE.read_text()
    assert live_parity.dump(stored) == text
    assert json.loads(text) == stored
    assert len(text.splitlines()) > sum(len(s["frames"]) for s in stored["scenarios"].values())
