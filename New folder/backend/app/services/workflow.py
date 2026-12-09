from collections import Counter

from fastapi import HTTPException

from ..config import CONFIG, iso, now, typ
from ..models.state import batch
from ..optimization.feasibility import limit, prepare
from ..optimization.solver import PRIORITY, pair, route, solve
from ..routing.providers import provider


def require(ok, msg="Invalid or stale state", code=409):
    if not ok:
        raise HTTPException(code, msg)


def get(rows, id):
    obj = next((v for v in rows if v["id"] == id), None)
    require(obj is not None, "Not found", 404)
    return obj


def log(s, user, action, kind, id, **meta):
    s["logs"].append(
        dict(
            id=len(s["logs"]) + 1,
            actor_role=user[0],
            institution_id=user[1],
            action=action,
            entity_type=kind,
            entity_id=id,
            timestamp=iso(now()),
            metadata=meta,
        )
    )


def matrix(s, t):
    try:
        return provider.matrix(s, t)
    except Exception as exc:
        raise HTTPException(502, "Routing provider failed") from exc


def run(s, user, opt, preview=None):
    state = preview or s
    t = now()
    p = prepare(state, t, matrix(state, t), opt.compat_mode)
    if opt.use_forecast:
        from ..forecasting.predict import add_proactive

        add_proactive(p)
    plan, status, ms, alt = solve(p, opt.strategy, opt.time_budget_s)
    rid = len(s["runs"]) + 1
    served = Counter()
    sent = Counter()
    transfers = []
    opened = set()
    for (a, d), n in plan.items():
        served[d] += n
        sent[typ(p["b"][a])] += n
    for e, n in plan.items():
        a, d = e
        b, r = p["b"][a], p["r"][d]
        i, j = pair(p, e)
        km, eta = route(p, e)
        arrival = t + eta / 60
        if i == j:
            continue
        margin = b["expires_at"] - arrival
        slack = r["required_by"] - arrival
        left = p["stock"][typ(b)] - sent[typ(b)]
        sub = b["blood_group"] != r["blood_group"]
        fee = CONFIG[b["component"]]["fee"] * n if i != j else 0
        checks = [
            dict(name=k, passed=True, detail=str(v))
            for k, v in dict(
                screening=b["screening_status"],
                tags=b["phenotype_tags"],
                retained=left,
                deadline_margin_min=round(slack * 60, 2),
                expiry_margin_hours=round(margin, 3),
                route_minutes=eta,
                group_match=f"{b['blood_group']} to {r['blood_group']} ({opt.compat_mode})",
                institutions="licensed and operational",
            ).items()
        ]
        z = dict(
            id=len(s["transfers"]) + 1,
            run_id=rid,
            status="RECOMMENDED",
            source_id=i,
            destination_id=j,
            component=b["component"],
            blood_group=b["blood_group"],
            quantity=n,
            batch_ids=[a],
            request_ids=[d],
            distance_km=km,
            eta_minutes=eta,
            planned_dispatch_at=iso(t),
            expected_arrival_at=iso(arrival),
            expiry_margin_hours=round(margin, 3),
            transport_cost_inr=0
            if (i, j) in opened or i == j
            else 100 + round(10 * km),
            processing_fee_inr=fee,
            settlement=None,
            substitution=sub,
            requires_clinical_approval=sub or opt.compat_mode == "COMPATIBLE",
            explanation=f"{opt.strategy} selected eligible batch {a} for {r['urgency']} demand. {left} retained after plan, {slack * 60:.1f} min deadline slack, {margin:.2f} h to expiry on arrival. "
            + ("Forecast preview. " if d < 0 else "")
            + ("Disruption preview." if preview else ""),
            checks=checks,
            alternatives_rejected=alt.get(d, []),
        )
        opened.add((i, j))
        s["transfers"].append(z)
        transfers.append(z)
        log(s, user, "RECOMMENDED", "transfer", z["id"])
    by = {u: dict(requested=0, fulfilled=0) for u in PRIORITY}
    unmet = []
    for d, r in p["r"].items():
        x = by[r["urgency"]]
        x["requested"] += r["need"]
        x["fulfilled"] += served[d]
        if r["need"] > served[d]:
            unmet.append(
                dict(
                    request_id=d,
                    **{
                        k: r[k]
                        for k in [
                            "institution_id",
                            "component",
                            "blood_group",
                            "urgency",
                        ]
                    },
                    quantity=r["need"] - served[d],
                    reason="Solver budget exhausted"
                    if status == "UNKNOWN"
                    else "Insufficient eligible capacity after reserves, deadlines and competing demand",
                )
            )
    q = sum(x["requested"] for x in by.values())
    f = sum(served.values())
    result = dict(
        id=rid,
        strategy=opt.strategy,
        compat_mode=opt.compat_mode,
        solver_status=status,
        runtime_ms=ms,
        input_snapshot_version=s["version"],
        routing_source=provider.source,
        totals=dict(requested=q, fulfilled=f, unmet=q - f, by_urgency=by),
        transfers=transfers,
        unmet=unmet,
    )
    s["runs"].append(dict(**result, created_at=iso(t), preview=bool(preview)))
    log(s, user, "OPTIMIZE", "run", rid)
    return result


def public_run(r):
    return {k: v for k, v in r.items() if k not in ("created_at", "preview")}


def transition(s, user, z, action, body):
    a = z["batch_ids"][0]
    d = z["request_ids"][0]
    q = z["quantity"]
    b = get(s["b"], a)
    t = now()
    old = z["status"]
    if action == "approve" and old in ("APPROVED", "DISPATCHED", "RECEIVED"):
        require(z["settlement"] == body.settlement)
        return z
    if action == "receive" and old == "RECEIVED":
        return z
    if action in ("cancel", "reject"):
        require(old in ("RECOMMENDED", "APPROVED"))
        if old == "APPROVED":
            b["quantity_reserved"] -= q
            b["quantity_available"] += q
        z["status"] = "CANCELLED" if action == "cancel" else "REJECTED"
    else:
        runrow = get(s["runs"], z["run_id"])
        require(not runrow["preview"] and d > 0, "Preview only")
        r = get(s["r"], d)
        if action in ("dispatch", "receive"):
            require(
                all(body.checklist.model_dump().values()), "Checklist incomplete", 422
            )
        if action in ("approve", "dispatch"):
            require(old == ("RECOMMENDED" if action == "approve" else "APPROVED"))
            if action == "dispatch":
                b["quantity_reserved"] -= q
                b["quantity_available"] += q
                z["status"] = "RECOMMENDED"
            p = prepare(s, t, matrix(s, t), runrow["compat_mode"])
            require(d in p["r"] and limit(p, b, p["r"][d])[0] >= q)
            b["quantity_available"] -= q
            if action == "approve":
                b["quantity_reserved"] += q
                z.update(status="APPROVED", settlement=body.settlement)
            else:
                eta = p["routes"].get((z["source_id"], z["destination_id"]), (0, 0))[1]
                b["quantity_total"] -= q
                z.update(
                    status="DISPATCHED",
                    planned_dispatch_at=iso(t),
                    expected_arrival_at=iso(t + eta / 60),
                    eta_minutes=eta,
                )
        else:
            require(
                old == "DISPATCHED"
                and b["expires_at"] > t
                and b["screening_status"] == "CLEARED"
            )
            new = batch(
                s,
                z["destination_id"],
                b["component"],
                b["blood_group"],
                q,
                b["collected_at"],
                b["expires_at"],
                b["phenotype_tags"],
                b["screening_status"],
            )
            log(s, user, "RECEIVE_STOCK", "batch", new["id"], source_batch=a)
            r["quantity_fulfilled"] += q
            r["quantity_outstanding"] -= q
            r["status"] = "PARTIAL" if r["quantity_outstanding"] else "FULFILLED"
            z["status"] = "RECEIVED"
            log(s, user, r["status"], "request", d)
    log(s, user, z["status"], "transfer", z["id"], **body.model_dump())
    return z


def ledger(s):
    pairs = {}
    for z in s["transfers"]:
        if (
            z["status"] not in ("APPROVED", "DISPATCHED", "RECEIVED")
            or z["source_id"] == z["destination_id"]
        ):
            continue
        k = (z["source_id"], z["destination_id"], z["component"])
        row = pairs.setdefault(
            k,
            dict(
                from_id=k[0],
                to_id=k[1],
                component=k[2],
                units_owed_to_from=0,
                fees_inr=0,
            ),
        )
        if z["settlement"] == "FEE":
            row["fees_inr"] += z["processing_fee_inr"]
        else:
            row["units_owed_to_from"] += z["quantity"]
    return dict(
        pairs=list(pairs.values()),
        total_fees_inr=sum(v["fees_inr"] for v in pairs.values()),
    )


def expire(s, t):
    for z in s["transfers"]:
        if z["status"] not in ("RECOMMENDED", "APPROVED"):
            continue
        b = s["b"][z["batch_ids"][0] - 1]
        d = z["request_ids"][0]
        arrival = t + z["eta_minutes"] / 60
        if arrival + 2 >= b["expires_at"] or (
            d > 0 and arrival >= s["r"][d - 1]["required_by"]
        ):
            if z["status"] == "APPROVED":
                b["quantity_reserved"] -= z["quantity"]
                b["quantity_available"] += z["quantity"]
            z["status"] = "EXPIRED"
            log(s, ("SYSTEM", None), "EXPIRED", "transfer", z["id"])
