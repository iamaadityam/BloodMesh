# BloodMesh Progress

## Core
- [x] Schemas, entities, deterministic seed data and demo reset
- [x] Firestore persistence (Admin SDK, transactional commits, `_rev` optimistic concurrency, ID counters); in-memory store for tests
- [x] Routing providers and route constraints (demo estimate; opt-in Google Routes)
- [x] Shared feasibility checks and independent plan audit
- [x] Min-cost max-flow engine (OR-Tools SimpleMinCostFlow, NetworkX fallback); CP-SAT and baselines
- [x] Allocation breakdown with per-source selection reasons
- [x] Targeted donor alerts from unmet demand
- [x] Transfer workflow, ledger, reservations and audit trail; shadow mode blocks approval
- [x] WMA forecast API with held-out accuracy vs naive
- [x] Hour-stepped digital twin: 5 scenarios, 5 KPIs vs nearest-bank baseline
- [x] Network settings (traffic multiplier, blocked routes, shadow mode) stored in the database
- [x] Inventory feed connector (CSV/JSON, idempotent on external_ref)
- [x] Frontend: workflow strip, allocation table, donor alerts, forecast chart, twin/KPI view, shadow toggle, feed connector

## Verification (2026-12-09)
- [x] `ruff check backend tests`: clean
- [x] `pytest`: 47 passed (in-memory store)
- [x] Frontend `tsc -b`, `vitest run` (8 passed), `eslint` (0 errors; 2 pre-existing warnings), `vite build`
- [x] UI checked in a browser against the in-memory backend: plan run, breakdown, donor alerts, forecast, twin run, shadow toggle, feed sync
- [ ] Run against a real Firebase project (`make seed`, `make test-firestore`): waiting for project credentials
- [ ] Live Google routing: not exercised (no key configured)
