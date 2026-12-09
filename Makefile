.PHONY: install seed run test benchmark

install:
	python -m pip install -r requirements.txt

seed:
	python -m backend.app.seed

run:
	python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload

test:
	python -m pytest

benchmark:
	python -m backend.app.benchmark_cli

