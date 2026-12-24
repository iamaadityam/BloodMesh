"""Explainable allocation breakdowns and targeted donor alerts for an optimisation run."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime

from backend.app.compatibility import RBC_DONORS
from backend.app.enums import BloodGroup, CompatMode, Component
from backend.app.models.entities import BloodRequest, DonorAlert, Transfer

GLOBAL_STRATEGIES = {"BLOODMESH", "MIN_COST_FLOW"}


def _reason(line: dict, earliest_expiry, fastest_eta: int, request_group: str) -> str:
    if line["blood_group"] != request_group:
        return f"Compatible fallback ({line['blood_group']} for {request_group})"
    if line["expires_at"] == earliest_expiry:
        return "Soonest expiry (FEFO)"
    if line["eta_minutes"] == fastest_eta:
        return "Fastest route, reserve safe"
    return "Reserve-safe split to complete the order"


def allocation_breakdown(plan: list[dict], state: dict) -> list[dict]:
    """Per-request table: which source supplies how many units, ETA, expiry and why."""
    batches = {b["id"]: b for b in state["batches"]}
    institutions = state["institutions"]
    by_request: dict[int, dict] = {}
    for item in plan:
        b = batches[item["batch_id"]]
        r = next(x for x in state["requests"] if x["id"] == item["request_id"])
        if b["institution_id"] == r["institution_id"]:
            continue
        route = state["routes"].get((b["institution_id"], r["institution_id"]), {})
        key = (b["institution_id"], b["blood_group"], b["expires_at"])
        entry = by_request.setdefault(r["id"], {"request": r, "lines": {}})
        line = entry["lines"].setdefault(
            key,
            {
                "source_id": b["institution_id"],
                "source_name": institutions.get(b["institution_id"], {}).get("name", "?"),
                "blood_group": b["blood_group"],
                "units": 0,
                "eta_minutes": int(route.get("eta_minutes", 0)),
                "distance_km": route.get("distance_km", 0),
                "expires_at": b["expires_at"],
                "batch_ids": [],
            },
        )
        line["units"] += item["quantity"]
        line["batch_ids"].append(b["id"])
    out = []
    for rid, entry in sorted(by_request.items()):
        r = entry["request"]
        lines = sorted(entry["lines"].values(), key=lambda x: (x["expires_at"], x["eta_minutes"]))
        earliest = min(x["expires_at"] for x in lines)
        fastest = min(x["eta_minutes"] for x in lines)
        units = sum(x["units"] for x in lines)
        for line in lines:
            line["reason"] = _reason(line, earliest, fastest, r["blood_group"])
            line["expires_at"] = line["expires_at"].isoformat()
        out.append(
            {
                "request_id": rid,
                "institution_id": r["institution_id"],
                "institution_name": institutions.get(r["institution_id"], {}).get("name", "?"),
                "component": r["component"],
                "blood_group": r["blood_group"],
                "urgency": r["urgency"],
                "units_requested": r["quantity_outstanding"],
                "units_allocated": units,
                "exact_match": units == r["quantity_outstanding"],
                "avg_eta_minutes": round(
                    sum(x["eta_minutes"] * x["units"] for x in lines) / units, 1
                ),
                "compatible_pct": 100.0,  # every arc passed the hard ABO/Rh check
                "lines": lines,
            }
        )
    return out


def eligible_donor_groups(component: str, recipient: str, mode: CompatMode) -> list[str]:
    if Component(component) == Component.RBC and mode == CompatMode.COMPATIBLE:
        return sorted(str(g) for g in RBC_DONORS[BloodGroup(recipient)])
    return [recipient]


def collection_sites(state: dict, institution_id: int, limit: int = 2) -> list[dict]:
    """Nearest operational blood banks where donors can be called in."""
    sites = []
    for inst in state["institutions"].values():
        if inst["type"] != "BLOOD_BANK" or inst["operating_status"] != "OPERATIONAL":
            continue
        route = state["routes"].get((inst["id"], institution_id), {})
        if not route.get("allowed", False):
            continue
        sites.append(
            {
                "institution_id": inst["id"],
                "name": inst["name"],
                "eta_minutes": route.get("eta_minutes"),
            }
        )
    return sorted(sites, key=lambda x: (x["eta_minutes"] or 10**9, x["institution_id"]))[:limit]


def raise_donor_alerts(db, run_id: str, unmet: list[dict], state: dict, mode: CompatMode) -> list:
    """Open (or refresh) one donor alert per request the network could not cover.

    A plan never closes an alert, because its transfers may still be rejected. An alert counts as
    covered once approved transfers meet the request: see current_donor_alerts().
    """
    open_alerts = {a.request_id: a for a in db.all(DonorAlert, fresh=True) if a.status == "OPEN"}
    requests = {r["id"]: r for r in state["requests"]}
    touched = []
    for u in unmet:
        request = requests[u["request_id"]]
        if request["required_by"] <= state["now"]:
            continue  # stock is not what is missing, and donors would come too late
        sites = collection_sites(state, u["institution_id"])
        groups = eligible_donor_groups(u["component"], u["blood_group"], mode)
        alert = open_alerts.get(u["request_id"])
        if alert is None:
            alert = DonorAlert(request_id=u["request_id"])
            db.add(alert)
        alert.institution_id = u["institution_id"]
        alert.component = u["component"]
        alert.blood_group = u["blood_group"]
        alert.eligible_donor_groups = groups
        alert.required_phenotype_tags = request["required_phenotype_tags"] or []
        alert.units_needed = u["quantity"]
        alert.urgency = u["urgency"]
        alert.reason = _shortage(alert, u["quantity"])
        alert.run_id = run_id
        alert.details = {"collection_sites": sites}
        touched.append(alert)
    return touched


def _shortage(alert: DonorAlert, units: int) -> str:
    donors = ", ".join(alert.eligible_donor_groups)
    if alert.required_phenotype_tags:
        donors += f"; must also be {', '.join(alert.required_phenotype_tags)}"
    return (
        f"Network stock cannot cover {units} {alert.blood_group} {alert.component} "
        f"unit(s) after reserve floors and compatibility rules; call eligible donors "
        f"({donors}) at the nearest collection site."
    )


def current_donor_alerts(db) -> list[dict]:
    """Every donor alert, with the units its request still misses now."""
    approved: dict[int, int] = defaultdict(int)
    proposed: dict[int, int] = defaultdict(int)
    for t in db.all(Transfer):
        units = (
            approved
            if t.status in ("APPROVED", "DISPATCHED")
            else proposed
            if t.status == "RECOMMENDED"
            else None
        )
        if units is not None:
            for a in t.allocation or []:
                units[a["request_id"]] += a["quantity"]
    requests = {r.id: r for r in db.all(BloodRequest)}
    now = datetime.utcnow()
    out = []
    for alert in db.all(DonorAlert):
        row = donor_alert_json(alert)
        r = requests.get(alert.request_id)
        if alert.status == "OPEN" and r:
            missing = max(0, r.quantity_requested - r.quantity_fulfilled - approved[r.id])
            planned = min(missing, proposed[r.id])
            row["units_needed"] = missing - planned
            row["units_awaiting_approval"] = planned
            if not missing:
                row["status"] = "COVERED"
            elif r.required_by <= now:
                row["status"] = "EXPIRED"
            elif planned == missing:
                row["reason"] = (
                    f"Proposed transfers cover the {missing} unit(s) this request still needs, "
                    f"but nobody has approved them yet."
                )
            else:
                row["reason"] = _shortage(alert, missing - planned)
        out.append(row)
    return out


def donor_alert_json(a: DonorAlert) -> dict:
    return {
        "id": a.id,
        "request_id": a.request_id,
        "institution_id": a.institution_id,
        "component": a.component,
        "blood_group": a.blood_group,
        "eligible_donor_groups": a.eligible_donor_groups,
        "required_phenotype_tags": a.required_phenotype_tags,
        "units_needed": a.units_needed,
        "units_awaiting_approval": 0,
        "urgency": a.urgency,
        "reason": a.reason,
        "status": a.status,
        "run_id": a.run_id,
        "created_at": a.created_at.isoformat(),
        "collection_sites": a.details.get("collection_sites", []),
    }
