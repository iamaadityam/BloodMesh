# Simulated on synthetic data

## Seed 42 · strict matching

The default reset created 15 institutions, 424 batches, 1,165 synthetic units and 9 requests. Results are planning estimates.

| Strategy | Status | Time (ms) | Planned / requested | Critical | Unmet |
|---|---|---:|---:|---:|---:|
| BLOODMESH | OPTIMAL | 68.742 | 44 / 47 | 8 / 8 | 3 |
| NEAREST_FIRST | FEASIBLE | 2.047 | 42 / 47 | 4 / 8 | 5 |
| FEFO_ONLY | FEASIBLE | 1.499 | 42 / 47 | 4 / 8 | 5 |
| INDEPENDENT | FEASIBLE | 0.294 | 4 / 47 | 0 / 8 | 43 |

## 72 hours · 10 seeds per scenario · means

| Scenario | Strategy | Fulfilled % | Critical % | Expired | Shipments | Logistics INR | Reserve violations |
|---|---|---:|---:|---:|---:|---:|---:|
| NORMAL | INDEPENDENT | 9.99 | 9.35 | 328.30 | 0.00 | 0.00 | 0.00 |
| NORMAL | NEAREST_FIRST | 90.99 | 87.72 | 313.00 | 23.50 | 4268.50 | 0.00 |
| NORMAL | FEFO_ONLY | 91.19 | 88.06 | 291.20 | 35.30 | 9885.80 | 0.00 |
| NORMAL | BLOODMESH | 93.14 | 94.31 | 298.10 | 21.50 | 4787.80 | 0.00 |
| MULTI_EMERGENCY | INDEPENDENT | 8.18 | 7.72 | 326.50 | 0.00 | 0.00 | 0.00 |
| MULTI_EMERGENCY | NEAREST_FIRST | 93.38 | 93.18 | 276.10 | 64.20 | 13195.70 | 0.00 |
| MULTI_EMERGENCY | FEFO_ONLY | 93.73 | 93.75 | 229.00 | 89.10 | 25427.20 | 0.00 |
| MULTI_EMERGENCY | BLOODMESH | 94.07 | 94.62 | 244.60 | 55.60 | 13052.90 | 0.00 |
| MASS_EXPIRY | INDEPENDENT | 7.96 | 5.97 | 603.80 | 0.00 | 0.00 | 0.00 |
| MASS_EXPIRY | NEAREST_FIRST | 85.21 | 78.35 | 576.90 | 22.00 | 4240.20 | 0.00 |
| MASS_EXPIRY | FEFO_ONLY | 86.55 | 82.21 | 553.70 | 38.90 | 10954.70 | 0.00 |
| MASS_EXPIRY | BLOODMESH | 87.35 | 84.94 | 557.50 | 29.40 | 6977.00 | 0.00 |
| BANK_SHUTDOWN | INDEPENDENT | 9.99 | 9.35 | 331.40 | 0.00 | 0.00 | 0.00 |
| BANK_SHUTDOWN | NEAREST_FIRST | 88.33 | 86.70 | 319.30 | 25.10 | 5137.60 | 0.00 |
| BANK_SHUTDOWN | FEFO_ONLY | 88.54 | 87.07 | 298.60 | 33.60 | 10037.30 | 0.00 |
| BANK_SHUTDOWN | BLOODMESH | 88.43 | 86.89 | 305.50 | 20.20 | 5052.50 | 0.00 |
| TRAFFIC_CONGESTION | INDEPENDENT | 9.99 | 9.35 | 328.30 | 0.00 | 0.00 | 0.00 |
| TRAFFIC_CONGESTION | NEAREST_FIRST | 87.66 | 82.34 | 313.40 | 22.30 | 3944.70 | 0.00 |
| TRAFFIC_CONGESTION | FEFO_ONLY | 87.75 | 82.50 | 296.30 | 33.80 | 8851.20 | 0.00 |
| TRAFFIC_CONGESTION | BLOODMESH | 89.80 | 88.93 | 300.10 | 22.10 | 4532.70 | 0.00 |

## Tradeoffs

- Simulated on synthetic data. Runtime varies with host load.
- NORMAL equal vs nearest-first: late_units, reserve_violations
- NORMAL worse vs nearest-first: total_distance_km, avg_delivery_min, max_delivery_min, logistics_cost_inr, runtime_ms_avg
- MULTI_EMERGENCY equal vs nearest-first: late_units, reserve_violations
- MULTI_EMERGENCY worse vs nearest-first: total_distance_km, avg_delivery_min, max_delivery_min, runtime_ms_avg
- MASS_EXPIRY equal vs nearest-first: late_units, reserve_violations
- MASS_EXPIRY worse vs nearest-first: shipments, total_distance_km, avg_delivery_min, max_delivery_min, logistics_cost_inr, runtime_ms_avg
- BANK_SHUTDOWN equal vs nearest-first: late_units, reserve_violations
- BANK_SHUTDOWN worse vs nearest-first: total_distance_km, avg_delivery_min, max_delivery_min, runtime_ms_avg
- TRAFFIC_CONGESTION equal vs nearest-first: late_units, reserve_violations
- TRAFFIC_CONGESTION worse vs nearest-first: total_distance_km, avg_delivery_min, max_delivery_min, logistics_cost_inr, runtime_ms_avg

FEFO-only had fewer expired units than BloodMesh across all five scenario means. See benchmark.json and benchmark.csv for individual metrics and ranges. Timings are machine-dependent.

## Verification

40 passed, 2 warnings in 4.97s. Ruff passed. The two warnings concern the installed AnyIO pytest plugin and Starlette test client. Live Google was not exercised.
