"""CV pipeline service.

Contract (mirrors backend/app/schemas.py::CVAnalyzeResponse):

    POST /analyze  multipart{video, exercise, target_rom_deg?}  ->  {
        peak_angle_deg, mean_angle_deg, rep_count,
        quality_score (0-1), quality_issues[], angle_series[], model_version,
        side, camera_view, movement_checks[]
    }

Pipeline: decode frames (~15 fps) -> MediaPipe Pose Landmarker -> shoulder
elevation angle per frame -> smoothing, peak, reps -> quality gate, plus
movement checks (trunk lean, shoulder hiking, bent elbow, uneven reps, fast
lowering). See app/pose.py (video -> landmarks), app/analysis.py (landmarks ->
metrics) and app/movement.py (landmarks -> movement checks).
`target_rom_deg` is the target angle of the patient's exercise plan, when there is
one: it sets how large a swing of the arm counts as a repetition (app/angles.py).
Flexion, abduction and scaption are supported; external rotation reports a
quality issue until it is implemented."""

import logging
import tempfile
import time
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from app import analysis, angles, movement, pose

MODEL_VERSION = (
    f"{pose.model_name()}-v1+{analysis.ANGLE_SOURCE}-angles-0.2+{angles.REPS_VERSION}"
    f"+{movement.CHECKS_VERSION}"
)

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
    side: str | None = None  # the arm that moved: "left" / "right"
    camera_view: str | None = None  # front / side / oblique / unknown
    movement_checks: list[dict] = []  # app/movement.py


@app.get("/health")
def health():
    return {"status": "ok", "service": "cv-pipeline", "model_version": MODEL_VERSION}


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(video: UploadFile = File(...), exercise: str = Form(...),
                  target_rom_deg: float | None = Form(None)):
    if target_rom_deg is not None and not 0 < target_rom_deg <= 200:
        raise HTTPException(422, "target_rom_deg must be above 0 and at most 200 degrees")
    suffix = Path(video.filename or "upload.mp4").suffix or ".mp4"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(await video.read())
        path = Path(tmp.name)
    try:
        start = time.perf_counter()
        try:
            result = analysis.analyze(pose.extract(path), exercise, target_deg=target_rom_deg)
        except ValueError as exc:  # unreadable / unsupported file -> ask for a retake
            result = analysis.Analysis(quality_issues=[str(exc)])
        flagged = [c["check"] for c in result.movement_checks if c["status"] == "flagged"]
        log.info(
            "analyzed %s (%s) in %.1fs: side=%s view=%s peak=%.1f reps=%d quality=%.2f "
            "issues=%s flagged=%s",
            video.filename, exercise, time.perf_counter() - start, result.side,
            result.camera_view, result.peak_angle_deg, result.rep_count, result.quality_score,
            result.quality_issues, flagged,
        )
        return AnalyzeResponse(
            peak_angle_deg=result.peak_angle_deg,
            mean_angle_deg=result.mean_angle_deg,
            rep_count=result.rep_count,
            quality_score=result.quality_score,
            quality_issues=result.quality_issues,
            angle_series=result.angle_series,
            model_version=MODEL_VERSION,
            side=result.side,
            camera_view=result.camera_view,
            movement_checks=result.movement_checks,
        )
    finally:
        path.unlink(missing_ok=True)
