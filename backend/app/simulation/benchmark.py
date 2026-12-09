"""Seeded synthetic strategy comparison on deep-copied state."""

from statistics import mean

from backend.app.enums import CompatMode, Strategy
from backend.app.simulation.events import simulate

STRATEGIES = [Strategy.INDEPENDENT, Strategy.NEAREST_FIRST, Strategy.FEFO_ONLY, Strategy.BLOODMESH]
METRICS = [
    "fulfilled_pct", "wastage_pct", "on_time_pct", "utilization_pct",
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
    "wastage_pct",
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
        for strategy in STRATEGIES:
            vals = simulate(base_state, scenario, seed, strategy, compat_mode, horizon_hours)
            for k, value in vals.items():
                rows[strategy.value][k].append(float(value))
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
