import json

from backend.app.db import SessionLocal, init_db
from backend.app.routing.provider import selected_provider
from backend.app.services.state import build_state
from backend.app.simulation.benchmark import run_benchmark

if __name__ == "__main__":
    init_db()
    db = SessionLocal()
    try:
        state = build_state(db, selected_provider())
        print(json.dumps(run_benchmark(state, "NORMAL", 10), indent=2))
    finally:
        db.close()
