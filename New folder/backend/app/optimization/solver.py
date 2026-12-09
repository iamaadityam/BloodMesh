from collections import Counter, defaultdict
from time import perf_counter

from ortools.sat.python import cp_model as cp

from .feasibility import CONFIG, audit_plan, limit, typ

PRIORITY = ["CRITICAL", "URGENT", "ROUTINE"]
STRATEGIES = ["INDEPENDENT", "NEAREST_FIRST", "FEFO_ONLY", "BLOODMESH"]


def pair(p, e):
    return p["b"][e[0]]["institution_id"], p["r"][e[1]]["institution_id"]


def route(p, e):
    return p["routes"].get(pair(p, e), (0, 0))


def penalty(b, r):
    return (
        0
        if b["blood_group"] == r["blood_group"]
        else {"O-": 100, "O+": 10}.get(b["blood_group"], 1)
    )


def solve(p, strategy="BLOODMESH", budget=3):
    start = perf_counter()
    edges = {}
    rejected = defaultdict(dict)
    possible = defaultdict(set)
    bycomponent = defaultdict(list)
    for a, b in p["b"].items():
        bycomponent[b["component"]].append((a, b))
    for d, r in p["r"].items():
        for a, b in bycomponent[r["component"]]:
            i = b["institution_id"]
            if strategy == "INDEPENDENT" and i != r["institution_id"]:
                continue
            n, why = limit(p, b, r)
            if n:
                edges[a, d] = n
                possible[d].add(i)
            else:
                rejected[d][i] = why
    alternatives = {
        d: [dict(source_id=i, reason=w) for i, w in v.items() if i not in possible[d]]
        for d, v in rejected.items()
    }
    plan, status = (
        optimal(p, edges, start, budget)
        if strategy == "BLOODMESH"
        else greedy(p, edges, strategy)
    )
    errors = audit_plan(plan, p)
    if errors:
        raise RuntimeError(errors)
    return plan, status, round(1000 * (perf_counter() - start), 3), alternatives


def optimal(p, edges, start, budget):
    m = cp.CpModel()
    x = {e: m.new_int_var(0, n, "") for e, n in edges.items()}
    batches = defaultdict(list)
    groups = defaultdict(list)
    requests = defaultdict(list)
    ships = {}
    pro = defaultdict(list)
    risk = []
    cost = []
    sub = []
    for e, v in x.items():
        a, d = e
        b, r = p["b"][a], p["r"][d]
        ij = pair(p, e)
        km, eta = route(p, e)
        batches[a].append(v)
        groups[typ(b)].append(v)
        requests[d].append(v)
        if ij[0] != ij[1]:
            if ij not in ships:
                ships[ij] = m.new_bool_var("")
                cost.append((100 + round(10 * km)) * ships[ij])
            m.add(v <= edges[e] * ships[ij])
            cost.append((eta + CONFIG[b["component"]]["fee"]) * v)
        if b["expires_at"] <= p["t"] + 48:
            risk.append(v)
        sub.append(penalty(b, r) * v)
        if r.get("proactive"):
            from .feasibility import wma

            k = typ(r)
            pro[k].append(
                (
                    int(
                        wma(p["history"][k])
                        * (b["expires_at"] - p["t"] - eta / 60)
                        / 24
                    )
                    - p["stock"][k],
                    e,
                )
            )
    for rows in pro.values():
        prev = []
        for n, e in sorted(rows):
            prev.append(x[e])
            m.add(sum(prev) <= n)
    for a, vs in batches.items():
        m.add(sum(vs) <= p["b"][a]["quantity_available"])
    for k, vs in groups.items():
        m.add(sum(vs) <= p["cap"][k])
    unmet = defaultdict(list)
    for d, r in p["r"].items():
        v = m.new_int_var(0, r["need"], "")
        m.add(sum(requests[d]) + v == r["need"])
        unmet[r["urgency"]].append(v)
    stages = [sum(unmet[u]) for u in PRIORITY] + [
        -sum(risk),
        sum(cost),
        sum(ships.values()),
        sum(sub),
    ]
    solver = cp.CpSolver()
    solver.parameters.num_workers = 1
    solver.parameters.random_seed = 42
    best = {}
    proved = True
    found = False
    for j, obj in enumerate(stages):
        if isinstance(obj, int):
            continue
        left = budget - (perf_counter() - start)
        if left <= 0:
            return best, "FEASIBLE" if found else "UNKNOWN"
        solver.parameters.max_time_in_seconds = left / (7 - j)
        m.minimize(obj)
        code = solver.solve(m)
        if code == cp.INFEASIBLE:
            return {}, "INFEASIBLE"
        if code not in (cp.OPTIMAL, cp.FEASIBLE):
            return best, "FEASIBLE" if found else "UNKNOWN"
        found = True
        proved &= code == cp.OPTIMAL
        best = {e: solver.value(v) for e, v in x.items() if solver.value(v)}
        m.add(obj == solver.value(obj))
    return best, "OPTIMAL" if proved else "FEASIBLE"


def greedy(p, edges, strategy):
    def order(e):
        a, d = e
        b, r = p["b"][a], p["r"][d]
        return (
            PRIORITY.index(r["urgency"]),
            r["required_by"],
            d,
            *(
                (route(p, e)[1], b["institution_id"])
                if strategy == "NEAREST_FIRST"
                else ()
            ),
            b["expires_at"],
            a,
        )

    result = {}
    stock = p["cap"].copy()
    used = Counter()
    served = Counter()
    for e in sorted(edges, key=order):
        a, d = e
        b, r = p["b"][a], p["r"][d]
        k = typ(b)
        n = min(
            edges[e], stock[k], b["quantity_available"] - used[a], r["need"] - served[d]
        )
        if r.get("proactive"):
            while n and audit_plan({**result, e: n}, p):
                n -= 1
        if n:
            result[e] = n
            stock[k] -= n
            used[a] += n
            served[d] += n
    return result, "FEASIBLE"
