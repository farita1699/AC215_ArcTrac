"""CV pipeline service.

Contract (mirrors backend/app/schemas.py::CVAnalyzeResponse):

    POST /analyze  multipart{video, exercise}  ->  {
        peak_angle_deg, mean_angle_deg, rep_count,
        quality_score (0-1), quality_issues[], angle_series[], model_version
    }

Milestone 2 ships a STUB that returns plausible synthetic numbers so the full
app runs end-to-end. Replace `estimate_angles()` with the real pose pipeline
(decode frames -> keypoints -> shoulder joint angle per frame -> rep
segmentation) and `assess_quality()` with the gating logic (person visible,
camera angle, occlusion, duration)."""

import hashlib
import math
import tempfile
from pathlib import Path

import numpy as np
from fastapi import FastAPI, File, Form, UploadFile
from pydantic import BaseModel

MODEL_VERSION = "stub-0.1"

app = FastAPI(title="ArcTrac CV Pipeline", version="0.1.0")


class AnalyzeResponse(BaseModel):
    peak_angle_deg: float
    mean_angle_deg: float
    rep_count: int
    quality_score: float
    quality_issues: list[str] = []
    angle_series: list[float] = []
    model_version: str


def estimate_angles(video_path: Path, exercise: str) -> np.ndarray:
    """Return the shoulder angle (degrees) per sampled frame.

    STUB: deterministic synthetic waveform seeded by file hash so repeated
    uploads of the same file give the same answer (useful for demos/tests)."""
    seed = int(hashlib.sha256(video_path.read_bytes()[:1_000_000]).hexdigest(), 16) % 2**32
    rng = np.random.default_rng(seed)
    reps = int(rng.integers(6, 12))
    peak = float(rng.uniform(70, 135))
    t = np.linspace(0, reps * 2 * math.pi, reps * 30)
    series = peak * (0.5 - 0.5 * np.cos(t)) + rng.normal(0, 2.0, t.shape)
    return np.clip(series, 0, 180)


def assess_quality(video_path: Path, series: np.ndarray) -> tuple[float, list[str]]:
    """STUB quality gate. Real version checks: person detected in >=90% of
    frames, keypoint confidence, camera orientation, min duration."""
    issues: list[str] = []
    size = video_path.stat().st_size
    if size < 1024:
        issues.append("video too short or empty")
    score = 0.95 if not issues else 0.3
    return score, issues


def count_reps(series: np.ndarray) -> int:
    """Count peaks above half of max with a simple threshold crossing."""
    if series.size == 0:
        return 0
    thr = series.max() * 0.5
    above = series > thr
    return int(np.sum(above[1:] & ~above[:-1]))


@app.get("/health")
def health():
    return {"status": "ok", "service": "cv-pipeline", "model_version": MODEL_VERSION}


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(video: UploadFile = File(...), exercise: str = Form(...)):
    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp:
        tmp.write(await video.read())
        path = Path(tmp.name)
    try:
        series = estimate_angles(path, exercise)
        quality, issues = assess_quality(path, series)
        return AnalyzeResponse(
            peak_angle_deg=round(float(series.max()), 1),
            mean_angle_deg=round(float(series.mean()), 1),
            rep_count=count_reps(series),
            quality_score=quality,
            quality_issues=issues,
            angle_series=[round(float(x), 1) for x in series[::5]],
            model_version=MODEL_VERSION,
        )
    finally:
        path.unlink(missing_ok=True)
