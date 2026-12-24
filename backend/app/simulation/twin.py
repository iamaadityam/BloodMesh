"""Discrete-event digital twin of the blood network (pitch deck slide 7 and slide 8 KPIs).

Hour-by-hour simulation over a copy of the live synthetic network state:

* Hospitals consume stock (Poisson demand at the WMA-forecast hourly rate, FEFO, exact group).
* Demand that local stock cannot meet becomes an URGENT shortfall request due within 6 h.
* Every ``replan_hours`` the strategy under test plans transfers for open shortfalls plus
  ROUTINE top-ups (24 h of forecast cover). Units leave the source at once and arrive after the
  route ETA; arrivals after a request's deadline count as late.
* Unused units expire and count as wastage.
* Blood banks receive seeded daily donor collections sized to network demand
  (``supply_ratio``), so the network as a whole has enough blood and outcomes depend on
  where units are sent and when.

Every strategy sees the same seeded demand, scenario events and starting stock, so differences
in the KPIs come only from allocation decisions. Results are synthetic.
"""

from __future__ import annotations

import heapq
import math
import random
from copy import deepcopy
from datetime import timedelta
from statistics import mean
from time import perf_counter

from backend.app.config import (
    COMPONENT_CONFIG,
    FIXED_SHIPMENT_COST_INR,
    TRANSPORT_COST_PER_KM_INR,
)
from backend.app.enums import CompatMode, Component, Strategy
from backend.app.optimization.solver import optimize

SCENARIOS = {
    "NORMAL": "Baseline demand with no disruption.",
    "EMERGENCY_SURGE": "Sudden multi-trauma demand spike at one hub hospital.",
    "DEMAND_SPIKE": "Clustered surgical schedule across neighbouring regional hospitals.",
    "TRAFFIC_DISRUPTION": "Major corridor delay; replans reroute on updated ETAs.",
    "MASS_EXPIRY": "Coordinated wave of near-expiry stock across blood banks.",
}
DEFAULT_STRATEGIES = [
    Strategy.INDEPENDENT,
    Strategy.NEAREST_FIRST,
    Strategy.MIN_COST_FLOW,
    Strategy.BLOODMESH,
]
BASELINE = Strategy.NEAREST_FIRST
NEAR_EXPIRY_H = 72
COLLECTION_HOUR = 8  # daily donor collections arrive at blood banks
SHORTFALL_DEADLINE_H = 6
SHIPMENT_KPIS = {"avg_delivery_min", "transport_cost_inr"}
KPI_DIRECTION = {  # True = higher is better
    "wastage_pct": False,
    "urgent_fulfilment_pct": True,
    "avg_delivery_min": False,
    "transport_cost_inr": False,
    "inventory_utilisation_pct": True,
    "fulfilment_pct": True,
    "unmet_units": False,
    "late_units": False,
    "distance_km": False,
    "shipments": False,
    "runtime_ms": False,
}


def _poisson(rng: random.Random, lam: float) -> int:
    if lam <= 0:
        return 0
    limit, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= limit:
            return k
        k += 1


class _Sim:
    def __init__(
        self, base, strategy, scenario, seed, horizon, replan, mode, budget, supply_ratio=1.0
    ):
        self.supply_ratio = supply_ratio
        self.supply_rng = random.Random(20_000 + seed)
        self.strategy = strategy
        self.scenario = scenario
        self.horizon = horizon
        self.replan = replan
        self.mode = mode
        self.budget = budget
        self.rng = random.Random(seed)
        self.event_rng = random.Random(10_000 + seed)
        self.now0 = base["now"]
        self.institutions = deepcopy(base["institutions"])
        self.base_routes = deepcopy(base["routes"])
        self.reserves = dict(base["reserves"])
        self.batches = []
        for b in base["batches"]:
            if b["screening_status"] != "CLEARED" or b["expires_at"] <= self.now0:
                continue
            if b["quantity_available"] <= 0:
                continue
            self.batches.append(
                {
                    "id": b["id"],
                    "institution_id": b["institution_id"],
                    "component": b["component"],
                    "blood_group": b["blood_group"],
                    "phenotype_tags": list(b.get("phenotype_tags") or []),
                    "qty": b["quantity_available"],
                    "collected_at": b.get("collected_at", self.now0),
                    "expires_at": b["expires_at"],
                }
            )
        self.next_batch_id = max([b["id"] for b in self.batches] + [0]) + 1
        self.hospitals = [
            i["id"]
            for i in self.institutions.values()
            if i["type"] == "HOSPITAL"
            and i["operating_status"] == "OPERATIONAL"
            and i["licence_valid"]
            and i["transport_available"]
        ]
        self.rates = {
            key: rate / 24.0
            for key, rate in base["daily_demand"].items()
            if key[0] in self.hospitals and rate > 0
        }
        self.banks = [
            i["id"]
            for i in self.institutions.values()
            if i["type"] == "BLOOD_BANK"
            and i["operating_status"] == "OPERATIONAL"
            and i["licence_valid"]
        ]
        self.requests: list[dict] = []
        self.next_request_id = 1
        self.in_flight: list[tuple] = []
        self.seq = 0
        self.metrics = {
            "demand_units": 0,
            "urgent_units": 0,
            "urgent_on_time": 0,
            "served_on_time": 0,
            "late_units": 0,
            "unmet_units": 0,
            "wasted_units": 0,
            "stocked_units": sum(b["qty"] for b in self.batches),
            "shipments": [],
            "runtime_ms": 0.0,
            "at_risk_units": 0,
            "collected_units": 0,
        }
        self.at_risk_seen: set[int] = set()
        self.timeline = []
        self.multipliers: dict[int, float] = {}
        self.corridor_factor = 1.0
        self.new_shortfall = False
        self.replans = 0
        self._setup_scenario()

    # ---- scenario ------------------------------------------------------------------------
    def _setup_scenario(self):
        r = self.event_rng
        self.scheduled: dict[int, list] = {}
        if not self.hospitals:
            return
        if self.scenario == "EMERGENCY_SURGE":
            hub = r.choice(sorted(self.hospitals))
            self.surge_hub = hub
            self.scheduled.setdefault(2, []).append(("surge", hub))
        elif self.scenario == "DEMAND_SPIKE":
            first = r.choice(sorted(self.hospitals))
            here = self.institutions[first]
            near = sorted(
                self.hospitals,
                key=lambda h: (
                    (self.institutions[h]["lat"] - here["lat"]) ** 2
                    + (self.institutions[h]["lng"] - here["lng"]) ** 2
                ),
            )[:3]
            self.spike_cluster = near
        elif self.scenario == "MASS_EXPIRY":
            banks = {i for i, v in self.institutions.items() if v["type"] == "BLOOD_BANK"}
            for b in self.batches:
                if b["institution_id"] in banks and r.random() < 0.35:
                    b["expires_at"] = self.now0 + timedelta(hours=r.randint(12, 60))

    def _demand_multiplier(self, iid, component, hour):
        if self.scenario == "EMERGENCY_SURGE" and iid == getattr(self, "surge_hub", None):
            return 3.0 if 2 <= hour < 14 else 1.0
        if self.scenario == "DEMAND_SPIKE" and iid in getattr(self, "spike_cluster", []):
            return 2.5 if component == "RBC" and 12 <= hour < 36 else 1.0
        return 1.0

    def _routes(self, hour):
        if self.scenario != "TRAFFIC_DISRUPTION" or not (6 <= hour < 30):
            return self.base_routes
        routes = {}
        for (a, b), route in self.base_routes.items():
            ia, ib = self.institutions.get(a), self.institutions.get(b)
            corridor = ia and ib and 28.55 <= ia["lat"] <= 28.70 and 28.55 <= ib["lat"] <= 28.70
            factor = 3.0 if corridor else 1.3
            routes[(a, b)] = {**route, "eta_minutes": max(1, round(route["eta_minutes"] * factor))}
        return routes

    # ---- helpers -------------------------------------------------------------------------
    def _now(self, hour):
        return self.now0 + timedelta(hours=hour)

    def _new_request(self, iid, comp, group, qty, urgency, due, kind):
        req = {
            "id": self.next_request_id,
            "institution_id": iid,
            "component": comp,
            "blood_group": group,
            "required_phenotype_tags": [],
            "quantity_requested": qty,
            "quantity_fulfilled": 0,
            "outstanding": qty,
            "urgency": urgency,
            "required_by": due,
            "status": "OPEN",
            "kind": kind,
        }
        self.next_request_id += 1
        self.requests.append(req)
        if urgency in ("URGENT", "CRITICAL"):
            self.metrics["urgent_units"] += qty
            self.new_shortfall = True
        return req

    def _local_stock(self, iid, comp, group, now):
        return [
            b
            for b in self.batches
            if b["institution_id"] == iid
            and b["component"] == comp
            and b["blood_group"] == group
            and b["qty"] > 0
            and b["expires_at"] > now
        ]

    def _consume(self, iid, comp, group, qty, now):
        served = 0
        for b in sorted(self._local_stock(iid, comp, group, now), key=lambda x: x["expires_at"]):
            take = min(b["qty"], qty - served)
            b["qty"] -= take
            served += take
            if served == qty:
                break
        return served

    def _inbound(self, request_id):
        return sum(t["qty"] for _, _, t in self.in_flight if t["request_id"] == request_id)

    # ---- event steps ---------------------------------------------------------------------
    def _scenario_events(self, hour, now):
        for kind, target in self.scheduled.get(hour, []):
            if kind == "surge":
                for group, qty in (("O-", 3), ("O+", 6), ("A+", 4)):
                    self.metrics["demand_units"] += qty
                    self._new_request(
                        target, "RBC", group, qty, "CRITICAL", now + timedelta(hours=4), "patient"
                    )

    def _arrivals(self, now):
        while self.in_flight and self.in_flight[0][0] <= now:
            arrival, _, t = heapq.heappop(self.in_flight)
            req = next((r for r in self.requests if r["id"] == t["request_id"]), None)
            qty = t["qty"]
            if req and req["status"] == "OPEN" and req["kind"] == "patient":
                use = min(qty, req["outstanding"])
                req["outstanding"] -= use
                req["quantity_fulfilled"] += use
                if arrival <= req["required_by"]:
                    self.metrics["served_on_time"] += use
                    if req["urgency"] in ("URGENT", "CRITICAL"):
                        self.metrics["urgent_on_time"] += use
                else:
                    self.metrics["late_units"] += use
                if req["outstanding"] == 0:
                    req["status"] = "FULFILLED"
                qty -= use
            elif req and req["status"] == "OPEN":
                req["outstanding"] = max(0, req["outstanding"] - qty)
                if req["outstanding"] == 0:
                    req["status"] = "FULFILLED"
            if qty > 0:  # top-up stock or surplus after the patient was served
                self.batches.append(
                    {
                        "id": self.next_batch_id,
                        "institution_id": t["dest"],
                        "component": t["component"],
                        "blood_group": t["blood_group"],
                        "phenotype_tags": [],
                        "qty": qty,
                        "collected_at": now,
                        "expires_at": t["expires_at"],
                    }
                )
                self.next_batch_id += 1

    def _collections(self, hour, now):
        if hour % 24 != COLLECTION_HOUR or not self.banks:
            return
        daily: dict[tuple, float] = {}
        for (_iid, comp, group), lam in self.rates.items():
            daily[(comp, group)] = daily.get((comp, group), 0.0) + lam * 24
        for (comp, group), units in sorted(daily.items()):
            per_bank = units * self.supply_ratio / len(self.banks)
            shelf = COMPONENT_CONFIG[Component(comp)].shelf_life_hours
            for bank in self.banks:
                qty = _poisson(self.supply_rng, per_bank)
                if not qty:
                    continue
                # Collected units need ~12 h of testing before release.
                self.batches.append(
                    {
                        "id": self.next_batch_id,
                        "institution_id": bank,
                        "component": comp,
                        "blood_group": group,
                        "phenotype_tags": [],
                        "qty": qty,
                        "collected_at": now,
                        "expires_at": now + timedelta(hours=shelf),
                    }
                )
                self.next_batch_id += 1
                self.metrics["stocked_units"] += qty
                self.metrics["collected_units"] += qty

    def _demand(self, hour, now):
        for (iid, comp, group), lam in sorted(self.rates.items()):
            d = _poisson(self.rng, lam * self._demand_multiplier(iid, comp, hour))
            if not d:
                continue
            self.metrics["demand_units"] += d
            served = self._consume(iid, comp, group, d, now)
            self.metrics["served_on_time"] += served
            short = d - served
            if short:
                open_req = next(
                    (
                        r
                        for r in self.requests
                        if r["status"] == "OPEN"
                        and r["kind"] == "patient"
                        and r["urgency"] == "URGENT"
                        and (r["institution_id"], r["component"], r["blood_group"])
                        == (iid, comp, group)
                    ),
                    None,
                )
                if open_req:
                    open_req["outstanding"] += short
                    open_req["quantity_requested"] += short
                    self.metrics["urgent_units"] += short
                    self.new_shortfall = True
                else:
                    self._new_request(
                        iid,
                        comp,
                        group,
                        short,
                        "URGENT",
                        now + timedelta(hours=SHORTFALL_DEADLINE_H),
                        "patient",
                    )

    def _expire(self, now):
        for b in self.batches:
            if b["qty"] <= 0:
                continue
            hours_left = (b["expires_at"] - now).total_seconds() / 3600
            if hours_left <= NEAR_EXPIRY_H and b["id"] not in self.at_risk_seen:
                self.at_risk_seen.add(b["id"])
                self.metrics["at_risk_units"] += b["qty"]
            if hours_left <= 0:
                self.metrics["wasted_units"] += b["qty"]
                b["qty"] = 0
        for r in self.requests:
            if r["status"] == "OPEN" and r["required_by"] <= now:
                if r["kind"] == "patient":
                    pending = r["outstanding"] - self._inbound(r["id"])
                    if pending > 0:
                        self.metrics["unmet_units"] += pending
                        r["outstanding"] -= pending
                    if r["outstanding"] == 0:
                        r["status"] = "CLOSED"
                else:
                    r["status"] = "CLOSED"

    def _top_up_requests(self, hour, now):
        for (iid, comp, group), lam in sorted(self.rates.items()):
            target = math.ceil(lam * 24 * self._demand_multiplier(iid, comp, hour))
            have = sum(b["qty"] for b in self._local_stock(iid, comp, group, now))
            pending = [
                r
                for r in self.requests
                if r["status"] == "OPEN"
                and (r["institution_id"], r["component"], r["blood_group"]) == (iid, comp, group)
            ]
            inbound = sum(self._inbound(r["id"]) for r in pending)
            open_top_up = next((r for r in pending if r["kind"] == "top_up"), None)
            gap = (
                target
                - have
                - inbound
                - sum(r["outstanding"] for r in pending if r["kind"] == "patient")
            )
            if gap > 0:
                if open_top_up:
                    open_top_up["outstanding"] = max(open_top_up["outstanding"], gap)
                    open_top_up["required_by"] = now + timedelta(hours=24)
                else:
                    self._new_request(
                        iid, comp, group, gap, "ROUTINE", now + timedelta(hours=24), "top_up"
                    )

    def _plan(self, hour, now):
        routes = self._routes(hour)
        stock: dict[tuple, int] = {}
        opt_batches = []
        for b in self.batches:
            if b["qty"] <= 0 or b["expires_at"] <= now:
                continue
            key = (b["institution_id"], b["component"], b["blood_group"])
            stock[key] = stock.get(key, 0) + b["qty"]
            opt_batches.append(
                {
                    "id": b["id"],
                    "institution_id": b["institution_id"],
                    "component": b["component"],
                    "blood_group": b["blood_group"],
                    "phenotype_tags": b["phenotype_tags"],
                    "quantity_total": b["qty"],
                    "quantity_available": b["qty"],
                    "quantity_reserved": 0,
                    "collected_at": b["collected_at"],
                    "expires_at": b["expires_at"],
                    "screening_status": "CLEARED",
                }
            )
        opt_requests = []
        for r in self.requests:
            if r["status"] != "OPEN":
                continue
            outstanding = r["outstanding"] - self._inbound(r["id"])
            if outstanding <= 0:
                continue
            opt_requests.append({**r, "quantity_outstanding": outstanding})
        if not opt_requests or not opt_batches:
            return
        state = {
            "now": now,
            "institutions": self.institutions,
            "batches": opt_batches,
            "requests": opt_requests,
            "stock": stock,
            "reserves": self.reserves,
            "routes": routes,
            "daily_demand": {k: v * 24 for k, v in self.rates.items()},
        }
        t0 = perf_counter()
        result = optimize(state, self.strategy, self.mode, self.budget)
        self.metrics["runtime_ms"] += (perf_counter() - t0) * 1000
        by_id = {b["id"]: b for b in self.batches}
        req_by_id = {r["id"]: r for r in self.requests}
        pairs = set()
        for item in result["plan"]:
            b = by_id[item["batch_id"]]
            r = req_by_id[item["request_id"]]
            if b["institution_id"] == r["institution_id"]:
                continue
            route = routes[(b["institution_id"], r["institution_id"])]
            b["qty"] -= item["quantity"]
            arrival = now + timedelta(minutes=route["eta_minutes"])
            self.seq += 1
            heapq.heappush(
                self.in_flight,
                (
                    arrival,
                    self.seq,
                    {
                        "request_id": r["id"],
                        "dest": r["institution_id"],
                        "qty": item["quantity"],
                        "component": b["component"],
                        "blood_group": b["blood_group"],
                        "expires_at": b["expires_at"],
                    },
                ),
            )
            pair = (b["institution_id"], r["institution_id"], hour)
            if pair not in pairs:
                pairs.add(pair)
                self.metrics["shipments"].append(
                    {"eta_minutes": route["eta_minutes"], "distance_km": route["distance_km"]}
                )

    # ---- run -----------------------------------------------------------------------------
    def run(self):
        for hour in range(self.horizon + 1):
            now = self._now(hour)
            self._scenario_events(hour, now)
            self._arrivals(now)
            if hour < self.horizon:
                self._collections(hour, now)
                self._demand(hour, now)
            self._expire(now)
            scheduled = hour % self.replan == 0
            if hour < self.horizon and (scheduled or self.new_shortfall):
                # Scheduled replans also top up stock; an urgent shortfall triggers an
                # immediate replan, as an SOS request does in the live system.
                if scheduled:
                    self._top_up_requests(hour, now)
                self._plan(hour, now)
                self.replans += 1
            self.new_shortfall = False
            self.timeline.append(
                {
                    "hour": hour,
                    "wasted_units": self.metrics["wasted_units"],
                    "unmet_units": self.metrics["unmet_units"],
                    "served_on_time": self.metrics["served_on_time"],
                    "in_transit_units": sum(t["qty"] for _, _, t in self.in_flight),
                }
            )
        # Units that are on the road when the period ends still reach the patient.
        self.in_transit_at_end = sum(t["qty"] for _, _, t in self.in_flight)
        if self.in_flight:
            self._arrivals(max(arrival for arrival, _, _ in self.in_flight))
        # Patient demand that nothing was sent for is unmet.
        for r in self.requests:
            if r["status"] == "OPEN" and r["kind"] == "patient":
                self.metrics["unmet_units"] += r["outstanding"]
        return self._kpis()

    def _kpis(self):
        m = self.metrics
        ships = m["shipments"]
        distance = sum(s["distance_km"] for s in ships)
        return {
            "wastage_pct": 100 * m["wasted_units"] / m["stocked_units"]
            if m["stocked_units"]
            else 0.0,
            "urgent_fulfilment_pct": 100 * m["urgent_on_time"] / m["urgent_units"]
            if m["urgent_units"]
            else 100.0,
            "avg_delivery_min": mean(s["eta_minutes"] for s in ships) if ships else 0.0,
            "transport_cost_inr": distance * TRANSPORT_COST_PER_KM_INR
            + len(ships) * FIXED_SHIPMENT_COST_INR,
            "inventory_utilisation_pct": 100
            * (m["at_risk_units"] - min(m["wasted_units"], m["at_risk_units"]))
            / m["at_risk_units"]
            if m["at_risk_units"]
            else 100.0,
            "fulfilment_pct": 100 * m["served_on_time"] / m["demand_units"]
            if m["demand_units"]
            else 100.0,
            "unmet_units": m["unmet_units"],
            "late_units": m["late_units"],
            "wasted_units": m["wasted_units"],
            "demand_units": m["demand_units"],
            "distance_km": distance,
            "shipments": len(ships),
            "runtime_ms": m["runtime_ms"],
            "in_transit_at_end": self.in_transit_at_end,
            "replans": self.replans,
            "collected_units": m["collected_units"],
        }


def run_twin(
    base_state: dict,
    scenario: str = "NORMAL",
    strategies=None,
    seeds: int = 3,
    horizon_hours: int = 72,
    replan_hours: int = 6,
    compat_mode: CompatMode = CompatMode.COMPATIBLE,
    time_budget_s: float = 2.0,  # what live plans get
    supply_ratio: float = 1.0,
) -> dict:
    if scenario not in SCENARIOS:
        raise ValueError(f"unknown scenario {scenario}")
    strategies = [Strategy(s) for s in (strategies or DEFAULT_STRATEGIES)]
    if BASELINE not in strategies:
        strategies.insert(0, BASELINE)
    started = perf_counter()
    per_strategy = {}
    timelines = {}
    for strategy in strategies:
        runs = []
        for seed in range(seeds):
            sim = _Sim(
                base_state,
                strategy,
                scenario,
                seed,
                horizon_hours,
                replan_hours,
                compat_mode,
                time_budget_s,
                supply_ratio,
            )
            runs.append(sim.run())
            if seed == 0:
                timelines[strategy.value] = sim.timeline
        keys = runs[0].keys()
        per_strategy[strategy.value] = {
            k: {
                "mean": round(mean(r[k] for r in runs), 3),
                "min": round(min(r[k] for r in runs), 3),
                "max": round(max(r[k] for r in runs), 3),
            }
            for k in keys
        }
    base = per_strategy[BASELINE.value]
    comparison = {}
    for name, kpis in per_strategy.items():
        if name == BASELINE.value:
            continue
        comparison[name] = {}
        for k, higher_better in KPI_DIRECTION.items():
            v, b = kpis[k]["mean"], base[k]["mean"]
            if k in SHIPMENT_KPIS and kpis["shipments"]["mean"] == 0:
                # No transfers made: delivery time and transport cost are undefined, not "better".
                comparison[name][k] = {"delta": None, "pct": None, "verdict": "not_applicable"}
                continue
            if v == b:
                verdict = "equal"
            else:
                verdict = "better" if (v > b) == higher_better else "worse"
            comparison[name][k] = {
                "delta": round(v - b, 3),
                "pct": None if b == 0 else round((v - b) / abs(b) * 100, 2),
                "verdict": verdict,
            }
    return {
        "label": "Discrete-event simulation on synthetic data",
        "scenario": scenario,
        "scenario_description": SCENARIOS[scenario],
        "seeds": seeds,
        "horizon_hours": horizon_hours,
        "replan_hours": replan_hours,
        "compat_mode": compat_mode.value,
        "supply_ratio": supply_ratio,
        "baseline": BASELINE.value,
        "strategies": per_strategy,
        "vs_baseline": comparison,
        "timeline": timelines,
        "wall_time_ms": round((perf_counter() - started) * 1000, 1),
        "notes": [
            "Same seeded demand, events and starting stock for every strategy.",
            "Demand rates come from the weighted-moving-average forecast of synthetic history.",
            "Results are simulated and are not evidence of real-world performance.",
        ],
    }
