"""Strategies over immutable dictionaries. No database or HTTP imports."""

from collections import defaultdict
from time import perf_counter

from backend.app.compatibility import substitution_penalty
from backend.app.config import COMPONENT_CONFIG, FIXED_SHIPMENT_COST_INR
from backend.app.enums import BloodGroup, CompatMode, Component, SolverStatus, Strategy
from backend.app.optimization.feasibility import audit_plan, check_candidate
from backend.app.optimization.flow import min_cost_flow_plan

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
    arcs = []
    for b in state["batches"]:
        for r in state["requests"]:
            if b["institution_id"] == r["institution_id"]:
                continue
            check = check_candidate(b, r, state, mode)
            if check["feasible"]:
                cap = min(check["capacity"], r["quantity_outstanding"])
                if cap:
                    arcs.append((b["id"], r["id"], cap, check))
    model = cp_model.CpModel()
    x = {}
    pairs = set()
    for bid, rid, cap, _ in arcs:
        x[(bid, rid)] = model.NewIntVar(0, cap, f"x_{bid}_{rid}")
        pairs.add((batches[bid]["institution_id"], requests[rid]["institution_id"]))
    y = {pair: model.NewBoolVar(f"ship_{pair[0]}_{pair[1]}") for pair in pairs}
    by_req = defaultdict(list)
    by_batch = defaultdict(list)
    by_source = defaultdict(list)
    by_pair = defaultdict(list)
    for bid, rid, cap, check in arcs:
        var = x[(bid, rid)]
        b = batches[bid]
        r = requests[rid]
        by_req[rid].append(var)
        by_batch[bid].append(var)
        key = (b["institution_id"], b["component"], b["blood_group"])
        by_source[key].append(var)
        by_pair[(b["institution_id"], r["institution_id"])].append(var)
        model.Add(var <= cap * y[(b["institution_id"], r["institution_id"])])
    unmet = {}
    for rid, r in requests.items():
        unmet[rid] = model.NewIntVar(0, r["quantity_outstanding"], f"unmet_{rid}")
        model.Add(sum(by_req[rid]) + unmet[rid] == r["quantity_outstanding"])
    for bid, vs in by_batch.items():
        model.Add(sum(vs) <= batches[bid]["quantity_available"])
    for key, vs in by_source.items():
        model.Add(sum(vs) <= max(0, state["stock"].get(key, 0) - state["reserves"].get(key, 0)))
    # Lexicographic objective stages. Stop as soon as a stage is not proved optimal.
    expiring = []
    arc_lookup = {(bid, rid): check for bid, rid, _, check in arcs}
    for bid, rid, _, _ in arcs:
        if arc_lookup[(bid, rid)]["expiry_margin_hours"] <= 72:
            expiring.append(x[(bid, rid)])
    cost_terms = []
    sub_terms = []
    for bid, rid, _, check in arcs:
        var = x[(bid, rid)]
        fee = COMPONENT_CONFIG[Component(batches[bid]["component"])].fee_inr_per_unit
        cost_terms.append(var * (check["eta_minutes"] + fee))
        sub_terms.append(
            var
            * substitution_penalty(
                BloodGroup(batches[bid]["blood_group"]), BloodGroup(requests[rid]["blood_group"])
            )
        )
    cost_terms += [v * FIXED_SHIPMENT_COST_INR for v in y.values()]
    objectives = [
        sum(unmet[r["id"]] for r in requests.values() if r["urgency"] == "CRITICAL"),
        sum(unmet[r["id"]] for r in requests.values() if r["urgency"] == "URGENT"),
        sum(unmet[r["id"]] for r in requests.values() if r["urgency"] == "ROUTINE"),
        -sum(expiring),
        sum(cost_terms),
        sum(y.values()),
        sum(sub_terms),
    ]
    stage_seconds = max(0.02, budget / len(objectives))
    status_names = {
        cp_model.OPTIMAL: "OPTIMAL",
        cp_model.FEASIBLE: "FEASIBLE",
        cp_model.INFEASIBLE: "INFEASIBLE",
        cp_model.UNKNOWN: "UNKNOWN",
    }
    all_optimal = True
    last_status = "OPTIMAL"
    solved = False
    best_values = {}
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 42
    for objective in objectives:
        model.Minimize(objective)
        solver.parameters.max_time_in_seconds = stage_seconds
        status = solver.Solve(model)
        last_status = status_names.get(status, "UNKNOWN")
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            if not solved:
                return [], last_status
            all_optimal = False
            break
        solved = True
        # Keep this stage's solution: a later stage that times out leaves the solver without
        # a valid assignment, and reading values from it returns garbage.
        best_values = {key: solver.Value(var) for key, var in x.items()}
        best = int(round(solver.ObjectiveValue()))
        if status != cp_model.OPTIMAL:
            all_optimal = False
            break
        model.Add(objective == best)
    plan = []
    if solved:
        for bid, rid, _, _ in arcs:
            qty = best_values[(bid, rid)]
            if qty:
                plan.append({"batch_id": bid, "request_id": rid, "quantity": qty})
    return plan, (
        SolverStatus.OPTIMAL.value
        if all_optimal
        else SolverStatus.FEASIBLE.value
        if solved
        else last_status
    )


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
