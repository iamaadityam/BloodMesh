<<<<<<< Updated upstream
<<<<<<< Updated upstream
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
=======
=======
>>>>>>> Stashed changes
# BloodMesh

**Intelligent blood supply chain optimization.**

BloodMesh connects hospitals and blood banks into one network and proposes how to move blood components between them, so a shortage at one facility can be met by surplus or soon-to-expire stock at another.

It is deterministic, algorithmic optimization. It is **not** a chatbot, it uses **no generative AI or LLM APIs**, and it is not a plain inventory dashboard.

> **Status:** MVP under active development. Demo data is synthetic. See [Project status](#project-status) for what is built.

---

## The problem

In a single city, some hospitals run short of blood components while other facilities discard units that expire unused. Facilities mostly manage inventory in isolation, so nobody sees the whole picture and transfers are arranged by phone call to the nearest bank, which is rarely the best choice for the network as a whole.

## What BloodMesh does

1. **Tracks inventory** by facility, component, blood group, expiry and release status.
2. **Forecasts** demand and shortage or wastage risk with weighted moving averages.
3. **Optimizes globally** with min-cost flow, solving all requests of a component together instead of one request at a time.
4. **Proposes** transfers with units, ETA, expiry and a plain-language explanation.
5. **Recommends targeted donations** when redistribution cannot cover demand.
6. **Requires approval.** Authorized staff approve or reject every plan. Nothing executes automatically.
7. **Stress-tests** the network in a discrete-event digital twin (emergency surge, demand spike, traffic disruption, mass expiry).

## Who it is for

Hospital and blood bank **operations and supply managers**, not clinicians. The interface uses plain operational language, for example: *"Send 6 platelet units from Bank A to Hospital X, arrives in 38 min, expires in 4 days."*

## Scope and safety boundaries

- **Logistics decision support only.** Clinical decisions remain with hospital staff.
- **No patient data.** BloodMesh never ingests patient-level information (no names, diagnoses, CBC values or other lab results). A clinician decides what a patient needs and requests it as a component and blood group, such as "6 units of platelets, A+". Do not add patient-identifying fields.
- **Not a clinical system.** Cross-matching and final acceptance stay with the receiving hospital's blood bank. Every transfer is shown as "proposed, subject to clinical verification".
- **No testing or screening.** Screening is modeled only as a released / not-released status supplied by the source facility. BloodMesh does not perform or interpret tests.

## Blood components

Components are optimized as separate commodities because they never substitute for each other.

| Component | Notes |
|---|---|
| Whole blood | ABO/Rh red-cell rules |
| Packed red cells | ABO/Rh red-cell rules; prefer exact group match to preserve universal-donor stock |
| Platelets | Very short shelf life, strict transit limit, ABO-identical preferred |
| Fresh frozen plasma | Reversed ABO compatibility logic |
| Cryoprecipitate | Configurable rule, default ABO-identical preferred |

> **Verify before real use.** Compatibility tables, shelf lives, storage classes and transit limits are seeded defaults held in configuration. They must be reviewed by a transfusion medicine professional and checked against local blood bank SOPs before any real-world use.

Unit status lifecycle: `quarantined → released → reserved → in_transit → delivered`, or `expired` / `discarded`. Only `released` units can be allocated.

## How the optimizer works

For each component type, BloodMesh solves one min-cost flow over a layered graph:

```
source → supply batches → demand nodes (hospital, blood group) → sink
                              plus an "unmet demand" slack arc per demand node
```

- An arc exists only if the batch is **compatible**, **released**, and **transport-feasible** (survives the transit time and does not expire before arrival).
- Capacity is batch units minus the facility's **emergency reserve floor** for that product.
- Integer cost combines traffic-aware travel time, a FEFO bonus (expiry urgency as fraction of shelf life remaining), a mismatch penalty for non-identical groups, and an urgency-tier weight on unmet demand.
- Unmet demand feeds **targeted donation recommendations** (component, group, units, facility).
- The optimizer is a pure, deterministic library with no I/O, so it is easy to test and simulate.

A component-aware **nearest-bank greedy baseline** is implemented for fair comparison. Details: [`docs/optimization-model.md`](docs/optimization-model.md).

## Measuring impact

Improvements are **hypotheses validated by simulation**, not claimed results. The evaluation compares the optimizer against the nearest-bank baseline on identical seeded inputs across multiple seeds, and reports mean and spread for:

- Blood wastage (per component and overall)
- Demand fulfilment
- Average delivery time
- Transport cost
- Inventory utilization

Results, including cases where the optimizer does not win, are written to `docs/evaluation.md` plus JSON/CSV by `make evaluate`. No numbers are quoted in this README until they come from that report.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind CSS, Recharts, Leaflet or Google Maps JS |
| Backend | Python 3.11+, FastAPI, Pydantic v2, SQLAlchemy, Alembic |
| Database | PostgreSQL (Supabase-compatible); SQLite for local tests |
| Optimization | OR-Tools (min-cost flow), NetworkX |
| Forecasting | Weighted moving averages (NumPy) |
| Routing | Google Maps Routes API `computeRouteMatrix`, with haversine fallback |
| Simulation | SimPy or a custom event queue |
| Tooling | pytest, ruff, mypy, vitest, eslint |

## Repository layout

```
bloodmesh/
  backend/app/{api,core,models,schemas,services,optimization,
               forecasting,routing,simulation,evaluation}/
  backend/tests/
  frontend/src/
  data/        # synthetic data generators and fixtures
  docs/        # architecture, optimization model, evaluation, demo walkthrough
  AGENTS.md  README.md  .env.example  Makefile
```

## Getting started

### Prerequisites

- Python 3.11+
- Node.js 18+
- PostgreSQL (optional for local use; SQLite works for tests and the demo)

### Setup

```bash
git clone <repo-url> bloodmesh
cd bloodmesh

cp .env.example .env        # then edit values as needed

# Backend
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
alembic upgrade head
cd ..

# Frontend
cd frontend && npm install && cd ..
```

### Run

```bash
make run        # starts backend and frontend
make seed       # loads reproducible synthetic demo data
make test       # backend and frontend tests
make lint       # ruff, mypy, eslint
make evaluate   # regenerates the evaluation report from scratch
```

> Command names reflect the planned Makefile. If a target is missing, check the project status below.

### Configuration

All secrets come from environment variables. Never commit `.env`.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL / Supabase connection string |
| `ROUTING_PROVIDER` | `google` or `haversine` |
| `GOOGLE_MAPS_API_KEY` | Required only when `ROUTING_PROVIDER=google` |
| `DEMO_CITY` | City used by the data generator (default: Delhi NCR) |

With no API key, BloodMesh falls back to haversine distance estimates, clearly labeled as estimates rather than traffic-aware ETAs.

## Demo data

All demo data is **synthetic** and reproducible from a seed. Facility locations are real-world-style coordinates for the configured city and are flagged **"verify before use"** in the data file. They do not represent real inventory, real hospitals' stock or real blood bank operations.

## API and approval workflow

REST endpoints cover facilities, inventory, requests, running optimization, plan retrieval, donation recommendations, forecasts, and approve/reject. Interactive docs are served at `/docs` (OpenAPI).

Approval uses a simple role field for the MVP. **Real authentication and authorization are out of scope** for this version and must be added before any real deployment.

## Demo walkthrough

A 5-minute live demo script is in [`docs/demo-walkthrough.md`](docs/demo-walkthrough.md). The suggested flow:

1. Show today's manager view: expiring units and shortages across the network.
2. Create a request (for example, red cells for a hospital) and run the optimizer.
3. Review the proposed split with ETA, expiry and the reasoning for each transfer.
4. Show a platelet request where one bank is excluded because its route is too long.
5. Approve the plan.
6. Run a digital twin scenario and compare optimizer against baseline.

## Project status

- [ ] Phase 0: Scaffold
- [ ] Phase 1: Domain model and synthetic data
- [ ] Phase 2: Routing service
- [ ] Phase 3: Optimization engine and baseline
- [ ] Phase 4: Forecasting
- [ ] Phase 5: API and approval workflow
- [ ] Phase 6: Digital twin and evaluation
- [ ] Phase 7: Frontend
- [ ] Phase 8: Hardening and demo

Tick each box only when the phase's tests pass and its docs are updated.

## Limitations

- Synthetic data only; no integration with real hospital or blood bank systems.
- Compatibility rules, shelf lives and transit limits are unverified defaults.
- Forecasting is intentionally simple (weighted moving averages) and will not capture rare events.
- Routing quality depends on the Google Maps Routes API; the offline fallback is an estimate.
- Approval roles are not real authentication.
- Evaluation reflects simulation behavior, not real-world outcomes. A field pilot would be needed to validate impact.
- Regulatory, privacy (including India's DPDP Act) and clinical governance review are required before any real deployment.

## Roadmap

Future scope, not yet built: regional and state-level coordination, partner system integrations, and additional component or product handling.

## Contributing

Work one phase at a time. Every change needs passing tests, lint and type checks, updated docs, and no committed secrets. Do not claim anything the code does not do.

## License

To be decided.

## Team

Team and contact details: _add here_.
<<<<<<< Updated upstream
>>>>>>> Stashed changes
=======
>>>>>>> Stashed changes
