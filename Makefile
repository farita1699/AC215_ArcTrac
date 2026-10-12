.PHONY: up down logs seed ingest sync-literature eval test lint dev-backend dev-frontend dev-cv dev-agent clean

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

sync-literature:  ## make the chunk table match data/literature (ARGS=--dry-run / --force)
	docker compose exec -T agent uv run --no-sync python -m app.sync /data/literature $(ARGS)

ingest: sync-literature  ## old name, same command

eval:          ## score retrieval on data/eval questions -> docs/retrieval/eval_<embedder>.md
	@mkdir -p docs/retrieval
	@e=$$(docker compose exec -T agent uv run --no-sync python -c "from app.rag import embedder; print(embedder())"); \
	docker compose exec -T agent uv run --no-sync python -m app.evaluate /data/eval/retrieval_questions.csv \
		--examples q01,q15 > docs/retrieval/eval_$$e.md && \
	sed -n '1,/^## Per question/p' docs/retrieval/eval_$$e.md && echo "full report: docs/retrieval/eval_$$e.md"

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
