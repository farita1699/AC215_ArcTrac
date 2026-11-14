.PHONY: up down logs seed ingest sync-literature eval eval-feedback eval-cv eval-rehab24 finetune-yolo finetune-yolo-smoke test lint dev-backend dev-frontend dev-cv dev-agent clean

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

data-pull:  ## datasets and model files (the .dvc pointers); pipeline outputs come from make eval-cv
	$(DVC) pull -R data/raw models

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

UCO_INPUTS = data/raw/uco-phyrehab.dvc data/raw/ucophyrehab2_data.jsonl.dvc \
	models/pose_landmarker_lite.task.dvc models/pose_landmarker_full.task.dvc \
	models/pose_landmarker_heavy.task.dvc models/yolo26n-pose.pt.dvc \
	models/yolo26s-pose.pt.dvc models/yolo26m-pose.pt.dvc \
	models/movenet_lightning.tflite.dvc models/movenet_thunder.tflite.dvc

eval-cv:       ## score MediaPipe lite/full/heavy (and YOLO26-pose, MoveNet for comparison) through the CV pipeline on UCO -> docs/cv/eval_uco.md (dvc repro --pull; needs make data-pull)
	@$(DVC) status --quiet $(UCO_INPUTS) || { echo "UCO data, labels or model files differ from their committed pointers (partial pull or edited file): run make data-pull first. dvc repro would otherwise re-version them."; exit 1; }
	-$(DVC) pull uco-finetune  # the fine-tuned weights and their record (a frozen stage; see finetune-yolo)
	$(DVC) repro --pull uco-eval  # --pull: landmarks already pushed are downloaded, not re-extracted
	@sed -n '1,/^## What is compared/p' docs/cv/eval_uco.md && echo "full report: docs/cv/eval_uco.md"

REHAB24_INPUTS = data/raw/rehab24-6.dvc models/pose_landmarker_lite.task.dvc \
	models/pose_landmarker_full.task.dvc models/pose_landmarker_heavy.task.dvc \
	models/yolo26n-pose.pt.dvc models/yolo26s-pose.pt.dvc models/yolo26m-pose.pt.dvc \
	models/movenet_lightning.tflite.dvc models/movenet_thunder.tflite.dvc

eval-rehab24:  ## score MediaPipe lite/full/heavy (and YOLO26-pose, MoveNet for comparison) through the CV pipeline on REHAB24-6 arm abduction -> docs/cv/eval_rehab24.md (dvc repro --pull; needs make data-pull)
	@$(DVC) status --quiet $(REHAB24_INPUTS) || { echo "REHAB24-6 data or model files differ from their committed pointers (partial pull or edited file): run make data-pull first. dvc repro would otherwise re-version them."; exit 1; }
	$(DVC) repro --pull rehab24-eval  # --pull: landmarks already pushed are downloaded, not re-extracted
	@sed -n '1,/^## What is compared/p' docs/cv/eval_rehab24.md && echo "full report: docs/cv/eval_rehab24.md"

finetune-yolo: ## fine-tune YOLO26n-pose on UCO in a Vertex AI GPU job (team split's train folder; live in W&B ArcTrac) -> models/finetuned/, metrics/uco_finetune.json, recorded with dvc commit (frozen stage uco-finetune; needs gcloud auth login; then make data-push)
	uv run --locked --project services/cv-pipeline --extra eval python services/cv-pipeline/eval/vertex_finetune.py
	$(DVC) commit -f uco-finetune  # record the run in dvc.lock: the stage is frozen, so dvc repro never retrains

finetune-yolo-smoke: ## check the Vertex AI image, GPU, W&B key and outputs on random images (no UCO data; a few minutes)
	uv run --locked --project services/cv-pipeline --extra eval python services/cv-pipeline/eval/vertex_finetune.py --smoke

# ---- tests --------------------------------------------------------------------
test:          ## backend + agent + gateway tests (no docker or GCP needed)
	cd backend && uv run pytest -q
	cd services/agent && uv run --extra dev pytest -q
	cd frontend/gateway && uv run pytest -q

lint:
	cd backend && uv run ruff check app tests
	cd frontend/gateway && uv run ruff check .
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
