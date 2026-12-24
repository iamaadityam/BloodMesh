"""Min-cost max-flow redistribution (pitch deck: "Min-Cost Max-Flow Optimization Engine").

Flow network (built with NetworkX, solved with OR-Tools ``SimpleMinCostFlow``):

    SOURCE --(stock - reserve floor)--> stock pool (institution, component, group)
    stock pool --(units available)--> batch
    batch --(feasible units, cost = ETA + fee + FEFO + substitution)--> request
    request --(outstanding units)--> SINK
    SOURCE --(outstanding units, cost = urgency shortfall penalty)--> request

SOURCE supplies, and SINK absorbs, the total outstanding demand, so every unit of demand is
routed either through real stock or through its shortfall arc. Shortfall penalties are orders
of magnitude above any transport cost, so the optimum first maximises CRITICAL, then URGENT,
then ROUTINE units served, and only then minimises cost: a min-cost maximum flow with urgency
priority. Hard rules (ABO/Rh, screening, expiry through transit, deadlines, reserve floors,
route availability) decide which arcs exist at all; they are never traded off against cost.
"""

from __future__ import annotations

import networkx as nx

from backend.app.compatibility import substitution_penalty
from backend.app.config import COMPONENT_CONFIG
from backend.app.enums import BloodGroup, Component
from backend.app.optimization.feasibility import check_candidate

SHORTFALL_PENALTY = {"CRITICAL": 10_000_000, "URGENT": 100_000, "ROUTINE": 1_000}
# FEFO: up to 100 cost points; a unit expiring within 72 h is cheapest to move.
FEFO_WEIGHT = 100
FEFO_HORIZON_H = 30 * 24
SOURCE, SINK = "SOURCE", "SINK"


def arc_cost(batch: dict, request: dict, check: dict) -> int:
    fee = COMPONENT_CONFIG[Component(batch["component"])].fee_inr_per_unit
    margin = max(0.0, min(check["expiry_margin_hours"], FEFO_HORIZON_H))
    fefo = round(FEFO_WEIGHT * margin / FEFO_HORIZON_H)
    sub = substitution_penalty(BloodGroup(batch["blood_group"]), BloodGroup(request["blood_group"]))
    return int(check["eta_minutes"]) + fee // 10 + fefo + sub


def build_flow_network(state: dict, mode) -> tuple[nx.DiGraph, dict]:
    graph = nx.DiGraph()
    batches = {b["id"]: b for b in state["batches"]}
    total_demand = sum(r["quantity_outstanding"] for r in state["requests"])
    graph.add_node(SOURCE, demand=-total_demand)
    graph.add_node(SINK, demand=total_demand)
    checks = {}
    for r in state["requests"]:
        rnode = ("request", r["id"])
        graph.add_edge(rnode, SINK, capacity=r["quantity_outstanding"], weight=0)
        graph.add_edge(
            ("shortfall", r["id"]),
            rnode,
            capacity=r["quantity_outstanding"],
            weight=SHORTFALL_PENALTY.get(r["urgency"], 1_000),
        )
        graph.add_edge(SOURCE, ("shortfall", r["id"]), capacity=r["quantity_outstanding"], weight=0)
        for b in state["batches"]:
            # Most pairs differ in component, so this test comes before the full check.
            if b["institution_id"] == r["institution_id"] or b["component"] != r["component"]:
                continue
            check = check_candidate(b, r, state, mode)
            if not check["feasible"]:
                continue
            cap = min(check["capacity"], r["quantity_outstanding"])
            if cap <= 0:
                continue
            checks[(b["id"], r["id"])] = check
            graph.add_edge(("batch", b["id"]), rnode, capacity=cap, weight=arc_cost(b, r, check))
    for bid in {bid for bid, _ in checks}:
        b = batches[bid]
        pool = ("pool", b["institution_id"], b["component"], b["blood_group"])
        if not graph.has_edge(SOURCE, pool):
            key = pool[1:]
            floor_cap = max(0, state["stock"].get(key, 0) - state["reserves"].get(key, 0))
            graph.add_edge(SOURCE, pool, capacity=floor_cap, weight=0)
        graph.add_edge(pool, ("batch", bid), capacity=b["quantity_available"], weight=0)
    return graph, checks


def _solve_ortools(graph: nx.DiGraph) -> dict:
    from ortools.graph.python import min_cost_flow

    index = {node: i for i, node in enumerate(graph.nodes)}
    smcf = min_cost_flow.SimpleMinCostFlow()
    edges = list(graph.edges(data=True))
    for u, v, data in edges:
        smcf.add_arc_with_capacity_and_unit_cost(
            index[u], index[v], int(data["capacity"]), int(data["weight"])
        )
    for node, i in index.items():
        smcf.set_node_supply(i, -int(graph.nodes[node].get("demand", 0)))
    status = smcf.solve()
    if status != smcf.OPTIMAL:
        raise RuntimeError(f"min-cost flow status {status}")
    flows = {}
    for arc, (u, v, _) in enumerate(edges):
        f = smcf.flow(arc)
        if f:
            flows.setdefault(u, {})[v] = f
    return flows


def min_cost_flow_plan(state: dict, mode) -> tuple[list[dict], str, dict]:
    """Return (plan, solver_label, diagnostics)."""
    graph, _checks = build_flow_network(state, mode)
    return solve_network(graph)


def solve_network(graph: nx.DiGraph) -> tuple[list[dict], str, dict]:
    try:
        flows = _solve_ortools(graph)
        solver = "ortools_min_cost_flow"
    except ImportError:
        flows = nx.min_cost_flow(graph)
        solver = "networkx_network_simplex"
    plan = []
    for u, targets in flows.items():
        if not (isinstance(u, tuple) and u[0] == "batch"):
            continue
        for v, qty in targets.items():
            if qty and isinstance(v, tuple) and v[0] == "request":
                plan.append({"batch_id": u[1], "request_id": v[1], "quantity": int(qty)})
    plan.sort(key=lambda x: (x["request_id"], x["batch_id"]))
    shortfall = sum(
        qty
        for u, targets in flows.items()
        if isinstance(u, tuple) and u[0] == "shortfall"
        for qty in targets.values()
    )
    diagnostics = {
        "solver": solver,
        "nodes": graph.number_of_nodes(),
        "arcs": graph.number_of_edges(),
        "units_routed": sum(x["quantity"] for x in plan),
        "units_short": int(shortfall),
    }
    return plan, solver, diagnostics
