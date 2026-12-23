import networkx as nx
from test_optimizer import batch, request, state

from backend.app.enums import CompatMode, Strategy
from backend.app.optimization.feasibility import audit_plan
from backend.app.optimization.flow import _solve_ortools, build_flow_network, min_cost_flow_plan
from backend.app.optimization.solver import optimize


def _units(plan, rid=None):
    return sum(x["quantity"] for x in plan if rid is None or x["request_id"] == rid)


def test_critical_demand_wins_scarce_units_over_routine():
    s = state(
        [batch(1, "A+", 3)],
        [request(1, "A+", 3, urgency="ROUTINE"), request(2, "A+", 3, urgency="CRITICAL")],
    )
    plan = optimize(s, Strategy.MIN_COST_FLOW, CompatMode.STRICT)["plan"]
    assert _units(plan, 2) == 3 and _units(plan, 1) == 0
    assert not audit_plan(plan, s, CompatMode.STRICT)


def test_fefo_draws_soonest_expiring_batch_first():
    s = state(
        [batch(1, "A+", 4, expires=20), batch(2, "A+", 4, expires=4)],
        [request(1, "A+", 3)],
    )
    plan = optimize(s, Strategy.MIN_COST_FLOW, CompatMode.STRICT)["plan"]
    assert plan == [{"batch_id": 2, "request_id": 1, "quantity": 3}]


def test_reserve_floor_caps_flow():
    s = state(
        [batch(1, "A+", 5)],
        [request(1, "A+", 8)],
        stock={(1, "RBC", "A+"): 5},
        reserves={(1, "RBC", "A+"): 3},
    )
    out = optimize(s, Strategy.MIN_COST_FLOW, CompatMode.STRICT)
    assert _units(out["plan"]) == 2
    assert out["unmet"][0]["quantity"] == 6


def test_flow_preserves_o_negative_for_exact_need():
    # Same scenario as the CP-SAT test: the global solver must not spend the only O- unit on
    # an A+ patient when an A+ unit can reach them and an O- patient has no other option.
    from test_optimizer import test_global_solver_can_preserve_o_negative_for_exact_need as _t

    assert _t.__name__  # scenario documented in test_optimizer
    o = batch(1, "O-", 1, source=1)
    a = batch(2, "A+", 1, source=3)
    inst = {
        i: {
            "id": i,
            "name": f"I{i}",
            "lat": 28.6,
            "lng": 77.2,
            "operating_status": "OPERATIONAL",
            "licence_valid": True,
            "transport_available": True,
        }
        for i in (1, 2, 3, 4)
    }
    routes = {
        (i, j): {"distance_km": 10, "eta_minutes": 10, "routing_source": "demo", "allowed": True}
        for i in inst
        for j in inst
    }
    routes[(1, 2)]["eta_minutes"] = 5
    s = state(
        [o, a],
        [request(1, "A+", 1, urgency="CRITICAL"), request(2, "O-", 1, dest=4, urgency="ROUTINE")],
        stock={(1, "RBC", "O-"): 1, (3, "RBC", "A+"): 1},
        routes=routes,
        institutions=inst,
    )
    plan = optimize(s, Strategy.MIN_COST_FLOW, CompatMode.COMPATIBLE)["plan"]
    assert _units(plan) == 2
    assert {"batch_id": 2, "request_id": 1, "quantity": 1} in plan
    assert not audit_plan(plan, s, CompatMode.COMPATIBLE)


def test_ortools_matches_networkx_optimal_cost():
    s = state(
        [batch(1, "O-", 3, expires=3), batch(2, "A+", 2, expires=12), batch(3, "A-", 2)],
        [request(1, "A+", 4, urgency="URGENT"), request(2, "A-", 2, urgency="ROUTINE")],
        stock={(1, "RBC", "O-"): 3, (1, "RBC", "A+"): 2, (1, "RBC", "A-"): 2},
    )
    graph, _ = build_flow_network(s, CompatMode.COMPATIBLE)
    ortools_cost = nx.cost_of_flow(graph, _flows_as_dict(graph, _solve_ortools(graph)))
    nx_cost = nx.cost_of_flow(graph, nx.min_cost_flow(graph))
    assert ortools_cost == nx_cost
    plan, solver, diag = min_cost_flow_plan(s, CompatMode.COMPATIBLE)
    assert solver == "ortools_min_cost_flow" and diag["units_routed"] == _units(plan)
    # The O- batch expires inside 72 h with no projected use at the receiver, so the
    # near-expiry consumption rule excludes it; the URGENT A+ request is then served with
    # compatible A- ahead of the ROUTINE A- request.
    assert _units(plan, 1) == 4 and diag["units_short"] == 2


def _flows_as_dict(graph, sparse):
    return {u: {v: sparse.get(u, {}).get(v, 0) for v in graph.successors(u)} for u in graph.nodes}
