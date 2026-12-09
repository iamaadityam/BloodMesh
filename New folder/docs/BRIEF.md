# BloodMesh Backend: build brief (4-hour hackathon, India)
The repo is empty. Build the complete backend from scratch and run it. Work autonomously and do not stop between steps. Keep PROGRESS.md updated with a checklist. If time is short, cut stretch items first, never the core. Do not claim anything works unless you ran it.
## Product
Software-only blood redistribution platform for a synthetic Delhi NCR network of 15 fictional blood banks and hospitals. It redistributes existing, eligible blood so shortages are met by surplus and near-expiry stock elsewhere. Deterministic optimization, no LLM or generative AI, no chatbot, no blockchain, no hardware.
## Hard rules
- Every metric comes from real code execution. Never hardcode improvements, solver outputs or benchmark numbers.
- Runs fully offline with no API keys.
- Synthetic inventory is always labelled synthetic. Never present it as a real hospital's stock. Institution names are fictional; coordinates are real-area approximations flagged "verify before use" in data/institutions.json.
- No patient-identifiable data. Recommendations never change inventory until a human approves.
- This is decision support. Compatibility, crossmatch and clinical decisions are made by qualified staff.
## Stack
Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 with SQLite (create_all, no Alembic), OR-Tools CP-SAT, NetworkX, NumPy, pytest, ruff. CORS enabled for http://localhost:5173. Provide a Makefile with: make install, seed, run, test, benchmark. Provide .env.example.
## Layout
backend/app/{api, models, schemas, services, optimization, forecasting, routing, simulation}/
The optimization package is pure Python (no DB or HTTP imports) so it is unit-testable.
Implement the API exactly as in the API CONTRACT at the bottom. OpenAPI docs at /docs.
## Domain model
- Components: RBC (shelf life 42 days, max transit 6 h) and PLATELETS (5 days, max transit 2 h) are fully working. PLASMA and CRYO exist in the enum and schema and in a component config table (shelf life, max transit, storage note), but are not seeded and not demoed. Put these values in one config module marked "illustrative, verify with a licensed blood bank".
- Eight ABO/Rh groups. Compatibility table in one module with unit tests for every donor/recipient pair. Two modes:
  - STRICT (default): exact group match only.
  - COMPATIBLE: standard red-cell substitution allowed, with a penalty that preserves O- and O+, and transfers flagged requires_clinical_approval=true. Platelets: exact match only in both modes.
- Inventory batches (not individual units): institution, component, group, phenotype_tags (e.g. "KELL_NEG", "BOMBAY", "IRRADIATED", "LEUKOREDUCED"), quantity_total/available/reserved, collected_at, expires_at, screening_status. Only CLEARED batches are transferable; TESTING, QUARANTINED and REACTIVE are never allocated.
- Requests may include required_phenotype_tags. A batch is eligible only if it carries all required tags. Seed a few rare-tag requests and a few rare-tag batches, so the model shows a rare unit being found across the network.
- Reserve policies: per institution/component/group, minimum_reserve + safety_buffer. Source stock may never go below this.
- Institutions: operating_status, licence_valid (unlicensed or unavailable institutions never participate), transport_available.
- Urgency set by staff (ROUTINE/URGENT/CRITICAL), never inferred.
- Settlement per transfer, chosen at approval:
  - FEE: record a processing fee in INR per unit per component from the config table (illustrative, verify with NBTC/state guidance).
  - CREDIT: record an in-kind obligation (units owed by receiver to sender, same component).
  - /ledger returns pair balances and total fees. Do not call fees "prices"; blood is not sold.
- Audit log every state change, approval, inventory edit and disruption.
- DB constraints and transactions: no negative stock, available + reserved <= total, no double allocation. A unit cannot be available, reserved and dispatched at once.
## Seed data (deterministic, seeded RNG, default seed 42)
15 fictional institutions (8 blood banks and 7 hospitals), about 1,000-1,500 units of RBC and PLATELETS across multiple batches with varied expiry. Include surplus banks, banks with predicted shortages, one critical shortage, near-expiry batches, a couple of batches in TESTING or QUARANTINED, one unlicensed institution, one UNAVAILABLE institution, and some blocked routes. 90 days of synthetic consumption history. A default scenario in which several requests compete for scarce platelets, so greedy visibly does worse. Generate it from seeded inputs, not hardcoded outputs. POST /demo/reset restores it.
## Routing
RoutingProvider interface.
- DemoRoutesProvider (default): deterministic distance and ETA from haversine x a road factor, with a synthetic time-of-day traffic model and a traffic_multiplier. Reports routing_source="demo_estimate". Never claim it is live.
- GoogleRoutesProvider: Routes API computeRouteMatrix with a field mask, server-side key from GOOGLE_MAPS_SERVER_API_KEY, candidate prefiltering, batching, caching, error handling. Used only when ROUTING_MODE=google and a key exists. Never silently fall back while claiming live data. Test response parsing with mocked HTTP. In the final report, state that live Google was not exercised if there is no key.
## Optimizer
Shared module feasibility.py defines every hard constraint once. Both the baselines and CP-SAT use it, and an independent audit_plan(plan, state) function re-checks every plan from every strategy. Tests assert zero violations.
Hard constraints, never relaxed:
1. Only CLEARED, unexpired, unreserved stock; only operational, licensed, transport-capable institutions
2. Component and group match under the active compat_mode; required phenotype tags present
3. Source keeps its reserve + safety buffer
4. Arrival before request required_by
5. Batch remains valid through transit + a receiving buffer (default 2 h); transit within the component's max transit time
6. Only permitted (non-blocked) routes
7. No over-allocation of a request or a batch; dispatched or approved transfers are immutable during re-optimization
8. A proactive near-expiry transfer requires plausible consumption at the receiver before expiry (receiver historical weighted-moving-average demand x remaining shelf life >= units sent + its own existing stock of that type)
BLOODMESH strategy: CP-SAT, integer x[batch, request], binary shipment-open variables per (source, destination) with fixed cost, unmet variables. Lexicographic stages, each stage constraining the previous best value:
  1 unmet CRITICAL, 2 unmet URGENT, 3 unmet ROUTINE, 4 near-expiry units left unallocated (expiry-risk proxy), 5 transport time + processing fee + fixed shipment cost, 6 number of shipments, 7 substitution penalty (O- preservation).
Fixed seed, num_workers=1, overall time budget split across stages. Report OPTIMAL only when every stage proved optimal; otherwise FEASIBLE; INFEASIBLE or UNKNOWN as appropriate. Never relabel a timeout as optimal. Return unmet demand with a reason, never hide it.
NEAREST_FIRST: requests by urgency then deadline; for each, nearest feasible source (by ETA), FEFO within source. FEFO_ONLY: ignore distance, choose earliest-expiring feasible batch. INDEPENDENT: no transfers, local stock only. Do not handicap baselines.
Every transfer gets a deterministic explanation built from the actual checks (why this source, units retained, deadline margin, expiry margin, which alternatives were infeasible and why). Never invent reasoning.
## Workflow
RECOMMENDED -> APPROVED -> DISPATCHED -> RECEIVED, plus REJECTED / CANCELLED / EXPIRED.
- Approve: revalidate stock, expiry, screening and request status; reject stale recommendations with 409; atomically reserve; idempotent (a repeat does not reserve twice).
- Dispatch: requires the checklist; moves units to in-transit keeping batch identity and expiry.
- Receive: requires the checklist; creates or merges destination stock; updates the request; idempotent.
- Cancel/reject releases reservations.
- SOS: POST /requests with is_sos=true triggers re-optimization automatically.
- POST /disruptions applies the disruption to a copy, re-optimizes without touching dispatched or approved transfers, and returns the old-versus-new diff with a summary.
- Role checks on the backend: HOSPITAL sees and creates only its own requests and confirms own incoming transfers. BLOOD_BANK manages own inventory and approves, dispatches, rejects or cancels only own outgoing transfers. NETWORK_ADMIN can do everything, including optimization, disruptions, benchmark and reset. Enforce both role and institution scope with 403 on mismatch. Label this "demo role switching, not real auth".
## Forecasting (light)
Weighted moving average and simple exponential smoothing per institution/component/group, with weekday factor if it helps. Chronological backtest (no leakage) reporting MAE and WAPE. /risks combines forecast, inventory and a FEFO batch simulator for projected shortages and expiry. Seasonality note: dengue-related platelet surges are a roadmap item.
## Simulation and benchmark
Deterministic time-stepped simulator (1 h steps, default 72 h) running on a COPY of state. It never modifies the primary DB. Events: consumption, emergency requests, replenishment, transfer departures and arrivals, expiries. Units in transit are not available at either end. Decision epoch every 6 h.
Scenarios: NORMAL, MULTI_EMERGENCY, MASS_EXPIRY, BANK_SHUTDOWN, TRAFFIC_CONGESTION.
Every strategy gets the identical seeded event stream and the same hard constraints. Run N seeds (default 10). Report mean/min/max per metric as in the contract, plus a measured improvement_vs_nearest_first with division by zero handled (pct null) and direction better/worse/equal. Report where BLOODMESH does not win. Include notes if a metric is a tie. CSV export with formula-injection-safe escaping. Label "Simulated on synthetic data".
## Tests (pytest, all must pass)
- Optimizer: single supplier; multi-supplier; one supplier to many requests; competing urgent vs routine; insufficient supply; expired batch; batch expiring in transit; reserve protection; reserved stock excluded; TESTING/QUARANTINED/REACTIVE excluded; unlicensed or unavailable institution excluded; blocked route; deadline violation; missing phenotype tag; near-expiry consumption check; shipment consolidation; STRICT vs COMPATIBLE; a seeded case where greedy loses to global; timeout returns FEASIBLE not OPTIMAL; zero feasible transfers.
- Property: allocated + unmet = requested; never exceeds supply, never below reserve; audit_plan reports zero violations for every strategy.
- Workflow: no negative stock; no double allocation; stale approval rejected; idempotent approve and receive; cancel releases stock; concurrent approvals cannot oversell; dispatch keeps batch identity.
- Ledger: FEE and CREDIT entries correct.
- Forecast: constant, zero, rising, noisy; chronological backtest.
- Simulation: same seed gives the same result; primary DB untouched; inventory conserved; arrivals respect travel time.
- Benchmark: identical event streams; metrics match event log; zero-demand scenario safe; changing the seed changes the numbers.
- Integration: request -> optimize -> approve -> dispatch -> receive -> ledger and dashboard update, offline. Google parsing with mocks.
## Deliverables and final report
Working server (make run), README with exact commands, docs/ALGORITHM.md (objectives, constraints, assumptions), docs/LIMITATIONS.md (not clinically validated; fees and shelf-life values illustrative; no eRaktKosh integration yet; no real auth; plasma/cryo schema-only; no multi-stop routing). Final report: what is implemented, commands, actual test output, measured optimizer runtime on the default dataset, benchmark headline numbers as produced, anything incomplete.
## API CONTRACT (source of truth; do not change names or shapes without updating this)
Base: /api. JSON. Errors: {"error": {"code": str, "message": str, "details": any}} with proper HTTP status.
Demo auth headers: X-Role: NETWORK_ADMIN | BLOOD_BANK | HOSPITAL, X-Institution-Id: int (not real auth).
Enums:
  component: RBC | PLATELETS | PLASMA | CRYO
  blood_group: A+ A- B+ B- AB+ AB- O+ O-
  urgency: ROUTINE | URGENT | CRITICAL
  screening_status: CLEARED | TESTING | QUARANTINED | REACTIVE
  compat_mode: STRICT | COMPATIBLE
  strategy: INDEPENDENT | NEAREST_FIRST | FEFO_ONLY | BLOODMESH
  transfer_status: RECOMMENDED | APPROVED | DISPATCHED | RECEIVED | REJECTED | CANCELLED | EXPIRED
  settlement: FEE | CREDIT
  solver_status: OPTIMAL | FEASIBLE | INFEASIBLE | UNKNOWN
GET  /health -> {status, routing_source: "demo_estimate"|"google_live", demo_mode: true}
POST /demo/reset {seed?: int} -> {seed, institutions, batches, requests}
GET  /dashboard -> {total_units, transferable_units, near_expiry_units, unmet_units, critical_open_requests,
                    pending_transfers, units_by_group:[{blood_group, component, units}], alerts:[{severity, text}]}
GET  /institutions -> [{id, name, type: "BLOOD_BANK"|"HOSPITAL", lat, lng, operating_status: "OPERATIONAL"|"UNAVAILABLE",
                       licence_valid: bool, status_summary: "SURPLUS"|"AT_RISK"|"SHORTAGE"|"BALANCED"|"UNAVAILABLE",
                       total_units, transferable_units, open_demand_units}]
reserve_policy = {institution_id, component, blood_group, minimum_reserve, safety_buffer}
GET  /institutions/{id} -> institution + {inventory:[batch], requests:[request], reserves:[reserve_policy]}
GET  /inventory?institution_id&component&blood_group&screening_status&expiring_within_hours -> [batch]
  batch = {id, institution_id, component, blood_group, phenotype_tags: [str], quantity_total, quantity_available,
           quantity_reserved, screening_status, collected_at, expires_at, hours_to_expiry, at_risk: bool}
POST /inventory {institution_id, component, blood_group, quantity, collected_at, expires_at?, screening_status?, phenotype_tags?} -> batch
PATCH /inventory/{id} {quantity_available?, screening_status?} -> batch  (audited)
GET  /requests?institution_id&urgency&status -> [request]
  request = {id, institution_id, component, blood_group, required_phenotype_tags: [str], quantity_requested,
             quantity_fulfilled, quantity_outstanding, urgency, required_by, status: "OPEN"|"PARTIAL"|"FULFILLED"|"CANCELLED", is_sos: bool}
POST /requests {institution_id, component, blood_group, quantity, urgency, required_by, required_phenotype_tags?, is_sos?} -> request, or {request, run: run} when is_sos=true
POST /optimization/run {strategy: strategy, compat_mode: compat_mode, time_budget_s: number, use_forecast?: bool} -> run
GET  /optimization?limit=10 -> [{id, created_at, strategy, compat_mode, solver_status, runtime_ms, totals}] (newest first)
GET  /optimization/latest -> run | 404 if none
GET  /optimization/{id} -> run
  run = {id, strategy, compat_mode, solver_status, runtime_ms, input_snapshot_version, routing_source,
         totals: {requested, fulfilled, unmet, by_urgency: {ROUTINE:{requested,fulfilled}, URGENT:{...}, CRITICAL:{...}}},
         transfers: [transfer], unmet: [{request_id, institution_id, component, blood_group, quantity, urgency, reason}]}
  transfer = {id, run_id, status, source_id, destination_id, component, blood_group, quantity, batch_ids: [int], request_ids: [int],
              distance_km, eta_minutes, planned_dispatch_at, expected_arrival_at, expiry_margin_hours,
              transport_cost_inr, processing_fee_inr, settlement: settlement|null, substitution: bool,
              requires_clinical_approval: bool, explanation: str,
              checks: [{name, passed: bool, detail}], alternatives_rejected: [{source_id, reason}]}
POST /disruptions {type: "BANK_DOWN"|"TRAFFIC"|"ROUTE_BLOCKED", institution_id?, from_id?, to_id?, traffic_multiplier?}
     -> {before_run_id, after_run: run, diff: {added: [transfer], removed: [transfer], changed: [{before, after}], summary: str}}
GET  /transfers?status&institution_id -> [transfer]
POST /transfers/{id}/approve {settlement: settlement} -> transfer      (revalidates stock + staleness, reserves atomically, idempotent)
POST /transfers/{id}/reject {reason?} | /cancel {reason?} -> transfer   (releases reservations)
POST /transfers/{id}/dispatch {checklist: {cold_chain_ok: bool, packaging_ok: bool, documents_ok: bool}} -> transfer
POST /transfers/{id}/receive {checklist: {visual_inspection_ok: bool, temp_ok: bool, documents_ok: bool}} -> transfer (idempotent)
GET  /ledger -> {pairs: [{from_id, to_id, component, units_owed_to_from, fees_inr}], total_fees_inr}
GET  /audit-logs?entity_type&entity_id&limit -> [{id, actor_role, institution_id, action, entity_type, entity_id, timestamp, metadata}]
GET  /risks -> {expiring: [{batch_id, institution_id, component, blood_group, units, hours_to_expiry}],
                projected_shortages: [{institution_id, component, blood_group, projected_gap_units, horizon_hours}]}
POST /benchmark/run {scenario: "NORMAL"|"MULTI_EMERGENCY"|"MASS_EXPIRY"|"BANK_SHUTDOWN"|"TRAFFIC_CONGESTION"|"ALL",
                     seeds: int (default 10, max 50), compat_mode?, horizon_hours?: int (default 72)} -> benchmark (synchronous, full result)
GET  /benchmark/{id} -> benchmark ; GET /benchmark/{id}/csv -> text/csv
  benchmark = {id, label: "Simulated on synthetic data", seeds, scenarios: [{scenario,
      strategies: [{strategy, metrics: {fulfilled_pct, critical_fulfilled_pct, expired_units, shipments, total_distance_km,
                    avg_delivery_min, max_delivery_min, late_units, reserve_violations, logistics_cost_inr, runtime_ms_avg},
                    each metric = {mean, min, max}}],
      improvement_vs_nearest_first: {metric: {pct: number|null, direction: "better"|"worse"|"equal"}}}],
      notes: [str]}
Errors to support: 404, 409 (stale/duplicate/invalid state), 422 (validation), 403 (role).
Start now: write the PROGRESS.md checklist, then build in this order: schema and seed, routing, feasibility and optimizer with tests, baselines, workflow and ledger, API, simulation and benchmark, forecasting, docs.