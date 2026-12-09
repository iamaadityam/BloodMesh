# BloodMesh Backend

Offline decision-support demo for a fictional Delhi NCR blood redistribution network. The seeded institution names and inventory are synthetic. Coordinates are approximate real-area references and are marked **verify before use** in [data/institutions.json](data/institutions.json). This is not a clinical system; qualified staff retain compatibility, crossmatch, and all clinical decisions. Recommendations do not alter inventory until a human approves them.

## Requirements

Python 3.12, pip, and GNU Make. The app uses SQLite locally and needs no API keys. For a clean install:

```sh
make install
make seed
make run
```

Open [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs). CORS allows `http://localhost:5173`.

`make test` runs pytest. `make benchmark` runs the seeded NORMAL comparison (10 seeds; up to 50 through the API). Set environment variables from `.env.example` as needed; `ROUTING_MODE=google` only selects Google Routes when `GOOGLE_MAPS_SERVER_API_KEY` is set. A missing key selects the demo estimate. Google requests are never silently described as live when the demo provider is active.

## Demo workflow

- `POST /api/demo/reset` with `{"seed":42}` rebuilds the synthetic network.
- `POST /api/optimization/run` runs BLOODMESH by default; select a baseline strategy to compare.
- Review each recommendation and explicitly approve it with a FEE or CREDIT settlement.
- Dispatch and receipt require the documented checklists. Approval reserves inventory; dispatch removes units from local inventory while in transit; receipt creates destination stock and fulfills the request.
- Every `/api` request requires `X-Role` and `X-Institution-Id`. Demo role switching is not real authentication. Hospitals see and create requests for themselves and confirm their own incoming deliveries. Blood banks see and manage their own stock and outgoing transfers. Only NETWORK_ADMIN can run optimization, disruptions, benchmarks, or reset the demo.
- `GET /api/optimization?limit=10` lists recent runs; `GET /api/optimization/latest` returns the newest run or 404. An SOS request returns both the request and its triggered run.

All API responses include `X-Data-Classification: synthetic`. The demo never stores patient-identifiable data.

## Commands

```sh
make install      # editable package plus development tools
make seed         # default deterministic seed 42
make run          # localhost:8000
make test         # pytest
make benchmark    # 10 seeded NORMAL runs
```

For a Python 3.12 interpreter not named `python`, set `PYTHON` in your shell and invoke the equivalent `$PYTHON -m pip install -r requirements.txt`, `$PYTHON -m backend.app.seed`, and `$PYTHON -m uvicorn backend.app.main:app --reload`.

## Layout

- `backend/app/optimization/`: pure Python feasibility, independent audit, CP-SAT and baseline strategies.
- `backend/app/routing/`: deterministic demo estimates and an opt-in Google Routes API adapter.
- `backend/app/services/workflow.py`: approval, reservation, dispatch, receipt, cancellation, and audit trail.
- `backend/app/forecasting/`: weighted moving average, exponential smoothing, chronological backtest metrics.
- `backend/app/simulation/`: copied-state seeded comparison and safe CSV export.
- `docs/ALGORITHM.md`, `docs/LIMITATIONS.md`: objectives, assumptions, and limits.
