# Stage 1: build static assets
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: the gateway (gateway/app.py) serves the app, asks for the access code and
# proxies /api to the backend. BACKEND_URL defaults to docker compose's backend;
# ACCESS_CODE unset = no code needed (local development).
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1 \
    BACKEND_URL=http://backend:8000 STATIC_DIR=/app/dist
WORKDIR /app
COPY gateway/pyproject.toml gateway/uv.lock ./
RUN uv sync --frozen --no-dev
COPY gateway/app.py ./
COPY --from=build /app/dist ./dist
EXPOSE 80
# --proxy-headers: behind Cloud Run's HTTPS front end, so the access cookie is Secure.
CMD ["uv", "run", "--no-sync", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "80", \
     "--proxy-headers", "--forwarded-allow-ips", "*"]
