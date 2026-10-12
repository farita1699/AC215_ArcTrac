"""CV pipeline service.

Contract (mirrors backend/app/schemas.py::CVAnalyzeResponse):

    POST /analyze  multipart{video, exercise}  ->  {
        peak_angle_deg, mean_angle_deg, rep_count,
        quality_score (0-1), quality_issues[], angle_series[], model_version
    }

Pipeline: decode frames (~15 fps) -> MediaPipe Pose Landmarker -> shoulder
elevation angle per frame -> smoothing, peak, reps -> quality gate. See
app/pose.py (video -> landmarks) and app/analysis.py (landmarks -> metrics).
Flexion, abduction and scaption are supported; external rotation reports a
quality issue until it is implemented."""

import logging
import tempfile
import time
from pathlib import Path

from fastapi import FastAPI, File, Form, UploadFile
from pydantic import BaseModel

from app import analysis, pose

MODEL_VERSION = f"{pose.model_name()}-v1+{analysis.ANGLE_SOURCE}-angles-0.2"

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger(__name__)
app = FastAPI(title="ArcTrac CV Pipeline", version="0.2.0")


class AnalyzeResponse(BaseModel):
    peak_angle_deg: float
    mean_angle_deg: float
    rep_count: int
    quality_score: float
    quality_issues: list[str] = []
    angle_series: list[float] = []
    model_version: str


@app.get("/health")
def health():
    return {"status": "ok", "service": "cv-pipeline", "model_version": MODEL_VERSION}


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(video: UploadFile = File(...), exercise: str = Form(...)):
    suffix = Path(video.filename or "upload.mp4").suffix or ".mp4"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(await video.read())
        path = Path(tmp.name)
    try:
        start = time.perf_counter()
        try:
            result = analysis.analyze(pose.extract(path), exercise)
        except ValueError as exc:  # unreadable / unsupported file -> ask for a retake
            result = analysis.Analysis(quality_issues=[str(exc)])
        log.info(
            "analyzed %s (%s) in %.1fs: side=%s peak=%.1f reps=%d quality=%.2f issues=%s",
            video.filename, exercise, time.perf_counter() - start, result.side,
            result.peak_angle_deg, result.rep_count, result.quality_score, result.quality_issues,
        )
        return AnalyzeResponse(
            peak_angle_deg=result.peak_angle_deg,
            mean_angle_deg=result.mean_angle_deg,
            rep_count=result.rep_count,
            quality_score=result.quality_score,
            quality_issues=result.quality_issues,
            angle_series=result.angle_series,
            model_version=MODEL_VERSION,
        )
    finally:
        path.unlink(missing_ok=True)
