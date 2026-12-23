import json

from backend.app.routing.provider import selected_provider
from backend.app.services.state import build_state
from backend.app.simulation.benchmark import run_benchmark
from backend.app.store import SessionLocal

if __name__ == "__main__":
    db = SessionLocal()
    try:
        state = build_state(db, selected_provider())
        print(json.dumps(run_benchmark(state, "NORMAL", 10), indent=2))
    finally:
        db.close()
