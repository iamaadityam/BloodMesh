# Algorithm and assumptions

## Feasibility before optimization

The pure-Python `optimization/feasibility.py` module checks all candidate arcs. CP-SAT and the greedy strategies use those same checks. `audit_plan` independently rechecks each selected batch/request allocation and verifies request, batch, and source reserve caps.

Hard filters include screening CLEARED, unexpired through travel and a two-hour receiving buffer, operational/licensed/transport-capable institutions, component match, active group compatibility, required phenotype tags, route permission, deadline, component transit maximum, and reserve protection. Expiring stock inside a 72-hour risk window is capped by receiver weighted moving average demand over the remaining shelf life minus receiver stock. Approved and dispatched quantities are excluded from future request and source capacity.

RBC STRICT requires an exact group. RBC COMPATIBLE uses standard red-cell donor substitutions; O-negative and O-positive substitutions receive larger penalties. Every substitution is flagged for clinical approval. Platelets and schema-only components require exact matches in both modes.

## Strategies

- BLOODMESH creates integer batch/request allocation variables, source/destination shipment-open variables, and request unmet variables. It runs seven sequential objectives: unmet critical, urgent, routine demand; allocation of near-expiry units; travel/processing/fixed shipment cost; shipment count; substitution penalty. A proven objective value is fixed before the next stage. One worker and seed 42 are set. Any unproven stage prevents an OPTIMAL result.
- NEAREST_FIRST orders requests by urgency and deadline, then selects the closest eligible source and FEFO stock within it.
- FEFO_ONLY uses the same request ordering and picks earliest-expiring eligible stock.
- INDEPENDENT uses only local stock and proposes no transfer.

Recommendations are snapshots; approval rechecks stock, request capacity, expiry, screening, deadline, and reserves inside a write transaction. Approval moves units from available to reserved. Dispatch removes reserved units from source inventory but retains batch lineage on the transfer. Receipt creates destination batches from that lineage and updates requests. FEE records an illustrative processing fee, not a sale price; CREDIT records in-kind units owed.

## Routing and forecast

Demo routes use haversine distance times a road factor and deterministic time-of-day traffic. The source is `demo_estimate`. Google Routes API mode uses a server-side key, a field mask, one batched 15x15 matrix for this demo, and explicit error propagation. It was not exercised without a configured key.

Consumption projections use a seven-observation weighted moving average over synthetic daily history. The helper backtest predicts each later observation from earlier history only and reports MAE and WAPE.

## Benchmark

Each strategy receives a deep copy of state and the same seeded demand and disruption inputs for each seed. The primary SQLite database is read only during benchmark execution. The reported measures come from plan/event calculations, not hand-entered improvement claims. A zero baseline denominator produces a null percentage. CSV cells that begin with formula characters are prefixed with an apostrophe.
