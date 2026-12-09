PYTHON ?= python
.PHONY: install seed run test benchmark
install:
	$(PYTHON) -m pip install -r requirements.txt
seed:
	$(PYTHON) -m backend.app.models.state
run:
	$(PYTHON) -m uvicorn backend.app.api.main:app --host 127.0.0.1 --port 8000
test:
	$(PYTHON) -m ruff check backend tests
	$(PYTHON) -m pytest -q
benchmark:
	$(PYTHON) -m backend.app.simulation.cli
