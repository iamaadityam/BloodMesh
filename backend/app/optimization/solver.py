"""Strategies over immutable dictionaries. No database or HTTP imports."""

from collections import defaultdict
from time import perf_counter

from backend.app.compatibility import substitution_penalty
from backend.app.config import COMPONENT_CONFIG, FIXED_SHIPMENT_COST_INR
from backend.app.enums import BloodGroup, CompatMode, Component, SolverStatus, Strategy
from backend.app.optimization.feasibility import audit_plan, check_candidate
from backend.app.optimization.flow import build_flow_network, min_cost_flow_plan, solve_network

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
            if b["institution_id"] == r["institution_id"] or left_batch[b["id"]] <= 0:
                continue
            if b["component"] != r["component"]:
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


def _cpsat(state: dict, mode: CompatMode, budget: float):
    try:
        from ortools.sat.python import cp_model
    except ImportError:
        return _greedy(state, mode, Strategy.NEAREST_FIRST), SolverStatus.UNKNOWN.value
    batches = {b["id"]: b for b in state["batches"]}
    requests = {r["id"]: r for r in state["requests"]}
    graph, checks = build_flow_network(state, mode)
    model = cp_model.CpModel()
    # Every variable by key: units ("x", batch, request), shipments ("y", source, destination) and
    # ("unmet", request).
    v = {}
    by_req = defaultdict(list)
    by_batch = defaultdict(list)
    by_source = defaultdict(list)
    ship = {}
    for (bid, rid), check in checks.items():
        b, r = batches[bid], requests[rid]
        cap = min(check["capacity"], r["quantity_outstanding"])
        pair = ("y", b["institution_id"], r["institution_id"])
        if pair not in v:
            v[pair] = model.NewBoolVar(f"ship_{pair[1]}_{pair[2]}")
        x = v[("x", bid, rid)] = model.NewIntVar(0, cap, f"x_{bid}_{rid}")
        ship[("x", bid, rid)] = pair
        by_req[rid].append(x)
        by_batch[bid].append(x)
        by_source[(b["institution_id"], b["component"], b["blood_group"])].append(x)
        model.Add(x <= cap * v[pair])
    for rid, r in requests.items():
        unmet = v[("unmet", rid)] = model.NewIntVar(0, r["quantity_outstanding"], f"unmet_{rid}")
        model.Add(sum(by_req[rid]) + unmet == r["quantity_outstanding"])
    for bid, units in by_batch.items():
        model.Add(sum(units) <= batches[bid]["quantity_available"])
    for key, units in by_source.items():
        model.Add(sum(units) <= max(0, state["stock"].get(key, 0) - state["reserves"].get(key, 0)))

    # Lexicographic objective stages, each as {variable: weight}.
    short = {u: {} for u in URGENCY_ORDER}
    for rid, r in requests.items():
        short[r["urgency"]][("unmet", rid)] = 1
    expiring, cost, substituted = {}, {}, {}
    for (bid, rid), check in checks.items():
        b, x = batches[bid], ("x", bid, rid)
        if check["expiry_margin_hours"] <= 72:
            expiring[x] = -1
        cost[x] = (
            check["eta_minutes"] + COMPONENT_CONFIG[Component(b["component"])].fee_inr_per_unit
        )
        penalty = substitution_penalty(
            BloodGroup(b["blood_group"]), BloodGroup(requests[rid]["blood_group"])
        )
        if penalty:
            substituted[x] = penalty
    pairs = dict.fromkeys(ship.values(), 1)
    cost |= dict.fromkeys(pairs, FIXED_SHIPMENT_COST_INR)
    stages = [*short.values(), expiring, cost, pairs, substituted]
    stages = [weights for weights in stages if weights]

    # Start from the min-cost flow plan, which covers as much demand as there is stock for. Only a
    # better plan replaces it, so running out of time costs finer goals and never the units.
    best = dict.fromkeys(v, 0) | {
        ("unmet", rid): r["quantity_outstanding"] for rid, r in requests.items()
    }
    for item in solve_network(graph)[0]:
        x = ("x", item["batch_id"], item["request_id"])
        best[x] = item["quantity"]
        best[ship[x]] = 1
        best[("unmet", item["request_id"])] -= item["quantity"]

    def score(values):
        return [sum(w * values[k] for k, w in weights.items()) for weights in stages]

    all_optimal = True
    deadline = perf_counter() + budget
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 42
    solver.parameters.linearization_level = 2
    for i, weights in enumerate(stages):
        objective = cp_model.LinearExpr.WeightedSum([v[k] for k in weights], list(weights.values()))
        model.Minimize(objective)
        model.ClearHints()
        for key, value in best.items():
            model.AddHint(v[key], value)
        # Half of what is left, so that the hard cost goal can use what the quick ones do not need.
        solver.parameters.max_time_in_seconds = max(0.02, (deadline - perf_counter()) / 2)
        status = solver.Solve(model)
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            # A stage does not look at the later goals, so its solution can be worse on those.
            best = min(best, {key: solver.Value(var) for key, var in v.items()}, key=score)
        model.Add(objective <= score(best)[i])
        all_optimal &= status == cp_model.OPTIMAL
    plan = [
        {"batch_id": bid, "request_id": rid, "quantity": best[("x", bid, rid)]}
        for bid, rid in checks
        if best[("x", bid, rid)]
    ]
    return plan, (SolverStatus.OPTIMAL if all_optimal else SolverStatus.FEASIBLE).value


def optimize(state: dict, strategy: Strategy, compat_mode: CompatMode, time_budget_s: float = 2.0):
    started = perf_counter()
    diagnostics = {}
    if strategy == Strategy.BLOODMESH:
        plan, status = _cpsat(state, compat_mode, max(0.15, time_budget_s))
    elif strategy == Strategy.MIN_COST_FLOW:
        plan, _solver, diagnostics = min_cost_flow_plan(state, compat_mode)
        status = SolverStatus.OPTIMAL.value
    else:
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
        "runtime_ms": round((perf_counter() - started) * 1000, 3),
        "diagnostics": diagnostics,
    }
