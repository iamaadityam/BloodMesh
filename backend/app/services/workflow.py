from datetime import datetime, timedelta

from sqlalchemy import text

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
    }


def _active_reserved(db, request_id, exclude=None):
    total = 0
    for t in db.query(Transfer).filter(Transfer.status.in_(["APPROVED", "DISPATCHED"])).all():
        if exclude is not None and t.id == exclude:
            continue
        total += sum(a["quantity"] for a in (t.allocation or []) if a["request_id"] == request_id)
    return total


def _guard(db, t, role, institution_id):
    if role == "NETWORK_ADMIN":
        return
    if role == "BLOOD_BANK" and institution_id == t.source_id:
        actor = db.get(Institution, institution_id)
        if actor and actor.type == "BLOOD_BANK":
            return
    raise WorkflowError(403, "forbidden", "This demo role cannot perform this transfer action")


def lock_workflow(db):
    if db.get_bind().dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))
    elif db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(817351)"))


def approve(db, transfer_id, settlement, role, institution_id):
    lock_workflow(db)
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
    run = db.get(OptimizationRun, t.run_id)
    mode = CompatMode(run.compat_mode)
    src = db.get(Institution, t.source_id)
    dest = db.get(Institution, t.destination_id)
    if (
        not src
        or src.operating_status != "OPERATIONAL"
        or not src.licence_valid
        or not src.transport_available
    ):
        raise WorkflowError(409, "stale_recommendation", "Source institution is no longer eligible")
    if (
        not dest
        or dest.operating_status != "OPERATIONAL"
        or not dest.licence_valid
        or not dest.transport_available
    ):
        raise WorkflowError(
            409, "stale_recommendation", "Destination institution is no longer eligible"
        )
    allocations = t.allocation or []
    if not allocations:
        raise WorkflowError(409, "stale_recommendation", "Transfer has no allocation detail")
    by_source = {}
    by_batch = {}
    for a in allocations:
        b = db.get(InventoryBatch, a["batch_id"])
        r = db.get(BloodRequest, a["request_id"])
        by_batch[a["batch_id"]] = by_batch.get(a["batch_id"], 0) + a["quantity"]
        if (
            not b
            or not r
            or r.status not in ("OPEN", "PARTIAL")
            or b.institution_id != t.source_id
            or b.screening_status != "CLEARED"
            or b.expires_at <= now
            or b.quantity_available < by_batch[b.id]
            or r.institution_id != t.destination_id
        ):
            raise WorkflowError(
                409, "stale_recommendation", "Batch stock, expiry, or screening changed"
            )
        if b.component != r.component or not set(r.required_phenotype_tags or []) <= set(
            b.phenotype_tags or []
        ):
            raise WorkflowError(
                409, "stale_recommendation", "Request or phenotype eligibility changed"
            )
        if not group_compatible(
            Component(b.component), BloodGroup(b.blood_group), BloodGroup(r.blood_group), mode
        ):
            raise WorkflowError(409, "stale_recommendation", "Blood-group compatibility changed")
        route_minutes = t.eta_minutes
        arrival = now + timedelta(minutes=route_minutes)
        cfg = COMPONENT_CONFIG[Component(b.component)]
        if (
            route_minutes > cfg.max_transit_hours * 60
            or arrival > r.required_by
            or b.expires_at < arrival + timedelta(hours=cfg.receiving_buffer_hours)
        ):
            raise WorkflowError(
                409, "stale_recommendation", "Route, deadline, or expiry constraint changed"
            )
        active = _active_reserved(db, r.id, t.id)
        if (
            r.quantity_fulfilled
            + active
            + sum(x["quantity"] for x in allocations if x["request_id"] == r.id)
            > r.quantity_requested
        ):
            raise WorkflowError(409, "stale_recommendation", "Request demand is already allocated")
        key = (b.institution_id, b.component, b.blood_group)
        by_source[key] = by_source.get(key, 0) + a["quantity"]
    for (iid, comp, group), qty in by_source.items():
        available = sum(
            b.quantity_available
            for b in db.query(InventoryBatch)
            .filter_by(institution_id=iid, component=comp, blood_group=group, screening_status="CLEARED")
            .filter(InventoryBatch.expires_at > now).all()
        )
        policy = (
            db.query(ReservePolicy)
            .filter_by(institution_id=iid, component=comp, blood_group=group)
            .all()
        )
        floor = sum(p.minimum_reserve + p.safety_buffer for p in policy)
        if available - qty < floor:
            raise WorkflowError(409, "stale_recommendation", "Source reserve would be breached")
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
    lock_workflow(db)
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
        for a in t.allocation:
            b = db.get(InventoryBatch, a["batch_id"])
            if not b or b.quantity_reserved < a["quantity"] or b.quantity_total < a["quantity"]:
                raise WorkflowError(409, "stale_recommendation", "Reserved batch has changed")
            r = db.get(BloodRequest, a["request_id"])
            arrival = datetime.utcnow() + timedelta(minutes=t.eta_minutes)
            cfg = COMPONENT_CONFIG[Component(b.component)]
            if (b.screening_status != "CLEARED" or not r or arrival > r.required_by
                    or b.expires_at < arrival + timedelta(hours=cfg.receiving_buffer_hours)):
                raise WorkflowError(409, "stale_recommendation", "Eligibility or timing changed. Cancel and re-plan.")
            for site in (t.source_id, t.destination_id):
                inst = db.get(Institution, site)
                if not inst or inst.operating_status != "OPERATIONAL" or not inst.licence_valid or not inst.transport_available:
                    raise WorkflowError(409, "stale_recommendation", "Facility unavailable")
            b.quantity_reserved -= a["quantity"]
            b.quantity_total -= a["quantity"]
        t.status = "DISPATCHED"
        t.dispatched_at = datetime.utcnow()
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
        for a in t.allocation:
            origin = db.get(InventoryBatch, a["batch_id"])
            if not origin:
                raise WorkflowError(409, "invalid_state", "Origin batch trace is missing")
            qty = a["quantity"]
            db.add(
                InventoryBatch(
                    institution_id=t.destination_id,
                    component=origin.component,
                    blood_group=origin.blood_group,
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
            if req:
                req.quantity_fulfilled += qty
                req.status = (
                    "FULFILLED" if req.quantity_fulfilled >= req.quantity_requested else "PARTIAL"
                )
        t.status = "RECEIVED"
        t.received_at = datetime.utcnow()
        t.version += 1
        audit(db, role, institution_id, "RECEIVE", "transfer", t.id, {"checklist": checklist})
    db.commit()
    db.refresh(t)
    return t


def stop(db, transfer_id, operation, reason, role, institution_id):
    lock_workflow(db)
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
        ledger = db.query(LedgerEntry).filter_by(transfer_id=t.id).first()
        if ledger:
            db.delete(ledger)
    t.status = terminal
    t.version += 1
    audit(db, role, institution_id, operation.upper(), "transfer", t.id, {"reason": reason})
    db.commit()
    db.refresh(t)
    return t
