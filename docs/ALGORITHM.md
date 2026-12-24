# Algorithm and assumptions

## Feasibility before optimization

The pure-Python `optimization/feasibility.py` module checks all candidate arcs. CP-SAT and the greedy strategies use those same checks. `audit_plan` independently rechecks each selected batch/request allocation and verifies request, batch, and source reserve caps.

Hard filters include screening CLEARED, unexpired through travel and a two-hour receiving buffer, operational/licensed/transport-capable institutions, component match, active group compatibility, required phenotype tags, route permission, deadline, component transit maximum, and reserve protection. Expiring stock inside a 72-hour risk window is capped by receiver weighted moving average demand over the remaining shelf life minus receiver stock. Approved and dispatched quantities are excluded from future request and source capacity.

RBC STRICT requires an exact group. RBC COMPATIBLE uses standard red-cell donor substitutions; O-negative and O-positive substitutions receive larger penalties. Every substitution is flagged for clinical approval. Platelets and schema-only components require exact matches in both modes.

## Strategies

- MIN_COST_FLOW (default in the UI) builds a layered flow network in NetworkX and solves it with OR-Tools `SimpleMinCostFlow` (NetworkX `min_cost_flow` is the fallback and is tested to reach the same total cost). Nodes: SOURCE → stock pool per (institution, component, group), whose capacity is stock minus reserve floor → batch (available units) → request → SINK (units requested). Batch→request arcs exist only for candidates that pass `check_candidate`, so hard rules are structural. Arc cost = ETA minutes + transport fee/10 + FEFO term (0–100, higher for units further from expiry) + substitution penalty. A SOURCE → shortfall → request path carries unmet demand at an urgency penalty (CRITICAL 10,000,000; URGENT 100,000; ROUTINE 1,000 per unit), so the solver maximises flow in urgency order before minimising cost. Run diagnostics (nodes, arcs, units routed and short) are stored with the run. Units short become targeted donor alerts (eligible donor groups; the two nearest operational banks as collection sites).
- BLOODMESH creates integer batch/request allocation variables, source/destination shipment-open variables, and request unmet variables. It runs seven sequential objectives: unmet critical, urgent, routine demand; allocation of near-expiry units; travel/processing/fixed shipment cost; shipment count; substitution penalty. It starts from the MIN_COST_FLOW plan, and only a plan that is better over all seven objectives in order replaces it. When time runs out it therefore keeps the best plan so far, which serves at least as much demand as MIN_COST_FLOW does. No stage may make the result of an earlier one worse. Each stage gets half of the time that is left (`time_budget_s`, 2 seconds unless the request says otherwise). One worker and seed 42 are set, but a stage that reaches its time limit can end differently on a slower or busier computer. Any unproven stage prevents an OPTIMAL result.
- NEAREST_FIRST orders requests by urgency and deadline, then selects the closest eligible source and FEFO stock within it.
- FEFO_ONLY uses the same request ordering and picks earliest-expiring eligible stock.
- INDEPENDENT uses only local stock and proposes no transfer.

Recommendations are snapshots; approval rechecks stock, request capacity, expiry, screening, deadline, and reserves inside a write transaction. Approval moves units from available to reserved. Dispatch repeats the safety checks, removes reserved units from source inventory and retains batch lineage on the transfer. Receipt creates destination batches from that lineage and updates requests. Units that were recalled or expired on the way do not count as delivered, so the request stays open for them. FEE records an illustrative processing fee, not a sale price; CREDIT records in-kind units owed.

## Routing and forecast

Demo routes use haversine distance times a road factor and deterministic time-of-day traffic. The source is `demo_estimate`. Google Routes API mode uses a server-side key, a field mask, and one batched 15x15 matrix for this demo, kept for three minutes. If Google fails, the plan uses the demo estimates instead and is labelled `estimate_fallback`. The network's traffic multiplier applies to both. Live routing was not exercised, because that needs a configured key.

Consumption projections use a seven-observation weighted moving average over synthetic daily history (stored per institution, component and group in Firestore). `GET /api/forecast` returns the history with one-step-ahead WMA fits, a forward forecast, days of cover, shortage risk (HIGH under 1 day, MEDIUM under 3), projected shortfall and potential wastage over the horizon assuming no restock (FEFO walk), and a held-out evaluation: WMA MAE/WAPE against a naive last-value forecast, both using earlier history only.

## Benchmark

Each strategy receives a deep copy of state and the same seeded demand and disruption inputs for each seed. The primary database is read only during benchmark execution. The reported measures come from plan/event calculations, not hand-entered improvement claims. A zero baseline denominator produces a null percentage. CSV cells that begin with formula characters are prefixed with an apostrophe.

## Digital twin

`backend/app/simulation/twin.py` is an hour-stepped discrete-event simulation over a copy of the current state:

- Poisson demand at each hospital at its WMA rate, served locally FEFO with exact group.
- Shortfalls become URGENT patient requests due in 6 hours.
- Daily donor collections at operational banks are sized to network demand (`supply_ratio`).
- Transfers arrive after their route ETA, and expired units count as wastage.
- The selected strategy replans every `replan_hours` and immediately on any new urgent shortfall, adding ROUTINE top-ups for 24 hours of cover. BLOODMESH gets the same 2 seconds per plan as in live planning.
- Units that are on the road when the simulated period ends count for the patient they were sent to, if they arrive before the deadline.

Scenario events:

- **Emergency surge:** critical requests plus ×3 demand at one hub for hours 2–14.
- **Demand spike:** ×2.5 RBC demand at three clustered hospitals for hours 12–36.
- **Traffic disruption:** ×3 ETAs on central-corridor routes and ×1.3 elsewhere for hours 6–30.
- **Mass expiry:** 35% of bank batches pulled to expire within 12–60 hours.

Every strategy sees identical seeded events. KPIs:

- wastage %
- urgent on-time fulfilment %
- average delivery minutes
- transport cost (distance × rate + fixed dispatch)
- inventory utilisation (near-expiry units used before expiry)
- supporting counts

Results are compared with NEAREST_FIRST. Delivery time and cost are reported as not applicable for strategies that ship nothing. Results are persisted as `BenchmarkResult` documents.

## Persistence

Firestore through the Admin SDK. Each entity class maps to one collection. Integer IDs come from transactional counters (`_counters`). Every document carries a `_rev`, and a unit of work commits all writes in one Firestore transaction that first re-reads each expected document and aborts if any revision changed. A transfer action, plan or stock feed is then checked again against the new data, up to four times: it goes through if it still fits, and is refused with HTTP 409 if it does not. Any other change is refused with HTTP 409 at once. This replaces SQLite `BEGIN IMMEDIATE` for approval races. Plans and stock feeds also write a marker document, so that two of them cannot be saved from the same starting point. Whole-collection reads are cached for `FIRESTORE_CACHE_TTL_S` seconds per process. Tests use an in-memory store with the same interface.
