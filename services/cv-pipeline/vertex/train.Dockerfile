# Training image for Vertex AI. eval/vertex_finetune.py builds it with Cloud Build.
#
# The build context is the launcher's curated tarball, which mirrors the repo: an explicit
# allowlist of code and DVC pointer files, with no data, weights or secrets. Do not build
# this image from the repo root. Even then, only the paths copied below would enter the
# image, and no data among them. At run time vertex/entrypoint.sh pulls the training data
# and base weights from the DVC remote; none of them are baked in.
FROM python:3.12.16-slim-trixie

# MediaPipe and OpenCV load GL/EGL libraries even when nothing is drawn. The same line
# is in the service's Dockerfile.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libegl1 libgles2 libglib2.0-0 libxcb1 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.12.23 /uv /uvx /usr/local/bin/
# UV_NO_SYNC: nothing may re-sync the environment. A sync would put back uv.lock's
# CPU-only torch. UV_NO_CACHE: the image carries no uv cache.
# NVIDIA_* and /usr/local/nvidia: where GPU hosts mount the driver and nvidia-smi.
ENV UV_NO_SYNC=1 UV_NO_CACHE=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1 \
    UV_PYTHON_DOWNLOADS=never UV_TOOL_DIR=/opt/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin \
    NVIDIA_VISIBLE_DEVICES=all NVIDIA_DRIVER_CAPABILITIES=compute,utility \
    PATH=/usr/local/nvidia/bin:$PATH \
    LD_LIBRARY_PATH=/usr/local/nvidia/lib64:/usr/local/nvidia/lib \
    WANDB_DIR=/tmp/wandb DVC_NO_ANALYTICS=1
WORKDIR /repo/services/cv-pipeline

# First the locked eval environment without torch. Then the same torch and torchvision
# versions as uv.lock, built for CUDA 13.2 (uv.lock pins the CPU builds on Linux).
# Never run `uv sync` after this step.
COPY services/cv-pipeline/pyproject.toml services/cv-pipeline/uv.lock ./
RUN uv sync --frozen --no-dev --extra eval --no-install-project \
        --no-install-package torch --no-install-package torchvision \
    && uv pip install --python .venv/bin/python --torch-backend cu132 \
        torch==2.15.0 torchvision==0.29.2

# DVC at the Makefile's version, installed as a tool on PATH (it is not a project dependency).
RUN uv tool install "dvc[gs]==3.63.0" --with pathspec==0.12.1

COPY services/cv-pipeline/app ./app
COPY services/cv-pipeline/eval ./eval
COPY services/cv-pipeline/vertex ./vertex
COPY params.yaml dvc.yaml dvc.lock .dvcignore /repo/
COPY .dvc/config /repo/.dvc/config
COPY data/splits/*.json /repo/data/splits/
COPY models/*.dvc /repo/models/

# The image has no .git, so DVC runs without git. Then an import check that the code
# and CUDA torch load (no GPU is needed to import).
WORKDIR /repo
RUN dvc config --local core.no_scm true \
    && dvc --version \
    && cd services/cv-pipeline \
    && YOLO_OFFLINE=1 YOLO_CONFIG_DIR=/tmp/ultralytics-build .venv/bin/python -c \
        "import cv2, mediapipe, torch, torchvision, ultralytics, wandb, yaml; \
import eval.uco_finetune; \
print('torch', torch.__version__, 'CUDA', torch.version.cuda, 'torchvision', \
torchvision.__version__, 'ultralytics', ultralytics.__version__); \
assert torch.version.cuda, 'torch is a CPU-only build'" \
    && rm -rf /tmp/ultralytics-build

ENTRYPOINT ["bash", "/repo/services/cv-pipeline/vertex/entrypoint.sh"]
