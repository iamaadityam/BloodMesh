from collections import defaultdict
from datetime import datetime, timedelta

from backend.app.compatibility import group_compatible
from backend.app.config import COMPONENT_CONFIG
from backend.app.enums import BloodGroup, CompatMode, Component
from backend.app.models.entities import (
    AuditLog,
    BloodRequest,
    Institution,
    InventoryBatch,
    LedgerEntry,
    OptimizationRun,
    ReservePolicy,
    Transfer,
)


class WorkflowError(Exception):
    def __init__(self, status, code, message):
        self.status = status
        self.code = code
        self.message = message


def audit(db, role, institution, action, kind, entity_id, metadata=None):
    db.add(
        AuditLog(
            actor_role=role,
            institution_id=institution,
            action=action,
            entity_type=kind,
            entity_id=str(entity_id),
            metadata_json=metadata or {},
        )
    )


def transfer_json(t):
    return {
        "id": t.id,
        "run_id": t.run_id,
        "status": t.status,
        "source_id": t.source_id,
        "destination_id": t.destination_id,
        "component": t.component,
        "blood_group": t.blood_group,
        "quantity": t.quantity,
        "batch_ids": t.batch_ids,
        "request_ids": t.request_ids,
        "distance_km": t.distance_km,
        "eta_minutes": t.eta_minutes,
        "planned_dispatch_at": t.planned_dispatch_at.isoformat(),
        "expected_arrival_at": t.expected_arrival_at.isoformat(),
        "expiry_margin_hours": t.expiry_margin_hours,
        "transport_cost_inr": t.transport_cost_inr,
        "processing_fee_inr": t.processing_fee_inr,
        "settlement": t.settlement,
        "substitution": t.substitution,
        "requires_clinical_approval": t.requires_clinical_approval,
        "explanation": t.explanation,
        "checks": t.checks,
        "alternatives_rejected": t.alternatives_rejected,
        "routing_source": t.routing_source,
        "units_unusable": t.units_unusable,
    }


def _stale(message):
    return WorkflowError(409, "stale_recommendation", message)


def _check_facilities(db, t):
    for site, name in ((t.source_id, "Source"), (t.destination_id, "Destination")):
        inst = db.get(Institution, site)
        if (
            not inst
            or inst.operating_status != "OPERATIONAL"
            or not inst.licence_valid
            or not inst.transport_available
        ):
            raise _stale(f"{name} institution is no longer eligible")


def _check_line(t, b, r, mode, now):
    """Rules for one batch and request, at approval and again when the units leave."""
    if (
        not b
        or not r
        or b.institution_id != t.source_id
        or r.institution_id != t.destination_id
        or b.screening_status != "CLEARED"
        or b.expires_at <= now
    ):
        raise _stale("Batch stock, expiry, or screening changed")
    if (b.component, b.blood_group) != (t.component, t.blood_group):
        raise _stale("The batch now has a different component or blood group")
    if b.component != r.component or not set(r.required_phenotype_tags or []) <= set(
        b.phenotype_tags or []
    ):
        raise _stale("Request or phenotype eligibility changed")
    if not group_compatible(
        Component(b.component), BloodGroup(b.blood_group), BloodGroup(r.blood_group), mode
    ):
        raise _stale("Blood-group compatibility changed")
    cfg = COMPONENT_CONFIG[Component(b.component)]
    arrival = now + timedelta(minutes=t.eta_minutes)
    if (
        t.eta_minutes > cfg.max_transit_hours * 60
        or arrival > r.required_by
        or b.expires_at < arrival + timedelta(hours=cfg.receiving_buffer_hours)
    ):
        raise _stale("Route, deadline, or expiry constraint changed")


def _guard(db, t, role, institution_id):
    if role == "NETWORK_ADMIN":
        return
    if role == "BLOOD_BANK" and institution_id == t.source_id:
        actor = db.get(Institution, institution_id)
        if actor and actor.type == "BLOOD_BANK":
            return
    raise WorkflowError(403, "forbidden", "This demo role cannot perform this transfer action")


def approve(db, transfer_id, settlement, role, institution_id):
    t = db.get(Transfer, transfer_id)
    if not t:
        raise WorkflowError(404, "not_found", "Transfer not found")
    _guard(db, t, role, institution_id)
    if t.status == "APPROVED":
        db.commit()
        return t
    if t.status != "RECOMMENDED":
        raise WorkflowError(409, "invalid_state", "Only recommended transfers can be approved")
    now = datetime.utcnow()
    mode = CompatMode(db.get(OptimizationRun, t.run_id).compat_mode)
    _check_facilities(db, t)
    allocations = t.allocation or []
    if not allocations:
        raise _stale("Transfer has no allocation detail")
    from_batch = defaultdict(int)
    for_request = defaultdict(int)
    for a in allocations:
        b = db.get(InventoryBatch, a["batch_id"])
        r = db.get(BloodRequest, a["request_id"])
        _check_line(t, b, r, mode, now)
        from_batch[b.id] += a["quantity"]
        for_request[r.id] += a["quantity"]
        if r.status not in ("OPEN", "PARTIAL") or b.quantity_available < from_batch[b.id]:
            raise _stale("Batch stock, expiry, or screening changed")
    # The commit checks every record that was read with get() or watch(). An approval that gets in
    # first has changed one of them, so this one fails instead of using the same units twice.
    committed = defaultdict(int)
    for other in db.all(Transfer, fresh=True):
        if other.id != t.id and other.status in ("APPROVED", "DISPATCHED"):
            for a in other.allocation or []:
                committed[a["request_id"]] += a["quantity"]
    for request_id, qty in for_request.items():
        r = db.get(BloodRequest, request_id)
        if r.quantity_fulfilled + committed[r.id] + qty > r.quantity_requested:
            raise _stale("Request demand is already allocated")
    available = 0
    for b in db.all(InventoryBatch, fresh=True):
        if (b.institution_id, b.component, b.blood_group) != (
            t.source_id,
            t.component,
            t.blood_group,
        ):
            continue
        db.watch(b)
        if b.screening_status == "CLEARED" and b.expires_at > now:
            available += b.quantity_available
    floor = sum(
        p.minimum_reserve + p.safety_buffer
        for p in db.find(
            ReservePolicy,
            institution_id=t.source_id,
            component=t.component,
            blood_group=t.blood_group,
        )
    )
    if available - sum(from_batch.values()) < floor:
        raise _stale("Source reserve would be breached")
    for request_id in for_request:
        db.get(BloodRequest, request_id).approvals += 1
    for a in allocations:
        b = db.get(InventoryBatch, a["batch_id"])
        b.quantity_available -= a["quantity"]
        b.quantity_reserved += a["quantity"]
    t.status = "APPROVED"
    t.settlement = settlement
    t.version += 1
    fee = (
        round(t.quantity * COMPONENT_CONFIG[Component(t.component)].fee_inr_per_unit)
        if settlement == "FEE"
        else 0
    )
    owed = t.quantity if settlement == "CREDIT" else 0
    db.add(
        LedgerEntry(
            transfer_id=t.id,
            from_id=t.source_id,
            to_id=t.destination_id,
            component=t.component,
            units_owed_to_from=owed,
            fees_inr=fee,
            settlement=settlement,
        )
    )
    audit(db, role, institution_id, "APPROVE", "transfer", t.id, {"settlement": settlement})
    db.commit()
    db.refresh(t)
    return t


def finish(db, transfer_id, operation, checklist, role, institution_id):
    t = db.get(Transfer, transfer_id)
    if not t:
        raise WorkflowError(404, "not_found", "Transfer not found")
    if operation == "receive":
        if (
            role == "HOSPITAL"
            and institution_id == t.destination_id
            and db.get(Institution, institution_id).type == "HOSPITAL"
        ):
            pass
        elif role != "NETWORK_ADMIN":
            raise WorkflowError(
                403, "forbidden", "Only NETWORK_ADMIN or the receiving hospital can confirm receipt"
            )
    else:
        _guard(db, t, role, institution_id)
    if operation == "dispatch":
        if t.status == "DISPATCHED":
            db.commit()
            return t
        if t.status != "APPROVED":
            raise WorkflowError(409, "invalid_state", "Transfer must be approved before dispatch")
        if not checklist or not all(checklist.values()):
            raise WorkflowError(
                422, "checklist_incomplete", "All dispatch checklist items must pass"
            )
        now = datetime.utcnow()
        try:
            _check_facilities(db, t)
            mode = CompatMode(db.get(OptimizationRun, t.run_id).compat_mode)
            for a in t.allocation:
                b = db.get(InventoryBatch, a["batch_id"])
                _check_line(t, b, db.get(BloodRequest, a["request_id"]), mode, now)
                if b.quantity_reserved < a["quantity"] or b.quantity_total < a["quantity"]:
                    raise _stale("Reserved batch has changed")
                b.send(a["quantity"])
        except WorkflowError as exc:
            raise _stale(f"{exc.message}. Cancel this transfer and find a new plan.") from exc
        t.status = "DISPATCHED"
        t.dispatched_at = now
        t.version += 1
        audit(db, role, institution_id, "DISPATCH", "transfer", t.id, {"checklist": checklist})
    else:
        if t.status == "RECEIVED":
            db.commit()
            return t
        if t.status != "DISPATCHED":
            raise WorkflowError(409, "invalid_state", "Transfer must be dispatched before receipt")
        if not checklist or not all(checklist.values()):
            raise WorkflowError(
                422, "checklist_incomplete", "All receiving checklist items must pass"
            )
        dest = db.get(Institution, t.destination_id)
        if not dest:
            raise WorkflowError(409, "invalid_state", "Destination institution no longer exists")
        now = datetime.utcnow()
        for a in t.allocation:
            origin = db.get(InventoryBatch, a["batch_id"])
            if not origin:
                raise WorkflowError(409, "invalid_state", "Origin batch trace is missing")
            qty = a["quantity"]
            db.add(
                InventoryBatch(
                    institution_id=t.destination_id,
                    component=t.component,
                    blood_group=t.blood_group,
                    phenotype_tags=origin.phenotype_tags,
                    quantity_total=qty,
                    quantity_available=qty,
                    quantity_reserved=0,
                    collected_at=origin.collected_at,
                    expires_at=origin.expires_at,
                    screening_status=origin.screening_status,
                    source_batch_id=origin.id,
                )
            )
            req = db.get(BloodRequest, a["request_id"])
            if (
                origin.screening_status != "CLEARED"
                or origin.expires_at <= now
                or not set(req.required_phenotype_tags if req else []) <= set(origin.phenotype_tags)
            ):
                t.units_unusable += qty  # the request stays open, so the next plan replaces them
            elif req:
                req.quantity_fulfilled += qty
                req.status = (
                    "FULFILLED" if req.quantity_fulfilled >= req.quantity_requested else "PARTIAL"
                )
        t.status = "RECEIVED"
        t.received_at = now
        t.version += 1
        details = {"checklist": checklist, "units_unusable": t.units_unusable}
        audit(db, role, institution_id, "RECEIVE", "transfer", t.id, details)
    db.commit()
    db.refresh(t)
    return t


def stop(db, transfer_id, operation, reason, role, institution_id):
    t = db.get(Transfer, transfer_id)
    if not t:
        raise WorkflowError(404, "not_found", "Transfer not found")
    _guard(db, t, role, institution_id)
    terminal = "REJECTED" if operation == "reject" else "CANCELLED"
    if t.status in ("REJECTED", "CANCELLED"):
        db.commit()
        return t
    if t.status == "DISPATCHED" or t.status == "RECEIVED":
        raise WorkflowError(
            409, "invalid_state", "A dispatched transfer cannot be rejected or cancelled"
        )
    if t.status not in ("RECOMMENDED", "APPROVED"):
        raise WorkflowError(
            409, "invalid_state", "Transfer cannot be changed from its current state"
        )
    if t.status == "APPROVED":
        for a in t.allocation:
            b = db.get(InventoryBatch, a["batch_id"])
            if b:
                b.quantity_reserved -= a["quantity"]
                b.quantity_available += a["quantity"]
        for entry in db.all(LedgerEntry, fresh=True):
            if entry.transfer_id == t.id:
                db.delete(entry)
    t.status = terminal
    t.version += 1
    audit(db, role, institution_id, operation.upper(), "transfer", t.id, {"reason": reason})
    db.commit()
    db.refresh(t)
    return t
