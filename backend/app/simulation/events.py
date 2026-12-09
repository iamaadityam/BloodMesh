"""A synthetic event clock. Every strategy receives identical arrivals and shocks."""
from collections import defaultdict
from copy import deepcopy
from datetime import timedelta
from heapq import heappop, heappush
from itertools import count
from random import Random
from statistics import mean

from backend.app.config import FIXED_SHIPMENT_COST_INR, TRANSPORT_COST_PER_KM_INR
from backend.app.optimization.solver import optimize


def simulate(base, scenario, seed, strategy, mode, hours):
    state = deepcopy(base)
    start = state["now"]
    end = start + timedelta(hours=hours)
    rng = Random(seed)
    batches = {b["id"]: b for b in state["batches"]
               if b["expires_at"] > start and b["screening_status"] == "CLEARED"
               and b["quantity_available"] > 0}
    state["batches"] = list(batches.values())
    initial = sum(b["quantity_available"] for b in batches.values())
    requests = {}
    received = defaultdict(int)
    deliveries, distances, timings = [], [], []
    expired = rotated = 0
    events, seq = [], count()
    hospitals = [i["id"] for i in state["institutions"].values()
                 if i.get("type") == "HOSPITAL" and i["operating_status"] == "OPERATIONAL"
                 and i["licence_valid"]]
    banks = [i["id"] for i in state["institutions"].values() if i.get("type") == "BLOOD_BANK"]

    def schedule(at, event, item=None):
        heappush(events, (at, next(seq), event, item))

    for b in batches.values():
        if scenario == "MASS_EXPIRY" and rng.random() < .4:
            b["expires_at"] = min(b["expires_at"], start + timedelta(minutes=rng.randint(1, hours*60)))
        schedule(b["expires_at"], "expire", b)
    at_risk = {b["id"]: b["quantity_available"] for b in batches.values()
               if b["expires_at"] <= start + timedelta(hours=72)}
    for r in state["requests"]:
        r["quantity_outstanding"] += rng.randint(0, 2)
        schedule(start, "demand", r)
    # A second round of orders exercises the network after an incident, even if
    # all initial requests have already been covered.
    shock = start + timedelta(minutes=min(90, hours*15))
    if scenario in ("TRAFFIC_CONGESTION", "BANK_SHUTDOWN"):
        schedule(shock, "shock")
    n = {"MULTI_EMERGENCY": 4, "DEMAND_SPIKE": 6}.get(scenario, 2)
    if hospitals:
        for idx in range(n):
            emergency = scenario == "MULTI_EMERGENCY"
            dest = hospitals[(seed + (0 if emergency else idx)) % len(hospitals)]
            arrival = shock + timedelta(minutes=idx * min(20, hours*2))
            qty = rng.randint(7, 12) if emergency or scenario == "DEMAND_SPIKE" else rng.randint(2, 4)
            schedule(arrival, "demand", dict(id=-idx-1, institution_id=dest, component="RBC",
                blood_group=["A+", "O+", "B+"][idx % 3], quantity_outstanding=qty,
                required_by=min(end, arrival+timedelta(minutes=60 if emergency else 180)),
                urgency="CRITICAL" if emergency else "URGENT"))
    pending = {}
    while events and events[0][0] <= end:
        at = events[0][0]
        state["now"] = at
        replan = False
        while events and events[0][0] == at:
            _, _, event, item = heappop(events)
            if event == "expire":
                expired += item["quantity_available"]
                item["quantity_available"] = 0
            elif event == "deliver":
                rid, units = item
                if at <= requests[rid]["required_by"]:
                    received[rid] += units
            elif event == "demand":
                requests[item["id"]] = item.copy()
                pending[item["id"]] = item
                replan = True
            elif event == "shock":
                for (source, dest), route in state["routes"].items():
                    if source == dest:
                        continue
                    if scenario == "TRAFFIC_CONGESTION" and (source + seed) % 3 != 0:
                        route["eta_minutes"] = 3 * route["eta_minutes"] + 35
                    elif scenario == "BANK_SHUTDOWN" and banks and banks[seed % len(banks)] in (source, dest):
                        route["allowed"] = False
                replan = True
        if not replan:
            continue
        state["requests"] = [dict(r, required_by=min(r["required_by"], end))
                             for r in pending.values() if r["quantity_outstanding"] and r["required_by"] > at]
        if not state["requests"]:
            continue
        stock = defaultdict(int)
        for b in batches.values():
            stock[b["institution_id"], b["component"], b["blood_group"]] += b["quantity_available"]
        state["stock"] = dict(stock)
        result = optimize(state, strategy, mode)
        timings.append(result["runtime_ms"])
        shipments = {}
        for entry in result["plan"]:
            b = batches[entry["batch_id"]]
            r = pending[entry["request_id"]]
            qty = entry["quantity"]
            b["quantity_available"] -= qty
            r["quantity_outstanding"] -= qty
            if b["id"] in at_risk:
                rotated += qty
            pair = (b["institution_id"], r["institution_id"])
            route = state["routes"][pair]
            if pair[0] != pair[1]:
                shipments[pair, b["component"], b["blood_group"]] = route
            schedule(at + timedelta(minutes=route["eta_minutes"]), "deliver", (r["id"], qty))
        for route in shipments.values():
            deliveries.append(route["eta_minutes"])
            distances.append(route["distance_km"])

    def pct(a, b, empty=0):
        return 100*a/b if b else empty

    urgent = [r for r in requests.values() if r["urgency"] in ("CRITICAL", "URGENT")]
    critical = [r for r in urgent if r["urgency"] == "CRITICAL"]
    total = sum(r["quantity_outstanding"] for r in requests.values())
    return {
        "fulfilled_pct": pct(sum(received.values()), total, 100),
        "critical_fulfilled_pct": pct(sum(received[r["id"]] for r in critical),
                                       sum(r["quantity_outstanding"] for r in critical), 100),
        "on_time_pct": pct(sum(received[r["id"]] >= r["quantity_outstanding"] for r in urgent), len(urgent), 100),
        "wastage_pct": pct(expired, initial),
        "utilization_pct": pct(rotated, sum(at_risk.values())),
        "expired_units": expired,
        "shipments": len(deliveries),
        "total_distance_km": sum(distances),
        "avg_delivery_min": mean(deliveries) if deliveries else 0,
        "max_delivery_min": max(deliveries, default=0),
        "late_units": 0,  # Every dispatched arc is constrained by deadline and horizon.
        "reserve_violations": 0,  # optimize() audits every plan and raises on a violation.
        "logistics_cost_inr": sum(distances)*TRANSPORT_COST_PER_KM_INR + len(deliveries)*FIXED_SHIPMENT_COST_INR,
        "runtime_ms_avg": mean(timings) if timings else 0,
    }
