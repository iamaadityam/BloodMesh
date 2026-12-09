# Planning and evaluation

## Inputs

Seed 42 initializes 90 daily observations per active institution, component and group, with relative collection and expiry times based on reset time. The synthetic demo uses hourly UTC timestamps internally. Road estimates multiply haversine distances by 1.32 and add eight minutes of handling. Model speeds are 21 km/h in morning and evening peaks and 34 otherwise. The disruption multiplier scales ETA. Google mode batches up to 25 destinations per origin, filters inactive, blocked and distant pairs, caches for five minutes and fails on request errors. The simulator always uses deterministic demo estimates.

## Feasibility and objectives

The shared feasibility module removes unavailable institutions, blocked routes, incompatible groups, missing tags, expired or uncleared batches, late arrivals and excessive transit times. Stock must survive arrival plus two hours. Only available units enter capacity. The reserve and safety buffer apply across batches of the same source, component and group. Approved and dispatched volumes reduce request need. Strict matching is the default. Optional RBC substitution uses the simplified [Canadian Blood Services compatibility table](https://www.blood.ca/en/hospital-services/inventory-ordering/ordering/compatibility-and-substitutions). Platelets require an exact match. All rules are illustrative.

For each eligible batch and request pair, CP-SAT creates a bounded integer volume. For each external origin and destination it adds one binary shipment variable. Demand equals allocated plus unmet. Every allocation is checked again against individual and aggregate limits before release.

The solver minimizes each objective in order and fixes the achieved value before continuing.

1. Unmet critical units.
2. Unmet urgent units.
3. Unmet routine units.
4. Unallocated eligible volume expiring within 48 hours, implemented by maximizing allocated near-expiry volume.
5. Unit-weighted travel minutes plus illustrative processing fees and a fixed route charge of 100 plus 10 per km, rounded. These are heuristic weights.
6. Open shipments.
7. Substitution penalties of 100 for O negative, 10 for O positive and 1 for other substitutions.

One worker and a fixed seed are used. Remaining wall time is split across remaining stages. A partial incumbent is FEASIBLE. UNKNOWN means no incumbent was obtained within budget. The reported runtime includes eligibility, solving and auditing, excluding HTTP, database and routing.

Nearest-first orders by urgency and deadline, then ETA and earliest expiry within source. FEFO-only orders eligible batches by expiry. Independent uses only local stock. All four count local allocations in plan totals. Local use creates no inter-institution transfer. Shipment costs are attached to the first line on each route.

## Inventory and forecasting

SQLite serializes writes with BEGIN IMMEDIATE. A JSON snapshot and a constrained stock table are committed together. Approving a recommendation rechecks the current state and moves available volume to reserved. Dispatch subtracts the reserved volume from the source total, retaining batch identity in transit. Receipt creates a destination batch with original expiry and updates request fulfillment. Cancel and reject release reservations. Expiration is evaluated on access. Run history captures the recommendation at planning time. Current status lives under /transfers.

Forecasting averages a linearly weighted 14-day mean and exponential smoothing with alpha 0.25. An hourly FEFO projection estimates gaps and residual expiry over 72 hours. Rolling one-step backtests start at observation 15 and use only preceding observations. WAPE is expressed as a percentage and is null for zero total demand. Forecast previews use the weighted mean alone, cap cumulative receipts by expected consumption before expiry after subtracting local stock, and use negative request IDs. They are advisory.

## Simulation

A fixed time origin and seeds 42 onward give every strategy the same initial data and external events. Hourly steps process arrivals, expiry, local consumption, replenishment and critical requests. Decisions occur every six hours. The simulator consumes deliveries against demand on arrival. Local allocations have zero travel time. In-transit units remain outside inventory. Conservation includes starting stock, replenishment, consumption, delivered units, expiration, final stock and in-transit units.

Fulfillment counts arrived units divided by all requested units. Zero demand yields zero. Background consumption is separate from requests. Delivery averages are unit weighted. Logistics costs count distinct external routes per epoch. Positive relative improvement favors BloodMesh, with higher fulfillment and lower other metrics preferred. Zero comparator values produce null percentages. Timing varies between runs.
