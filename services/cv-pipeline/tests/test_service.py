"""The service endpoints (app/main.py), called directly with the pose step replaced
by synthetic landmarks: no MediaPipe model, video file or HTTP client is needed."""

import asyncio
import io
from pathlib import Path

import pytest
from fastapi import HTTPException, UploadFile

from app import main, pose
from tests.test_analysis import reps, video

UPLOAD = b"not really a video"


def upload(name: str | None = "clip.mp4") -> UploadFile:
    return UploadFile(file=io.BytesIO(UPLOAD), filename=name)


def analyze(file: UploadFile, exercise: str, target: float | None = None) -> main.AnalyzeResponse:
    return asyncio.run(main.analyze(video=file, exercise=exercise, target_rom_deg=target))


def test_health_names_the_service_and_its_model_version():
    body = main.health()
    assert body == {"status": "ok", "service": "cv-pipeline", "model_version": main.MODEL_VERSION}
    assert pose.model_name() in main.MODEL_VERSION


def test_analyze_returns_the_measurements_and_deletes_its_copy_of_the_upload(monkeypatch):
    seen: list[Path] = []

    def fake_extract(path: Path, *args, **kwargs):
        seen.append(path)
        assert path.suffix == ".mov"  # the upload's extension, so the decoder can tell the format
        assert path.read_bytes() == UPLOAD
        return video(reps(5, 120))

    monkeypatch.setattr(pose, "extract", fake_extract)
    out = analyze(upload("arm.mov"), "flexion")

    assert out.rep_count == 5 and out.side == "right"
    assert out.peak_angle_deg == pytest.approx(120, abs=2)
    assert 0 < out.mean_angle_deg < out.peak_angle_deg
    assert out.quality_issues == [] and out.quality_score >= 0.6
    assert len(out.angle_series) > 0
    assert out.model_version == main.MODEL_VERSION
    assert {c["status"] for c in out.movement_checks} <= {"ok", "flagged", "not_assessed"}
    assert len(seen) == 1 and not seen[0].exists()


def test_the_plans_target_sets_what_counts_as_a_repetition(monkeypatch):
    """Raises of 25 degrees: repetitions for a patient whose target is 60 degrees
    (a swing of 20 counts), not for one whose target is 150 (40), nor without a plan (30)."""
    monkeypatch.setattr(pose, "extract", lambda path, *a, **k: video([10 + x for x in reps(4, 25)]))
    assert analyze(upload(), "abduction", target=60).rep_count == 4
    assert analyze(upload(), "abduction", target=150).rep_count == 0
    assert analyze(upload(), "abduction").rep_count == 0


@pytest.mark.parametrize("target", [0, -10, 201])
def test_a_target_that_is_not_an_angle_is_refused(target):
    with pytest.raises(HTTPException) as refused:
        analyze(upload(), "abduction", target=target)
    assert refused.value.status_code == 422


def test_an_upload_without_a_name_is_treated_as_mp4(monkeypatch):
    suffixes = []

    def fake_extract(path: Path, *args, **kwargs):
        suffixes.append(path.suffix)
        return video(reps(4, 90), side="left")

    monkeypatch.setattr(pose, "extract", fake_extract)
    out = analyze(upload(None), "abduction")
    assert suffixes == [".mp4"] and out.side == "left"


def test_an_unreadable_file_asks_for_a_retake_instead_of_failing(monkeypatch):
    seen: list[Path] = []

    def unreadable(path: Path, *args, **kwargs):
        seen.append(path)
        raise ValueError("could not read the video file")

    monkeypatch.setattr(pose, "extract", unreadable)
    out = analyze(upload(), "flexion")

    assert out.quality_issues == ["could not read the video file"]
    assert out.quality_score == 0 and out.rep_count == 0 and out.angle_series == []
    assert not seen[0].exists()


def test_the_upload_is_deleted_even_when_the_analysis_crashes(monkeypatch):
    seen: list[Path] = []

    def crash(path: Path, *args, **kwargs):
        seen.append(path)
        raise RuntimeError("model file missing")

    monkeypatch.setattr(pose, "extract", crash)
    with pytest.raises(RuntimeError, match="model file missing"):
        analyze(upload(), "flexion")
    assert not seen[0].exists()


def test_the_response_has_the_fields_the_backend_reads():
    # backend/app/schemas.py::CVAnalyzeResponse reads these names.
    assert set(main.AnalyzeResponse.model_fields) == {
        "peak_angle_deg", "mean_angle_deg", "rep_count", "quality_score", "quality_issues",
        "angle_series", "model_version", "side", "camera_view", "movement_checks"}
