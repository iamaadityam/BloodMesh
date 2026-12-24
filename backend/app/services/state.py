import logging
from collections import defaultdict
from dataclasses import asdict
from datetime import datetime

import httpx

from backend.app.forecasting.methods import weighted_moving_average
from backend.app.models.entities import (
    BloodRequest,
    ConsumptionSeries,
    Institution,
    InventoryBatch,
    ReservePolicy,
    Transfer,
)
from backend.app.routing.provider import DemoRoutesProvider

logger = logging.getLogger(__name__)

# The service failed, or it answered with something that is not a route matrix.
ROUTING_FAILURES = (httpx.HTTPError, ValueError, LookupError, TypeError, AttributeError)


def as_dict(row):
    return asdict(row)


def build_state(db, provider=None, blocked=None, traffic_multiplier=1.0, fresh=False):
    now = datetime.utcnow()
    institutions = {
        i.id: {
            "id": i.id,
            "name": i.name,
            "type": i.type,
            "lat": i.lat,
            "lng": i.lng,
            "operating_status": i.operating_status,
            "licence_valid": i.licence_valid,
            "transport_available": i.transport_available,
        }
        for i in db.all(Institution)
    }
    # Before the batches: an approval after this read then changes a transfer that a new plan
    # replaces, so that plan conflicts and starts again instead of counting its units twice.
    active = defaultdict(int)
    for t in db.all(Transfer, fresh=fresh):
        if t.status not in ("APPROVED", "DISPATCHED"):
            continue
        for a in t.allocation or []:
            active[a["request_id"]] += a["quantity"]
    batches = []
    stock = defaultdict(int)
    reserves = defaultdict(int)
    for b in db.all(InventoryBatch, fresh=fresh):
        row = as_dict(b)
        batches.append(row)
        if b.screening_status == "CLEARED" and b.expires_at > now:
            stock[(b.institution_id, b.component, b.blood_group)] += b.quantity_available
    for p in db.all(ReservePolicy):
        reserves[(p.institution_id, p.component, p.blood_group)] += (
            p.minimum_reserve + p.safety_buffer
        )
    reqs = []
    for r in db.all(BloodRequest, fresh=fresh):
        if r.status not in ("OPEN", "PARTIAL"):
            continue
        d = as_dict(r)
        d["quantity_outstanding"] = max(
            0, r.quantity_requested - r.quantity_fulfilled - active[r.id]
        )
        if d["quantity_outstanding"]:
            reqs.append(d)
    demand_series = {}
    for c in db.all(ConsumptionSeries):
        demand_series[(c.institution_id, c.component, c.blood_group)] = list(c.units)[-90:]
    daily = {key: weighted_moving_average(values, 7) for key, values in demand_series.items()}
    provider = provider or DemoRoutesProvider(blocked, traffic_multiplier)
    routes = {}
    if hasattr(provider, "route_matrix_sync"):
        candidates = [
            i
            for i in institutions.values()
            if i["operating_status"] == "OPERATIONAL"
            and i["licence_valid"]
            and i["transport_available"]
        ]
        try:
            matrix = provider.route_matrix_sync(candidates)
        except ROUTING_FAILURES as exc:
            # Not the message: it can hold the address that was called.
            logger.warning("Live travel times failed (%s), using estimates", type(exc).__name__)
            fallback = DemoRoutesProvider(blocked, traffic_multiplier)
            fallback.routing_source = "estimate_fallback"
            return build_state(db, fallback, blocked, traffic_multiplier, fresh)
        for pair, route in matrix.items():
            routes[pair] = {
                "distance_km": route.distance_km,
                # The estimates already include the network's traffic setting.
                "eta_minutes": max(1, round(route.eta_minutes * traffic_multiplier)),
                "routing_source": route.routing_source,
                "allowed": route.allowed,
                "reason": route.reason,
            }
    else:
        for source in institutions.values():
            for dest in institutions.values():
                route = provider.route(source, dest, now)
                routes[(source["id"], dest["id"])] = {
                    "distance_km": route.distance_km,
                    "eta_minutes": route.eta_minutes,
                    "routing_source": route.routing_source,
                    "allowed": route.allowed,
                    "reason": route.reason,
                }
    for pair in blocked or set():
        for direction in (pair, (pair[1], pair[0])):
            if direction in routes:
                routes[direction]["allowed"] = False
                routes[direction]["reason"] = "route blocked"
    return {
        "now": now,
        "institutions": institutions,
        "batches": batches,
        "requests": reqs,
        "stock": dict(stock),
        "reserves": dict(reserves),
        "routes": routes,
        "daily_demand": dict(daily),
    }
