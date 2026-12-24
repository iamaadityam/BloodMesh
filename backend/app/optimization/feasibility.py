"""Pure-Python hard constraints shared by every strategy and the independent plan audit."""

from datetime import timedelta

from backend.app.compatibility import group_compatible
from backend.app.config import COMPONENT_CONFIG
from backend.app.enums import BloodGroup, CompatMode, Component


def check_candidate(batch: dict, request: dict, state: dict, mode: CompatMode) -> dict:
    now = state["now"]
    source = state["institutions"].get(batch["institution_id"], {})
    destination = state["institutions"].get(request["institution_id"], {})
    component = Component(batch["component"])
    route = state["routes"].get((batch["institution_id"], request["institution_id"]), {})
    # No timestamp() here: it fails on dates that are far away, and one such date stops every plan.
    arrival = now + timedelta(minutes=route.get("eta_minutes", 0))
    expiry = batch["expires_at"]
    cfg = COMPONENT_CONFIG[component]
    tags_ok = set(request.get("required_phenotype_tags", [])) <= set(
        batch.get("phenotype_tags", [])
    )
    checks = [
        ("screening_cleared", batch["screening_status"] == "CLEARED", batch["screening_status"]),
        ("batch_unexpired", expiry > now, expiry.isoformat()),
        (
            "source_operational_licensed",
            source.get("operating_status") == "OPERATIONAL"
            and source.get("licence_valid")
            and source.get("transport_available"),
            str(source),
        ),
        (
            "destination_operational_licensed_transport",
            destination.get("operating_status") == "OPERATIONAL"
            and destination.get("licence_valid")
            and destination.get("transport_available"),
            str(destination),
        ),
        ("component_match", batch["component"] == request["component"], batch["component"]),
        (
            "group_compatible",
            group_compatible(
                component,
                BloodGroup(batch["blood_group"]),
                BloodGroup(request["blood_group"]),
                mode,
            ),
            f"{batch['blood_group']}->{request['blood_group']}",
        ),
        ("phenotype_tags", tags_ok, ",".join(request.get("required_phenotype_tags", []))),
        (
            "route_allowed",
            route.get("allowed", False),
            route.get("reason") or route.get("routing_source", "no route"),
        ),
        (
            "transit_limit",
            0 <= route.get("eta_minutes", 10**9) <= cfg.max_transit_hours * 60,
            str(route.get("eta_minutes")),
        ),
        (
            "deadline",
            arrival <= request["required_by"],
            request["required_by"].isoformat(),
        ),
        (
            "expiry_through_transit_buffer",
            expiry >= arrival + timedelta(hours=cfg.receiving_buffer_hours),
            expiry.isoformat(),
        ),
        (
            "positive_available_stock",
            batch["quantity_available"] > 0,
            str(batch["quantity_available"]),
        ),
    ]
    stock_key = (batch["institution_id"], batch["component"], batch["blood_group"])
    stock = state["stock"].get(stock_key, 0)
    reserve = state["reserves"].get(stock_key, 0)
    checks.append(("source_reserve", stock - reserve > 0, f"stock={stock}, reserve={reserve}"))
    margin = (expiry - arrival).total_seconds() / 3600
    if margin <= 72:
        demand = state.get("daily_demand", {}).get(
            (request["institution_id"], request["component"], request["blood_group"]), 0
        )
        projected = demand * max(margin / 24, 0)
        existing = state.get("stock", {}).get(
            (request["institution_id"], request["component"], request["blood_group"]), 0
        )
        plausible = projected >= existing + 1
        checks.append(
            (
                "near_expiry_consumption",
                plausible,
                f"projected={projected:.2f}, receiver_stock={existing}",
            )
        )
    else:
        checks.append(("near_expiry_consumption", True, "not near expiry"))
    failures = [x for x in checks if not x[1]]
    cap = min(batch["quantity_available"], max(0, stock - reserve))
    if margin <= 72:
        demand = state.get("daily_demand", {}).get(
            (request["institution_id"], request["component"], request["blood_group"]), 0
        )
        projected = demand * max(margin / 24, 0)
        existing = state.get("stock", {}).get(
            (request["institution_id"], request["component"], request["blood_group"]), 0
        )
        cap = min(cap, max(0, int(projected - existing)))
    return {
        "feasible": not failures and cap > 0,
        "checks": [{"name": n, "passed": ok, "detail": d} for n, ok, d in checks],
        "reason": failures[0][0] if failures else ("no allocatable stock" if cap <= 0 else None),
        "capacity": cap,
        "eta_minutes": route.get("eta_minutes", 0),
        "distance_km": route.get("distance_km", 0),
        "expiry_margin_hours": margin,
    }


def audit_plan(plan: list[dict], state: dict, mode: CompatMode) -> list[dict]:
    violations = []
    batch_used, request_used = {}, {}
    source_used = {}
    batch_map = {b["id"]: b for b in state["batches"]}
    request_map = {r["id"]: r for r in state["requests"]}
    for item in plan:
        batch, request = batch_map.get(item["batch_id"]), request_map.get(item["request_id"])
        if not batch or not request:
            violations.append({"item": item, "reason": "unknown batch or request"})
            continue
        result = check_candidate(batch, request, state, mode)
        qty = item["quantity"]
        if qty <= 0 or not result["feasible"] or qty > result["capacity"]:
            violations.append(
                {"item": item, "reason": result["reason"] or "candidate capacity exceeded"}
            )
        batch_used[batch["id"]] = batch_used.get(batch["id"], 0) + qty
        request_used[request["id"]] = request_used.get(request["id"], 0) + qty
        key = (batch["institution_id"], batch["component"], batch["blood_group"])
        source_used[key] = source_used.get(key, 0) + qty
    for bid, qty in batch_used.items():
        if qty > batch_map[bid]["quantity_available"]:
            violations.append({"batch_id": bid, "reason": "batch over-allocation"})
    for rid, qty in request_used.items():
        if qty > request_map[rid]["quantity_outstanding"]:
            violations.append({"request_id": rid, "reason": "request over-allocation"})
    for key, qty in source_used.items():
        if qty > max(0, state["stock"].get(key, 0) - state["reserves"].get(key, 0)):
            violations.append({"source": key, "reason": "reserve protection violated"})
    return violations
