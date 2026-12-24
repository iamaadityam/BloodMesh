.PHONY: install seed run run-memory test test-frontend test-firestore lint benchmark frontend deploy-rules

PYTHON ?= python
FIREBASE ?= npx --yes firebase-tools@15

install:
	$(PYTHON) -m pip install -r requirements.txt
	cd frontend && npm ci

seed:
	$(PYTHON) -m backend.app.seed

run:
	$(PYTHON) -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload

# No Firebase needed: in-process store, auto-seeded on startup, lost on exit.
run-memory:
	BLOODMESH_STORE=memory $(PYTHON) -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000

frontend:
	cd frontend && npm run dev

test:
	$(PYTHON) -m pytest

test-frontend:
	cd frontend && npx tsc -b && npx vitest run

# Same suite against your Firebase project (test_* collections, removed after each test).
test-firestore:
	BLOODMESH_TEST_STORE=firestore $(PYTHON) -m pytest

# Publish firestore.rules (deny all direct client access) to your Firebase project.
# The project id comes from .env, or from the environment.
deploy-rules:
	@project="$$($(PYTHON) -c 'import os, dotenv; dotenv.load_dotenv(".env"); print(os.getenv("FIREBASE_PROJECT_ID") or "", end="")')"; \
	if [ -z "$$project" ]; then echo "Set FIREBASE_PROJECT_ID in .env first." >&2; exit 1; fi; \
	$(FIREBASE) deploy --only firestore:rules --project "$$project"

lint:
	$(PYTHON) -m ruff check backend tests
	cd frontend && npx eslint .

benchmark:
	$(PYTHON) -m backend.app.benchmark_cli
