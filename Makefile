.PHONY: up down logs seed ingest test lint dev-backend dev-frontend dev-cv dev-agent clean

# ---- one-command run ----------------------------------------------------------
up:            ## build + start the whole stack
	docker compose up --build -d
	@echo "frontend: http://localhost:3000   api docs: http://localhost:8000/docs"

down:
	docker compose down

logs:
	docker compose logs -f --tail=100

seed:          ## create the demo patient + plan (idempotent)
	docker compose exec backend uv run --no-sync python -m app.seed

ingest:        ## embed data/literature/*.md into pgvector
	docker compose exec agent uv run --no-sync python -m app.ingest /data/literature

# ---- tests --------------------------------------------------------------------
test:          ## backend + agent tests (no docker or GCP needed)
	cd backend && uv run pytest -q
	cd services/agent && uv run --extra dev pytest -q

lint:
	cd backend && uv run ruff check app tests
	cd frontend && npm run lint

# ---- local dev (hot reload; run db via docker) --------------------------------
dev-db:
	docker compose up -d db

dev-backend:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

dev-cv:
	cd services/cv-pipeline && uv run uvicorn app.main:app --reload --port 8001

dev-agent:
	cd services/agent && uv run uvicorn app.main:app --reload --port 8002

dev-frontend:
	cd frontend && npm run dev

clean:
	docker compose down -v
