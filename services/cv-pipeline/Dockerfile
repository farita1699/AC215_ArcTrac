FROM python:3.12-slim

# MediaPipe and its OpenCV load GL/EGL libraries even when nothing is drawn on
# screen; the slim image lacks them.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libegl1 libgles2 libglib2.0-0 libxcb1 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1
WORKDIR /app

# Pose Landmarker model, pinned to release 1 so the same video always gives the
# same angles. Build with --build-arg POSE_MODEL=lite|full|heavy to compare.
ARG POSE_MODEL=full
ADD https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${POSE_MODEL}/float16/1/pose_landmarker_${POSE_MODEL}.task /models/
ENV ARCTRAC_POSE_MODEL=/models/pose_landmarker_${POSE_MODEL}.task

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app ./app
RUN uv sync --frozen --no-dev
EXPOSE 8001
CMD ["uv", "run", "--no-sync", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
