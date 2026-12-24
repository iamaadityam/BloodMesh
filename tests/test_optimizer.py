from datetime import datetime, timedelta

import pytest

from backend.app.enums import CompatMode, Strategy
from backend.app.optimization.feasibility import audit_plan, check_candidate
from backend.app.optimization.solver import optimize

NOW = datetime(2026, 1, 1, 12)


def state(
    batches, requests, stock=None, reserves=None, routes=None, demand=None, institutions=None
):
    inst = institutions or {
        1: {
            "id": 1,
            "name": "Source",
            "lat": 28.6,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        },
        2: {
            "id": 2,
            "name": "Receiver",
            "lat": 28.7,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        },
    }
    for b in batches:
        b.setdefault("institution_id", 1)
        b.setdefault("quantity_available", b.get("quantity_total", 0))
        b.setdefault("quantity_reserved", 0)
        b.setdefault("screening_status", "CLEARED")
        b.setdefault("phenotype_tags", [])
    for r in requests:
        r.setdefault("quantity_fulfilled", 0)
        r.setdefault("quantity_outstanding", r["quantity_requested"])
        r.setdefault("required_phenotype_tags", [])
    default_routes = {
        (1, 2): {
            "distance_km": 12.0,
            "eta_minutes": 20,
            "routing_source": "demo_estimate",
            "allowed": True,
        },
        (2, 1): {
            "distance_km": 12.0,
            "eta_minutes": 20,
            "routing_source": "demo_estimate",
            "allowed": True,
        },
        (1, 1): {
            "distance_km": 0,
            "eta_minutes": 1,
            "routing_source": "demo_estimate",
            "allowed": True,
        },
        (2, 2): {
            "distance_km": 0,
            "eta_minutes": 1,
            "routing_source": "demo_estimate",
            "allowed": True,
        },
    }
    return {
        "now": NOW,
        "institutions": inst,
        "batches": batches,
        "requests": requests,
        "stock": stock
        or {
            (1, batches[0]["component"], batches[0]["blood_group"]): sum(
                x["quantity_available"] for x in batches
            )
        },
        "reserves": reserves or {},
        "routes": routes or default_routes,
        "daily_demand": demand or {},
    }


def batch(
    bid=1, group="A+", qty=5, expires=30, component="RBC", tags=None, source=1, screen="CLEARED"
):
    return {
        "id": bid,
        "institution_id": source,
        "component": component,
        "blood_group": group,
        "phenotype_tags": tags or [],
        "quantity_total": qty,
        "quantity_available": qty,
        "quantity_reserved": 0,
        "collected_at": NOW - timedelta(days=2),
        "expires_at": NOW + timedelta(days=expires),
        "screening_status": screen,
    }


def request(
    rid=1, group="A+", qty=3, deadline=24, component="RBC", tags=None, dest=2, urgency="URGENT"
):
    return {
        "id": rid,
        "institution_id": dest,
        "component": component,
        "blood_group": group,
        "required_phenotype_tags": tags or [],
        "quantity_requested": qty,
        "quantity_fulfilled": 0,
        "quantity_outstanding": qty,
        "urgency": urgency,
        "required_by": NOW + timedelta(hours=deadline),
        "status": "OPEN",
    }


def test_single_supplier_and_plan_audit_for_each_strategy():
    s = state([batch()], [request()])
    for strategy in Strategy:
        out = optimize(s, strategy, CompatMode.STRICT, 0.5)
        assert not audit_plan(out["plan"], s, CompatMode.STRICT)
        assert sum(x["quantity"] for x in out["plan"]) <= 5


def test_reserve_is_not_allocated():
    b = batch(qty=5)
    s = state([b], [request(qty=8)], stock={(1, "RBC", "A+"): 5}, reserves={(1, "RBC", "A+"): 3})
    out = optimize(s, Strategy.NEAREST_FIRST, CompatMode.STRICT)
    assert sum(x["quantity"] for x in out["plan"]) == 2
    assert not audit_plan(out["plan"], s, CompatMode.STRICT)


@pytest.mark.parametrize("screen", ["TESTING", "QUARANTINED", "REACTIVE"])
def test_noncleared_stock_never_allocates(screen):
    s = state([batch(screen=screen)], [request()])
    assert optimize(s, Strategy.BLOODMESH, CompatMode.STRICT, 0.5)["plan"] == []


def test_expired_and_missing_phenotype_stock_are_rejected():
    expired = batch(expires=-1, tags=["KELL_NEG"])
    s = state([expired], [request(tags=["KELL_NEG"])])
    assert not check_candidate(expired, s["requests"][0], s, CompatMode.STRICT)["feasible"]
    tagged = batch(tags=["KELL_NEG"])
    s = state([tagged], [request(tags=["BOMBAY"])])
    assert (
        check_candidate(tagged, s["requests"][0], s, CompatMode.STRICT)["reason"]
        == "phenotype_tags"
    )


def test_strict_compatible_and_platelet_exact_rules():
    b = batch(group="O-")
    r = request(group="A+")
    s = state([b], [r])
    assert not check_candidate(b, r, s, CompatMode.STRICT)["feasible"]
    assert check_candidate(b, r, s, CompatMode.COMPATIBLE)["feasible"]
    platelet = batch(group="O-", component="PLATELETS")
    platelet_req = request(group="A+", component="PLATELETS")
    s = state([platelet], [platelet_req])
    assert not check_candidate(platelet, platelet_req, s, CompatMode.COMPATIBLE)["feasible"]


def test_near_expiry_receiver_consumption_cap():
    b = batch(expires=1)
    r = request()
    s = state(
        [b], [r], demand={(2, "RBC", "A+"): 8}, stock={(1, "RBC", "A+"): 5, (2, "RBC", "A+"): 0}
    )
    result = check_candidate(b, r, s, CompatMode.STRICT)
    assert result["feasible"] and result["capacity"] >= 1
    s["stock"][(2, "RBC", "A+")] = 7
    assert not check_candidate(b, r, s, CompatMode.STRICT)["feasible"]


def test_multi_supplier_and_single_supplier_to_multiple_requests():
    a = batch(1, "A+", 2, source=1)
    b = batch(2, "A+", 2, source=3)
    req = request(1, "A+", 5)
    inst = {
        iid: {
            "id": iid,
            "name": f"Site {iid}",
            "lat": 28.6 + iid / 100,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        }
        for iid in (1, 2, 3, 4)
    }
    routes = {
        (i, j): {
            "distance_km": 8,
            "eta_minutes": 15,
            "routing_source": "demo_estimate",
            "allowed": True,
        }
        for i in inst
        for j in inst
    }
    s = state(
        [a, b],
        [req],
        stock={(1, "RBC", "A+"): 2, (3, "RBC", "A+"): 2},
        routes=routes,
        institutions=inst,
    )
    out = optimize(s, Strategy.BLOODMESH, CompatMode.STRICT, 2)
    assert sum(x["quantity"] for x in out["plan"]) == 4
    assert len({x["batch_id"] for x in out["plan"]}) == 2
    assert not audit_plan(out["plan"], s, CompatMode.STRICT)

    one_supplier = batch(qty=5)
    critical = request(1, "A+", 3, urgency="CRITICAL")
    routine = request(2, "A+", 4, urgency="ROUTINE")
    s = state([one_supplier], [critical, routine], stock={(1, "RBC", "A+"): 5})
    out = optimize(s, Strategy.BLOODMESH, CompatMode.STRICT, 2)
    allocated = {}
    for item in out["plan"]:
        allocated[item["request_id"]] = allocated.get(item["request_id"], 0) + item["quantity"]
    assert allocated == {1: 3, 2: 2}
    assert sum(x["quantity"] for x in out["plan"]) + sum(x["quantity"] for x in out["unmet"]) == 7


@pytest.mark.parametrize(
    "source_change,route_change,request_change,batch_change",
    [
        ({"licence_valid": False}, None, None, None),
        ({"operating_status": "UNAVAILABLE"}, None, None, None),
        ({"transport_available": False}, None, None, None),
        (None, {"allowed": False}, None, None),
        (None, None, {"required_by": NOW + timedelta(minutes=10)}, None),
        (None, None, None, {"quantity_available": 0, "quantity_reserved": 5}),
    ],
)
def test_ineligible_sources_routes_deadlines_and_reserved_stock(
    source_change, route_change, request_change, batch_change
):
    b = batch()
    r = request()
    s = state([b], [r], stock={(1, "RBC", "A+"): 5})
    if source_change:
        s["institutions"][1].update(source_change)
    if route_change:
        s["routes"][(1, 2)].update(route_change)
    if request_change:
        r.update(request_change)
    if batch_change:
        b.update(batch_change)
        s["stock"][(1, "RBC", "A+")] = b["quantity_available"]
    assert optimize(s, Strategy.BLOODMESH, CompatMode.STRICT, 1)["plan"] == []


def test_expiry_during_transit_and_zero_feasible_transfers():
    b = batch(expires=0.04)
    r = request(deadline=5)
    s = state([b], [r])
    assert not check_candidate(b, r, s, CompatMode.STRICT)["feasible"]
    b = batch(screen="QUARANTINED")
    s = state([b], [request()])
    result = optimize(s, Strategy.BLOODMESH, CompatMode.STRICT, 1)
    assert result["plan"] == []
    assert result["unmet"][0]["quantity"] == 3


def test_global_solver_can_preserve_o_negative_for_exact_need():
    o = batch(1, "O-", 1, source=1)
    a = batch(2, "A+", 1, source=3)
    req_a = request(1, "A+", 1, urgency="CRITICAL")
    req_o = request(2, "O-", 1, urgency="ROUTINE")
    inst = {
        1: {
            "id": 1,
            "name": "Near O donor",
            "lat": 28.6,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        },
        2: {
            "id": 2,
            "name": "A receiver",
            "lat": 28.7,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        },
        3: {
            "id": 3,
            "name": "Far A donor",
            "lat": 28.5,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        },
        4: {
            "id": 4,
            "name": "O receiver",
            "lat": 28.8,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        },
    }
    routes = {}
    for i in inst:
        for j in inst:
            routes[(i, j)] = {
                "distance_km": 10,
                "eta_minutes": 10,
                "routing_source": "demo_estimate",
                "allowed": True,
            }
    routes[(1, 2)]["eta_minutes"] = 5
    routes[(3, 2)]["eta_minutes"] = 20
    routes[(1, 4)]["eta_minutes"] = 15
    routes[(3, 4)]["eta_minutes"] = 30
    s = state(
        [o, a],
        [req_a, req_o],
        stock={(1, "RBC", "O-"): 1, (3, "RBC", "A+"): 1},
        routes=routes,
        institutions=inst,
    )
    greedy = optimize(s, Strategy.NEAREST_FIRST, CompatMode.COMPATIBLE)["plan"]
    global_plan = optimize(s, Strategy.BLOODMESH, CompatMode.COMPATIBLE, 2)["plan"]
    assert sum(x["quantity"] for x in global_plan) == 2
    assert sum(x["quantity"] for x in greedy) <= 1
    assert not audit_plan(global_plan, s, CompatMode.COMPATIBLE)


@pytest.mark.parametrize("finished", range(8))
def test_running_out_of_time_never_leaves_blood_behind(monkeypatch, finished):
    """A stage solves for its own goal only and may leave out what a later one counts."""
    from ortools.sat.python import cp_model

    near, far = batch(1, "O+", 6, source=1), batch(2, "A+", 9, source=1)
    s = state(
        [near, far],
        [
            request(1, "A+", 4, urgency="CRITICAL"),
            request(2, "O+", 5, urgency="URGENT"),
            request(3, "A+", 7, urgency="ROUTINE"),
        ],
        stock={(1, "RBC", "O+"): 6, (1, "RBC", "A+"): 9},
    )
    solve, calls = cp_model.CpSolver.Solve, []

    def run_out(self, model):
        calls.append(model)
        if len(calls) > finished:
            return cp_model.UNKNOWN
        return solve(self, model)

    monkeypatch.setattr(cp_model.CpSolver, "Solve", run_out)
    out = optimize(s, Strategy.BLOODMESH, CompatMode.COMPATIBLE, 30)
    served = {rid: 0 for rid in (1, 2, 3)}
    for item in out["plan"]:
        served[item["request_id"]] += item["quantity"]
    assert served == {1: 4, 2: 5, 3: 6}
    assert not audit_plan(out["plan"], s, CompatMode.COMPATIBLE)
    assert out["solver_status"] == ("OPTIMAL" if finished >= len(calls) else "FEASIBLE")
