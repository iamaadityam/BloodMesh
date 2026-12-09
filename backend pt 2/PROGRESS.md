# BloodMesh Backend Progress

## Core
- [x] Start progress checklist
- [x] Inspect repository instructions and backend skill
- [x] Create schemas, database models, deterministic seed data, and demo reset
- [x] Implement routing providers and route constraints
- [x] Implement shared feasibility checks, plan audit, CP-SAT optimizer, and baselines
- [x] Implement transfer workflow, ledger, reservations, and audit trail
- [x] Implement API contract, role-scoped endpoints, dashboard, risks, and optimization history
- [x] Implement forecasting helpers and chronological backtest
- [ ] Implement full 1-hour event simulator; current benchmark compares seeded copied-state plans and calculates metrics
- [x] Implement copied-state synthetic benchmark and CSV export
- [x] Write README, algorithm, and limitations docs
- [x] Add tests for compatibility, optimizer constraints, forecasts, workflow, routing parsing, role scope, roster, and contract additions
- [ ] Run server and record actual outcomes — launch attempted; blocked importing SQLAlchemy's `_immutabledict_cy` because Windows Application Control denied the compiled extension.

## Verification
- [x] Run formatting/lint checks — `ruff check backend tests` and `ruff format --check backend tests` passed; `compileall -q backend tests` passed.
- [x] Run available tests and record results — focused pure checks passed (5 compatibility/forecast/routing + 4 feasibility checks); full pytest collection is blocked in database tests by the SQLAlchemy extension policy denial.
- [ ] Measure default optimizer runtime — unavailable because the server/CP-SAT runtime could not be launched in this environment.
- [ ] Run benchmark and record measured headline metrics — unavailable because database-backed app startup is blocked; no metrics are reported as measured.
- [x] Verify live Google routing is explicitly unexercised without a configured key — no key configured; only mocked response parsing was tested.

## Environment blockers and measured results
- Python available in this environment: 3.14.7; the requested Python 3.12 interpreter is not installed here.
- `ruff check backend tests`: passed. `ruff format --check backend tests`: 23 files already formatted. `python -m compileall -q backend tests`: passed.
- Focused pytest results: 5 passed in compatibility, forecasting, and mocked Google parsing; 4 passed in selected shared-feasibility checks. A broader selected optimizer attempt reported 10 passed and 6 failed; the failures reached CP-SAT and then hit a pandas native-extension import error in this environment.
- Full `pytest -q` stops during collection of `test_role_auth.py` and `test_workflow.py`: SQLAlchemy's `_immutabledict_cy` fails to load because Windows Application Control blocks the compiled extension. Additional optimizer cases that import CP-SAT are also blocked by the environment's pandas native-extension import failure.
- Server launch was attempted with Uvicorn and stopped at the same SQLAlchemy extension import error. Consequently no default-dataset optimizer runtime or benchmark headline numbers were measured.
- Google Routes live calls were not exercised; only the mocked parser test ran.
