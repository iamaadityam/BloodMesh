"""Strategies over immutable dictionaries. No database or HTTP imports."""

from collections import defaultdict
from time import perf_counter

from backend.app.compatibility import substitution_penalty
import networkx as nx
from backend.app.enums import BloodGroup, CompatMode, Component, SolverStatus, Strategy
from backend.app.optimization.feasibility import audit_plan, check_candidate

URGENCY_ORDER = {"CRITICAL": 0, "URGENT": 1, "ROUTINE": 2}


def _greedy(state: dict, mode: CompatMode, strategy: Strategy):
    left_batch = {b["id"]: b["quantity_available"] for b in state["batches"]}
    left_req = {r["id"]: r["quantity_outstanding"] for r in state["requests"]}
    left_source = {k: max(0, v - state["reserves"].get(k, 0)) for k, v in state["stock"].items()}
    reqs = sorted(
        state["requests"], key=lambda r: (URGENCY_ORDER[r["urgency"]], r["required_by"], r["id"])
    )
    plan = []
    if strategy == Strategy.INDEPENDENT:
        # Local stock is fulfilled without shipment recommendations.
        for r in reqs:
            local = [b for b in state["batches"] if b["institution_id"] == r["institution_id"]]
            for b in local:
                result = check_candidate(b, r, state, mode)
                q = (
                    min(left_req[r["id"]], left_batch[b["id"]], result["capacity"])
                    if result["feasible"]
                    else 0
                )
                key = (b["institution_id"], b["component"], b["blood_group"])
                q = min(q, left_source.get(key, 0))
                if q:
                    plan.append(
                        {"batch_id": b["id"], "request_id": r["id"], "quantity": q, "local": True}
                    )
                    left_req[r["id"]] -= q
                    left_batch[b["id"]] -= q
                    left_source[key] -= q
        return plan
    for r in reqs:
        candidates = []
        for b in state["batches"]:
            if b["component"] != r["component"]:
                continue
            if b["institution_id"] == r["institution_id"] or left_batch[b["id"]] <= 0:
                continue
            result = check_candidate(b, r, state, mode)
            if result["feasible"]:
                key = (
                    (b["expires_at"], result["eta_minutes"], b["id"])
                    if strategy == Strategy.FEFO_ONLY
                    else (result["eta_minutes"], b["expires_at"], b["id"])
                )
                candidates.append((key, b, result))
        candidates.sort(key=lambda x: x[0])
        for _, b, result in candidates:
            q = min(left_req[r["id"]], left_batch[b["id"]], result["capacity"])
            source_key = (b["institution_id"], b["component"], b["blood_group"])
            q = min(q, left_source.get(source_key, 0))
            if not q:
                continue
            plan.append({"batch_id": b["id"], "request_id": r["id"], "quantity": q})
            left_req[r["id"]] -= q
            left_batch[b["id"]] -= q
            left_source[source_key] -= q
            if not left_req[r["id"]]:
                break
    return plan


def _flow(state, mode):
    """Source -> reserve pool -> batch -> request -> sink, all integral capacities."""
    graph = nx.DiGraph()
    graph.add_nodes_from(("source", "sink"))
    requests = sorted(state["requests"], key=lambda r: (r["required_by"], r["id"]))
    demand = sum(r["quantity_outstanding"] for r in requests)
    if not demand:
        return [], "OPTIMAL", "NetworkX"
    candidates = []
    for b in sorted(state["batches"], key=lambda b: (b["expires_at"], b["id"])):
        pool = (b["institution_id"], b["component"], b["blood_group"])
        free = state["stock"].get(pool, 0) - state["reserves"].get(pool, 0)
        if free <= 0 or b["quantity_available"] <= 0:
            continue
        batch = ("batch", b["id"])
        for r in requests:
            if b["institution_id"] == r["institution_id"] or b["component"] != r["component"]:
                continue
            check = check_candidate(b, r, state, mode)
            if not check["feasible"]:
                continue
            graph.add_edge("source", pool, capacity=free, weight=0)
            graph.add_edge(pool, batch, capacity=b["quantity_available"], weight=0)
            life = (b["expires_at"] - state["now"]).total_seconds() / 3600
            # A day less remaining life offsets 24 minutes of travel. Prefer exact groups.
            cost = (round(min(life, 24 * 42)) + check["eta_minutes"]
                    + round(check["distance_km"] * 2)
                    + substitution_penalty(BloodGroup(b["blood_group"]), BloodGroup(r["blood_group"]))
                    + check.get("corridor_cost", 0))
            node = ("request", r["id"])
            graph.add_edge(batch, node, capacity=check["capacity"], weight=cost)
            candidates.append((batch, node))
    # Fixed demand with bypass arcs. Each unfilled unit costs more than the entire
    # possible routing cost. Among maximum flows prioritize critical, then urgent.
    bound = 1 + demand * max((d["weight"] for _, _, d in graph.edges(data=True)), default=0)
    for r in requests:
        node = ("request", r["id"])
        n = r["quantity_outstanding"]
        penalty = {"ROUTINE": 0, "URGENT": 1, "CRITICAL": demand + 1}[r["urgency"]]
        graph.add_edge("source", node, capacity=n, weight=bound * ((demand+1)**2 + penalty))
        graph.add_edge(node, "sink", capacity=n, weight=0)
    graph.nodes["source"]["demand"] = -demand
    graph.nodes["sink"]["demand"] = demand
    flows, engine = solve_graph(graph, demand)
    plan = [{"batch_id": b[1], "request_id": r[1], "quantity": flows[b][r]}
            for b, r in candidates if flows[b][r]]
    return plan, "OPTIMAL", engine


def solve_graph(graph, demand):
    """Use the native solver when installed. Network simplex solves the same model."""
    try:
        from ortools.graph.python import min_cost_flow
    except ImportError:
        return nx.min_cost_flow(graph), "NetworkX"
    ids = {n: i for i, n in enumerate(graph)}
    solver = min_cost_flow.SimpleMinCostFlow()
    arcs = {}
    if max(d["weight"] for _, _, d in graph.edges(data=True)) * (demand+len(ids)) < 2**60:
        for a, b, d in graph.edges(data=True):
            arcs[a, b] = solver.add_arc_with_capacity_and_unit_cost(
                ids[a], ids[b], d["capacity"], d["weight"])
        solver.set_node_supply(ids["source"], demand)
        solver.set_node_supply(ids["sink"], -demand)
        if solver.solve() == solver.OPTIMAL:
            flows = defaultdict(dict)
            for (a, b), i in arcs.items():
                flows[a][b] = solver.flow(i)
            return flows, "OR-Tools"
    return nx.min_cost_flow(graph), "NetworkX"


def optimize(state: dict, strategy: Strategy, compat_mode: CompatMode, time_budget_s: float = 2.0):
    started = perf_counter()
    if strategy == Strategy.BLOODMESH:
        plan, status, engine = _flow(state, compat_mode)
    else:
        engine = "Greedy"
        plan, status = _greedy(state, compat_mode, strategy), SolverStatus.FEASIBLE.value
    violations = audit_plan(plan, state, compat_mode)
    if violations:
        raise RuntimeError(f"strategy produced invalid plan: {violations}")
    unmet = []
    used = defaultdict(int)
    for item in plan:
        used[item["request_id"]] += item["quantity"]
    for r in state["requests"]:
        amount = r["quantity_outstanding"] - used[r["id"]]
        if amount:
            unmet.append(
                {
                    "request_id": r["id"],
                    "institution_id": r["institution_id"],
                    "component": r["component"],
                    "blood_group": r["blood_group"],
                    "quantity": amount,
                    "urgency": r["urgency"],
                    "reason": "No eligible feasible supply for remaining demand",
                }
            )
    return {
        "plan": plan,
        "unmet": unmet,
        "solver_status": status,
        "engine": engine,
        "runtime_ms": round((perf_counter() - started) * 1000, 3),
    }
