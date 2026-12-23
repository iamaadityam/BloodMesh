"""Seeded synthetic strategy comparison on deep-copied state."""

import random
from copy import deepcopy
from datetime import timedelta
from statistics import mean
from time import perf_counter

from backend.app.config import TRANSPORT_COST_PER_KM_INR
from backend.app.enums import CompatMode, Strategy
from backend.app.optimization.feasibility import audit_plan
from backend.app.optimization.solver import optimize

STRATEGIES = [
    Strategy.INDEPENDENT,
    Strategy.NEAREST_FIRST,
    Strategy.FEFO_ONLY,
    Strategy.MIN_COST_FLOW,
    Strategy.BLOODMESH,
]
METRICS = [
    "fulfilled_pct",
    "critical_fulfilled_pct",
    "expired_units",
    "shipments",
    "total_distance_km",
    "avg_delivery_min",
    "max_delivery_min",
    "late_units",
    "reserve_violations",
    "logistics_cost_inr",
    "runtime_ms_avg",
]
LOWER_IS_BETTER = {
    "expired_units",
    "shipments",
    "total_distance_km",
    "avg_delivery_min",
    "max_delivery_min",
    "late_units",
    "reserve_violations",
    "logistics_cost_inr",
    "runtime_ms_avg",
}


def run_benchmark(
    base_state, scenario="NORMAL", seeds=20, compat_mode=CompatMode.STRICT, horizon_hours=72
):
    rows = {s.value: {m: [] for m in METRICS} for s in STRATEGIES}
    notes = [
        "All strategies use the same generated inputs for each seed and a deep copy "
        "of the synthetic state.",
        "Primary database rows are read only; plan metrics come from executed allocations "
        "and inventory expiries.",
    ]
    for seed in range(seeds):
        rng = random.Random(seed)
        factor = {"MULTI_EMERGENCY": 1.35, "MASS_EXPIRY": 1.0, "BANK_SHUTDOWN": 1.1}.get(
            scenario, 1.0
        )
        demand_noise = {r["id"]: rng.randint(0, 2) for r in base_state["requests"]}
        expiry_offsets = {}
        if scenario == "MASS_EXPIRY":
            for b in base_state["batches"]:
                if rng.random() < 0.35:
                    expiry_offsets[b["id"]] = rng.randint(1, max(1, horizon_hours))
        emergency_events = []
        if scenario == "MULTI_EMERGENCY":
            operational = [
                i
                for i in base_state["institutions"].values()
                if i["operating_status"] == "OPERATIONAL" and i["licence_valid"]
            ]
            for idx in range(3):
                inst = operational[(seed + idx * 3) % len(operational)]
                emergency_events.append(
                    {
                        "id": -(seed * 10 + idx + 1),
                        "institution_id": inst["id"],
                        "component": "PLATELETS",
                        "blood_group": ["O+", "A+", "B+"][idx],
                        "required_phenotype_tags": [],
                        "quantity_requested": rng.randint(2, 5),
                        "quantity_fulfilled": 0,
                        "quantity_outstanding": rng.randint(2, 5),
                        "urgency": "CRITICAL",
                        "required_by": base_state["now"] + timedelta(hours=6 + idx * 6),
                        "status": "OPEN",
                    }
                )
                emergency_events[-1]["quantity_requested"] = emergency_events[-1][
                    "quantity_outstanding"
                ]
        traffic = 1.4 if scenario == "TRAFFIC_CONGESTION" else 1.0
        for strategy in STRATEGIES:
            state = deepcopy(base_state)
            if scenario == "BANK_SHUTDOWN" and state["institutions"]:
                down = 1 + (seed % 7)
                if down in state["institutions"]:
                    state["institutions"][down]["operating_status"] = "UNAVAILABLE"
                    for pair, route in state["routes"].items():
                        if down in pair:
                            route["allowed"] = False
            if scenario == "TRAFFIC_CONGESTION":
                for route in state["routes"].values():
                    route["eta_minutes"] = round(route["eta_minutes"] * traffic)
            for batch in state["batches"]:
                if batch["id"] in expiry_offsets:
                    batch["expires_at"] = state["now"] + timedelta(
                        hours=expiry_offsets[batch["id"]]
                    )
            for req in state["requests"]:
                req["quantity_outstanding"] = max(
                    0, round(req["quantity_outstanding"] * factor) + demand_noise[req["id"]]
                )
                req["quantity_requested"] = req["quantity_fulfilled"] + req["quantity_outstanding"]
            state["requests"].extend(deepcopy(emergency_events))
            t0 = perf_counter()
            result = optimize(state, strategy, compat_mode, 1.5)
            elapsed = (perf_counter() - t0) * 1000
            plan = result["plan"]
            req_total = sum(r["quantity_outstanding"] for r in state["requests"])
            fulfilled = sum(x["quantity"] for x in plan)
            crit = [r for r in state["requests"] if r["urgency"] == "CRITICAL"]
            crit_total = sum(r["quantity_outstanding"] for r in crit)
            crit_done = sum(
                x["quantity"]
                for x in plan
                if any(r["id"] == x["request_id"] and r["urgency"] == "CRITICAL" for r in crit)
            )
            distances = []
            etas = []
            late = 0
            shipment_pairs = set()
            batch_allocated = {}
            for x in plan:
                b = next(b for b in state["batches"] if b["id"] == x["batch_id"])
                r = next(r for r in state["requests"] if r["id"] == x["request_id"])
                route = state["routes"][(b["institution_id"], r["institution_id"])]
                batch_allocated[b["id"]] = batch_allocated.get(b["id"], 0) + x["quantity"]
                if b["institution_id"] != r["institution_id"]:
                    distances.append(route["distance_km"])
                    etas.append(route["eta_minutes"])
                    shipment_pairs.add((b["institution_id"], r["institution_id"]))
                if (
                    state["now"].timestamp() + route["eta_minutes"] * 60
                    > r["required_by"].timestamp()
                ):
                    late += x["quantity"]
            expiry_cutoff = state["now"] + timedelta(hours=horizon_hours)
            expired = sum(
                max(0, b["quantity_available"] - batch_allocated.get(b["id"], 0))
                for b in state["batches"]
                if b["expires_at"] <= expiry_cutoff
            )
            violations = audit_plan(plan, state, compat_mode)
            vals = {
                "fulfilled_pct": 100 * fulfilled / req_total if req_total else 100.0,
                "critical_fulfilled_pct": 100 * crit_done / crit_total if crit_total else 100.0,
                "expired_units": expired,
                "shipments": len(shipment_pairs),
                "total_distance_km": sum(distances),
                "avg_delivery_min": mean(etas) if etas else 0.0,
                "max_delivery_min": max(etas, default=0),
                "late_units": late,
                "reserve_violations": len(violations),
                "logistics_cost_inr": sum(distances) * TRANSPORT_COST_PER_KM_INR,
                "runtime_ms_avg": elapsed,
            }
            for k, v in vals.items():
                rows[strategy.value][k].append(float(v))
    strategies = []
    for strategy in STRATEGIES:
        metrics = {}
        for metric, vals in rows[strategy.value].items():
            metrics[metric] = {
                "mean": mean(vals) if vals else 0,
                "min": min(vals, default=0),
                "max": max(vals, default=0),
            }
        strategies.append({"strategy": strategy.value, "metrics": metrics})
    nearest = next(x for x in strategies if x["strategy"] == "NEAREST_FIRST")["metrics"]
    bloodmesh = next(x for x in strategies if x["strategy"] == "BLOODMESH")["metrics"]
    improvements = {}
    losses = []
    for metric, baseline in nearest.items():
        value = bloodmesh[metric]["mean"]
        base = baseline["mean"]
        if base == 0:
            pct = None
        else:
            pct = (value - base) / abs(base) * 100
        if value == base:
            direction = "equal"
        else:
            higher_better = metric not in LOWER_IS_BETTER
            direction = "better" if ((value > base) == higher_better) else "worse"
        improvements[metric] = {
            "pct": None if pct is None else round(pct, 3),
            "direction": direction,
        }
        if direction == "worse":
            losses.append(metric)
    if losses:
        notes.append("BLOODMESH did not win on: " + ", ".join(losses) + ".")
    for metric in METRICS:
        vals = [x["metrics"][metric]["mean"] for x in strategies]
        if len(set(vals)) == 1:
            notes.append(f"{metric} was a tie across strategies.")
    return {
        "label": "Simulated on synthetic data",
        "seeds": seeds,
        "scenarios": [
            {
                "scenario": scenario,
                "strategies": strategies,
                "improvement_vs_nearest_first": improvements,
            }
        ],
        "notes": notes,
    }


def csv_text(result):
    import csv
    import io

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["scenario", "strategy", "metric", "mean", "min", "max"])
    for sc in result["scenarios"]:
        for strategy in sc["strategies"]:
            for metric, values in strategy["metrics"].items():
                cells = [
                    sc["scenario"],
                    strategy["strategy"],
                    metric,
                    values["mean"],
                    values["min"],
                    values["max"],
                ]
                writer.writerow(
                    [
                        ("'" + str(x))
                        if isinstance(x, str) and x[:1] in ("=", "+", "-", "@")
                        else x
                        for x in cells
                    ]
                )
    return out.getvalue()
