import csv
import io
import math
from collections import Counter
from copy import deepcopy
from random import Random
from statistics import mean

from ..config import ACTIVE, CONFIG, GROUPS, active
from ..models.state import batch, request, seed
from ..optimization.feasibility import prepare, usable
from ..optimization.solver import STRATEGIES, pair, route, solve
from ..routing.providers import DemoRoutesProvider

SCENARIOS = [
    "NORMAL",
    "MULTI_EMERGENCY",
    "MASS_EXPIRY",
    "BANK_SHUTDOWN",
    "TRAFFIC_CONGESTION",
]
T = 500000


def events(n, scenario, horizon):
    rng = Random(n)
    stream = []
    for h in range(horizon):
        for _ in range(rng.randint(1, 3)):
            stream.append(
                (
                    h,
                    "consume",
                    rng.randint(1, 13),
                    rng.choice(ACTIVE),
                    rng.choice(GROUPS),
                    rng.randint(1, 3),
                )
            )
        if h % 6 == 0:
            for _ in range(4 if scenario == "MULTI_EMERGENCY" else 1):
                stream.append(
                    (
                        h,
                        "request",
                        rng.randint(8, 13),
                        rng.choice(ACTIVE),
                        rng.choice(GROUPS),
                        rng.randint(2, 7),
                    )
                )
        if h % 4 == 0:
            stream.append(
                (
                    h,
                    "supply",
                    rng.randint(1, 7),
                    rng.choice(ACTIVE),
                    rng.choice(GROUPS),
                    rng.randint(3, 8),
                )
            )
    return stream


def simulate(initial, stream, strategy, scenario, horizon, mode="STRICT"):
    s = deepcopy(initial)
    log = []
    transit = []
    times = []
    start = sum(b["quantity_available"] for b in s["b"])
    if scenario == "MASS_EXPIRY":
        for b in s["b"][::3]:
            b["expires_at"] = min(b["expires_at"], T + 12)
    if scenario == "TRAFFIC_CONGESTION":
        s["traffic"] = 3
    if scenario == "BANK_SHUTDOWN":
        s["i"][0]["operating_status"] = "UNAVAILABLE"

    def record(kind, q, **kwargs):
        log.append(dict(hour=h, kind=kind, q=q, **kwargs))

    def deliver(z):
        r = s["r"][z["request_ids"][0] - 1]
        q = z["quantity"]
        r["quantity_outstanding"] -= q
        r["quantity_fulfilled"] += q
        z["status"] = "RECEIVED"
        record(
            "arrival",
            q,
            critical=r["urgency"] == "CRITICAL",
            late=z["arrival"] >= r["required_by"],
            minutes=z["eta"],
            depart=z["depart"],
            request=r["id"],
        )

    for h in range(horizon + 1):
        t = T + h
        for z in transit[:]:
            if z["arrival"] <= t:
                deliver(z)
                transit.remove(z)
        for b in s["b"]:
            if b["expires_at"] <= t and b["quantity_available"]:
                record("expiry", b["quantity_available"])
                b["quantity_total"] = b["quantity_available"] = 0
        if h == horizon:
            break
        for hour, event, i, c, g, q in stream:
            if hour != h:
                continue
            if event == "supply":
                batch(s, i, c, g, q, t, t + CONFIG[c]["days"] * 24)
                record("supply", q)
            elif event == "request":
                request(s, i, c, g, q, "CRITICAL", t + 5)
            elif active(s["i"][i - 1]):
                for b in sorted(
                    (
                        v
                        for v in s["b"]
                        if v["institution_id"] == i
                        and v["component"] == c
                        and v["blood_group"] == g
                        and usable(v, t)
                    ),
                    key=lambda v: v["expires_at"],
                ):
                    used = min(q, b["quantity_available"])
                    b["quantity_available"] -= used
                    b["quantity_total"] -= used
                    q -= used
                    record("consumed", used)
                    if not q:
                        break
        if h % 6:
            continue
        p = prepare(s, t, DemoRoutesProvider().matrix(s, t), mode)
        p["r"] = {d: r for d, r in p["r"].items() if r["required_by"] > t}
        plan, status, ms, _ = solve(p, strategy, 5)
        times.append(ms)
        opened = set()
        for e, q in plan.items():
            a, d = e
            b = p["b"][a]
            ij = pair(p, e)
            km, eta = route(p, e)
            b["quantity_available"] -= q
            b["quantity_total"] -= q
            z = dict(
                request_ids=[d],
                status="DISPATCHED",
                arrival=t + eta / 60,
                depart=h,
                eta=eta,
                quantity=q,
            )
            if eta:
                transit.append(z)
                s["transfers"].append(z)
                if ij not in opened:
                    record("shipment", 1, km=km, cost=100 + round(10 * km))
                    opened.add(ij)
            else:
                deliver(z)
            record("departure", q, source=ij[0], destination=ij[1], batch=a, request=d)
        for k, n in p["cap"].items():
            if (
                sum(
                    q
                    for (a, d), q in plan.items()
                    if k
                    == f"{p['b'][a]['institution_id']}/{p['b'][a]['component']}/{p['b'][a]['blood_group']}"
                )
                > n
            ):
                record("violation", 1)
    for r in s["r"]:
        record("demand", r["quantity_requested"], critical=r["urgency"] == "CRITICAL")
    sums = Counter()
    for v in log:
        sums[v["kind"]] += v["q"]
    end = sum(b["quantity_available"] for b in s["b"]) + sum(
        z["quantity"] for z in transit
    )
    if (
        start + sums["supply"]
        != end + sums["consumed"] + sums["expiry"] + sums["arrival"]
    ):
        raise RuntimeError("Conservation failed")
    return metrics(log, times), log


def metrics(log, times):
    def units(kind, critical=False):
        return sum(
            v["q"] for v in log if v["kind"] == kind and (not critical or v["critical"])
        )

    def pct(c):
        return (
            100 * units("arrival", c) / units("demand", c) if units("demand", c) else 0
        )

    arr = [v for v in log if v["kind"] == "arrival"]
    ships = [v for v in log if v["kind"] == "shipment"]
    return dict(
        fulfilled_pct=pct(False),
        critical_fulfilled_pct=pct(True),
        expired_units=units("expiry"),
        shipments=len(ships),
        total_distance_km=sum(v["km"] for v in ships),
        avg_delivery_min=sum(v["minutes"] * v["q"] for v in arr)
        / max(1, units("arrival")),
        max_delivery_min=max((v["minutes"] for v in arr), default=0),
        late_units=sum(v["q"] for v in arr if v["late"]),
        reserve_violations=units("violation"),
        logistics_cost_inr=sum(v["cost"] for v in ships),
        runtime_ms_avg=mean(times) if times else 0,
    )


def benchmark(opt):
    out = []
    notes = ["Simulated on synthetic data. Runtime varies with host load."]
    for scenario in SCENARIOS if opt.scenario == "ALL" else [opt.scenario]:
        rows = {k: [] for k in STRATEGIES}
        for n in range(42, 42 + opt.seeds):
            initial = seed(n, T)
            stream = events(n, scenario, opt.horizon_hours)
            for k in rows:
                rows[k].append(
                    simulate(
                        initial, stream, k, scenario, opt.horizon_hours, opt.compat_mode
                    )[0]
                )
        stats = {}
        for k, values in rows.items():
            stats[k] = {}
            for metric in values[0]:
                data = [v[metric] for v in values]
                stats[k][metric] = dict(mean=mean(data), min=min(data), max=max(data))
        diff = {}
        for metric, v in stats["BLOODMESH"].items():
            base = stats["NEAREST_FIRST"][metric]["mean"]
            delta = (v["mean"] - base) * (1 if metric.endswith("_pct") else -1)
            direction = (
                "equal"
                if math.isclose(delta, 0, abs_tol=1e-9)
                else "better"
                if delta > 0
                else "worse"
            )
            diff[metric] = dict(
                pct=100 * delta / base if base else None, direction=direction
            )
        for direction in ["equal", "worse"]:
            names = [k for k, v in diff.items() if v["direction"] == direction]
            if names:
                notes.append(
                    f"{scenario} {direction} vs nearest-first: " + ", ".join(names)
                )
        out.append(
            dict(
                scenario=scenario,
                strategies=[dict(strategy=k, metrics=v) for k, v in stats.items()],
                improvement_vs_nearest_first=diff,
            )
        )
    return dict(
        label="Simulated on synthetic data", seeds=opt.seeds, scenarios=out, notes=notes
    )


def safe(v):
    return (
        "'" + v
        if isinstance(v, str) and v.lstrip().startswith(("=", "+", "-", "@"))
        else v
    )


def export(report):
    f = io.StringIO()
    writer = csv.writer(f)
    writer.writerow(["label", "scenario", "strategy", "metric", "mean", "min", "max"])
    for row in report["scenarios"]:
        for item in row["strategies"]:
            for k, v in item["metrics"].items():
                writer.writerow(
                    map(
                        safe,
                        [
                            report["label"],
                            row["scenario"],
                            item["strategy"],
                            k,
                            v["mean"],
                            v["min"],
                            v["max"],
                        ],
                    )
                )
    return f.getvalue()
