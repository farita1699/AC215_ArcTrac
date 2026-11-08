.PHONY: up down logs seed ingest sync-literature eval eval-feedback test lint dev-backend dev-frontend dev-cv dev-agent clean

DVC = uvx --from "dvc[gs]==3.63.0" --with pathspec==0.12.1 dvc
.PHONY: data-version data-check data-status data-add data-push data-pull

data-version:  ## refresh the Git-managed corpus inventory and DVC dependency lock
	$(DVC) repro version-corpus

data-check:  ## fail if source/evaluation data differs from the committed inventory
	python3 scripts/data_version.py --check

data-status:
	$(DVC) status

data-add:  ## version a research dataset, e.g. make data-add DATA=data/raw/uco-phyrehab
	@test -n "$(DATA)" || (echo "Set DATA=data/raw/<dataset> or data/processed/<dataset>"; exit 1)
	$(DVC) add "$(DATA)"

data-push:
	$(DVC) push

data-pull:
	$(DVC) pull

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

RUNS ?= 3
eval-feedback:  ## score agent feedback vs the pose input (data/eval/feedback_cases.jsonl) -> docs/eval/ (RUNS=3)
	@mkdir -p docs/eval
	@m=$$(docker compose exec -T agent uv run --no-sync python -c "from app import llm; print('gemini' if llm.enabled() else 'template')"); \
	docker compose exec -T agent uv run --no-sync python -m app.evaluate_feedback /data/eval/feedback_cases.jsonl \
		--runs $(RUNS) --outputs /tmp/feedback_outputs.jsonl > docs/eval/feedback_$$m.md && \
	docker compose cp agent:/tmp/feedback_outputs.jsonl docs/eval/feedback_$$m.outputs.jsonl && \
	sed -n '1,/^## Per case/p' docs/eval/feedback_$$m.md && echo "full report: docs/eval/feedback_$$m.md"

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
