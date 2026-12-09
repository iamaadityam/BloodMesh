from collections import Counter, defaultdict

from ..config import CONFIG, active, typ

GROUP_MAP = {"O": {"O"}, "A": {"O", "A"}, "B": {"O", "B"}, "AB": {"O", "A", "B", "AB"}}


def compatible(d, r, c, mode):
    return d == r or (
        mode == "COMPATIBLE"
        and c == "RBC"
        and d[:-1] in GROUP_MAP[r[:-1]]
        and (d[-1] == "-" or r[-1] == "+")
    )


def usable(b, t):
    return (
        b["screening_status"] == "CLEARED"
        and b["expires_at"] > t
        and b["quantity_available"] > 0
    )


def wma(h):
    a = h[-14:]
    return sum(i * v for i, v in enumerate(a, 1)) / max(1, len(a) * (len(a) + 1) / 2)


def prepare(s, t, routes, mode="STRICT"):
    stock = Counter()
    locked = Counter()
    floor = {
        k: v["minimum_reserve"] + v["safety_buffer"] for k, v in s["policy"].items()
    }
    for b in s["b"]:
        if usable(b, t):
            stock[typ(b)] += b["quantity_available"]
    for z in s["transfers"]:
        if z["status"] in ("APPROVED", "DISPATCHED"):
            locked[z["request_ids"][0]] += z["quantity"]
    return dict(
        t=t,
        routes=routes,
        mode=mode,
        stock=stock,
        cap=Counter({k: max(0, q - floor.get(k, 0)) for k, q in stock.items()}),
        b={b["id"]: b for b in s["b"]},
        r={
            r["id"]: dict(r, need=r["quantity_outstanding"] - locked[r["id"]])
            for r in s["r"]
            if r["status"] in ("OPEN", "PARTIAL")
            and r["quantity_outstanding"] > locked[r["id"]]
        },
        i={a["id"]: a for a in s["i"]},
        history=s["history"],
        blocked=s["blocked"],
    )


def limit(p, b, r):
    i, j = b["institution_id"], r["institution_id"]
    c = b["component"]
    t = p["t"]
    if not active(p["i"][i]) or not active(p["i"][j]):
        return 0, "institution unavailable"
    if not usable(b, t):
        return 0, "screening, stock or expiry"
    if (
        c != r["component"]
        or c not in ("RBC", "PLATELETS")
        or not compatible(b["blood_group"], r["blood_group"], c, p["mode"])
    ):
        return 0, "component or group"
    if not set(r["required_phenotype_tags"]) <= set(b["phenotype_tags"]):
        return 0, "missing tags"
    if i != j and ((i, j) not in p["routes"] or [i, j] in p["blocked"]):
        return 0, "route unavailable"
    eta = p["routes"].get((i, j), (0, 0))[1] / 60
    if eta > CONFIG[c]["transit"]:
        return 0, "transit limit"
    if t + eta >= r["required_by"]:
        return 0, "deadline"
    remaining = b["expires_at"] - t - eta
    if remaining <= 2:
        return 0, "expiry buffer"
    n = min(b["quantity_available"], p["cap"][typ(b)], r["need"])
    if r.get("proactive"):
        if remaining + eta > 48 or i == j or b["blood_group"] != r["blood_group"]:
            return 0, "not near expiry or exact group"
        n = min(
            n,
            int(wma(p["history"].get(typ(r), [])) * remaining / 24)
            - p["stock"][typ(r)],
        )
        if n <= 0:
            return 0, "insufficient forecast consumption"
    return n, "reserve floor" if not n else ""


def audit_plan(plan, state):
    p = state
    used = Counter()
    errors = []
    pro = defaultdict(list)
    for (a, d), n in plan.items():
        if a not in p["b"] or d not in p["r"]:
            errors.append("unknown allocation")
            continue
        b, r = p["b"][a], p["r"][d]
        m, why = limit(p, b, r)
        if type(n) is not int or not 0 < n <= m:
            errors.append(why or "quantity")
        for k, v in [
            (("b", a), b["quantity_available"]),
            (("r", d), r["need"]),
            (typ(b), p["cap"][typ(b)]),
        ]:
            used[k] += n
            if used[k] > v:
                errors.append(str(k))
        if r.get("proactive"):
            pro[typ(r)].append(
                (
                    b["expires_at"]
                    - p["t"]
                    - p["routes"].get(
                        (b["institution_id"], r["institution_id"]), (0, 0)
                    )[1]
                    / 60,
                    n,
                )
            )
    for k, rows in pro.items():
        q = p["stock"][k]
        for h, n in sorted(rows):
            q += n
            if q > wma(p["history"][k]) * h / 24:
                errors.append("forecast")
    return errors
