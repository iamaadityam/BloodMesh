import uuid
from collections import defaultdict
from datetime import datetime, timedelta

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from backend.app.config import COMPONENT_CONFIG, TRANSPORT_COST_PER_KM_INR
from backend.app.enums import (
    BloodGroup,
    CompatMode,
    Component,
    ScreeningStatus,
    Settlement,
    Strategy,
    TransferStatus,
)
from backend.app.forecasting.service import forecast_series
from backend.app.models.entities import (
    AuditLog,
    BenchmarkResult,
    BloodRequest,
    ConsumptionSeries,
    DonorAlert,
    Institution,
    InventoryBatch,
    LedgerEntry,
    NetworkSettings,
    OptimizationRun,
    ReservePolicy,
    Transfer,
)
from backend.app.optimization.feasibility import check_candidate
from backend.app.optimization.solver import optimize
from backend.app.routing.provider import selected_provider
from backend.app.seed import reset as reset_seed
from backend.app.services.recommendations import (
    GLOBAL_STRATEGIES,
    allocation_breakdown,
    donor_alert_json,
    raise_donor_alerts,
)
from backend.app.services.state import build_state
from backend.app.services.workflow import WorkflowError, approve, audit, finish, stop, transfer_json
from backend.app.simulation.benchmark import csv_text, run_benchmark
from backend.app.simulation.twin import SCENARIOS as TWIN_SCENARIOS
from backend.app.simulation.twin import run_twin
from backend.app.store import ConflictError, Session, SessionLocal, get_store

app = FastAPI(
    title="BloodMesh Backend",
    version="0.1.0",
    description=(
        "Synthetic blood redistribution decision support demo. Human approval required; "
        "not real stock or clinical guidance."
    ),
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ResetBody(BaseModel):
    seed: int = 42


class InventoryCreate(BaseModel):
    institution_id: int
    component: Component
    blood_group: BloodGroup
    quantity: int = Field(gt=0)
    collected_at: datetime
    expires_at: datetime | None = None
    screening_status: ScreeningStatus = ScreeningStatus.CLEARED
    phenotype_tags: list[str] = Field(default_factory=list)


class InventoryPatch(BaseModel):
    quantity_available: int | None = Field(default=None, ge=0)
    screening_status: ScreeningStatus | None = None


class RequestCreate(BaseModel):
    institution_id: int
    component: Component
    blood_group: BloodGroup
    quantity: int = Field(gt=0)
    urgency: str
    required_by: datetime
    required_phenotype_tags: list[str] = Field(default_factory=list)
    is_sos: bool = False


class OptimizationCreate(BaseModel):
    strategy: Strategy = Strategy.BLOODMESH
    compat_mode: CompatMode = CompatMode.STRICT
    time_budget_s: float = Field(default=2.0, gt=0, le=120)
    use_forecast: bool = False


class ApproveBody(BaseModel):
    settlement: Settlement


class ReasonBody(BaseModel):
    reason: str | None = None


class DispatchChecklist(BaseModel):
    cold_chain_ok: bool
    packaging_ok: bool
    documents_ok: bool


class ReceiveChecklist(BaseModel):
    visual_inspection_ok: bool
    temp_ok: bool
    documents_ok: bool


class DispatchBody(BaseModel):
    checklist: DispatchChecklist


class ReceiveBody(BaseModel):
    checklist: ReceiveChecklist


class DisruptionCreate(BaseModel):
    type: str
    institution_id: int | None = None
    from_id: int | None = None
    to_id: int | None = None
    traffic_multiplier: float | None = Field(default=None, gt=0)


class BenchmarkCreate(BaseModel):
    scenario: str = "NORMAL"
    seeds: int = Field(default=10, ge=1, le=50)
    compat_mode: CompatMode = CompatMode.STRICT
    horizon_hours: int = Field(default=72, ge=1, le=720)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def naive(dt):
    return dt.replace(tzinfo=None) if dt and dt.tzinfo else dt


def role_guard(role, actor_id, target_id, allowed=("NETWORK_ADMIN",)):
    if role == "NETWORK_ADMIN" and "NETWORK_ADMIN" in allowed:
        return
    if role == "BLOOD_BANK" and "BLOOD_BANK" in allowed and actor_id == target_id:
        return
    if role == "HOSPITAL" and "HOSPITAL" in allowed and actor_id == target_id:
        return
    raise WorkflowError(403, "forbidden", "This demo role cannot manage the requested institution")


def validate_actor(db, role, actor_id):
    if role == "NETWORK_ADMIN":
        return
    inst = db.get(Institution, actor_id)
    expected = {"BLOOD_BANK": "BLOOD_BANK", "HOSPITAL": "HOSPITAL"}.get(role)
    if not inst or inst.type != expected:
        raise HTTPException(403, "X-Role must match the institution type in X-Institution-Id")


def batch_out(b, now=None):
    now = now or datetime.utcnow()
    hrs = (b.expires_at - now).total_seconds() / 3600
    return {
        "id": b.id,
        "institution_id": b.institution_id,
        "component": b.component,
        "blood_group": b.blood_group,
        "phenotype_tags": b.phenotype_tags or [],
        "quantity_total": b.quantity_total,
        "quantity_available": b.quantity_available,
        "quantity_reserved": b.quantity_reserved,
        "screening_status": b.screening_status,
        "collected_at": b.collected_at.isoformat(),
        "expires_at": b.expires_at.isoformat(),
        "hours_to_expiry": round(hrs, 2),
        "at_risk": hrs <= 72,
        "external_ref": b.external_ref,
    }


def request_out(r, active=0):
    outstanding = max(0, r.quantity_requested - r.quantity_fulfilled - active)
    return {
        "id": r.id,
        "institution_id": r.institution_id,
        "component": r.component,
        "blood_group": r.blood_group,
        "required_phenotype_tags": r.required_phenotype_tags or [],
        "quantity_requested": r.quantity_requested,
        "quantity_fulfilled": r.quantity_fulfilled,
        "quantity_outstanding": outstanding,
        "urgency": r.urgency,
        "required_by": r.required_by.isoformat(),
        "status": r.status,
        "is_sos": r.is_sos,
    }


def active_reserved(db, rid):
    qty = 0
    for t in db.all(Transfer):
        if t.status not in ("APPROVED", "DISPATCHED"):
            continue
        qty += sum(a["quantity"] for a in (t.allocation or []) if a["request_id"] == rid)
    return qty


def completed_runs(db):
    """Persisted runs with a full payload, newest first."""
    runs = [r for r in db.all(OptimizationRun) if r.payload.get("id")]
    return sorted(runs, key=lambda r: (r.created_at, r.id), reverse=True)


def transferable_units(state, institution_id):
    return sum(
        max(0, qty - state["reserves"].get(key, 0))
        for key, qty in state["stock"].items()
        if key[0] == institution_id
    )


def network_conditions(db):
    """Route blocks and traffic multiplier shared by all API instances (Firestore doc)."""
    row = db.get(NetworkSettings, "current")
    if not row:
        return set(), 1.0
    blocked = set()
    for item in row.blocked_routes:
        a, _, b = item.partition("-")
        if a.isdigit() and b.isdigit():
            blocked.add((int(a), int(b)))
    return blocked, row.traffic_multiplier


def provider_now(db):
    blocked, traffic = network_conditions(db)
    return selected_provider(blocked, traffic)


def current_state(db):
    blocked, traffic = network_conditions(db)
    return build_state(db, selected_provider(blocked, traffic), blocked, traffic)


def snapshot_version(state):
    return sum(
        b["id"] * (b["quantity_total"] + b["quantity_available"] + b["quantity_reserved"])
        for b in state["batches"]
    ) + sum(
        r["id"] * (r["quantity_requested"] + r["quantity_fulfilled"]) for r in state["requests"]
    )


def create_run(db, body, state=None, actor_role="NETWORK_ADMIN", actor_id=None):
    state = state or current_state(db)
    settings = db.get(NetworkSettings, "current")
    shadow = bool(settings and settings.shadow_mode)
    result = optimize(state, body.strategy, body.compat_mode, body.time_budget_s)
    grouped = {}
    batch_map = {b["id"]: b for b in state["batches"]}
    request_map = {r["id"]: r for r in state["requests"]}
    for item in result["plan"]:
        b = batch_map[item["batch_id"]]
        r = request_map[item["request_id"]]
        if b["institution_id"] == r["institution_id"]:
            continue
        key = (b["institution_id"], r["institution_id"], b["component"], b["blood_group"])
        grouped.setdefault(key, []).append(
            {"batch_id": b["id"], "request_id": r["id"], "quantity": item["quantity"]}
        )
    run_id = str(uuid.uuid4())
    provider_source = next(iter(state["routes"].values()), {}).get(
        "routing_source", "demo_estimate"
    )
    run = OptimizationRun(
        id=run_id,
        strategy=body.strategy.value,
        compat_mode=body.compat_mode.value,
        solver_status=result["solver_status"],
        runtime_ms=result["runtime_ms"],
        input_snapshot_version=snapshot_version(state),
        routing_source=provider_source,
        payload={},
    )
    db.add(run)
    db.flush()
    # The newest plan replaces earlier unapproved recommendations, so the review queue holds
    # one actionable set. Approved/dispatched transfers are untouched.
    superseded = [t for t in db.all(Transfer) if t.status == TransferStatus.RECOMMENDED.value]
    for t in superseded:
        t.status = TransferStatus.EXPIRED.value
        t.version += 1
    if superseded:
        audit(
            db,
            actor_role,
            actor_id,
            "RECOMMENDATIONS_SUPERSEDED",
            "optimization_run",
            run_id,
            {"count": len(superseded), "transfer_ids": [t.id for t in superseded]},
        )
    transfers = []
    for (source_id, dest_id, comp, group), allocation in sorted(grouped.items()):
        source = state["institutions"][source_id]
        destination = state["institutions"][dest_id]
        route = state["routes"][(source_id, dest_id)]
        qty = sum(x["quantity"] for x in allocation)
        batch_ids = sorted({x["batch_id"] for x in allocation})
        request_ids = sorted({x["request_id"] for x in allocation})
        margins = []
        deadline_margins = []
        checks = []
        for a in allocation:
            b = batch_map[a["batch_id"]]
            r = request_map[a["request_id"]]
            candidate = check_candidate(b, r, state, body.compat_mode)
            margins.append(candidate["expiry_margin_hours"])
            deadline_margins.append(
                (r["required_by"] - state["now"]).total_seconds() / 60 - route["eta_minutes"]
            )
            checks.extend(candidate["checks"])
        unique_checks = {c["name"]: c for c in checks}
        alternatives = {}
        for rid in request_ids:
            req = request_map[rid]
            for b in state["batches"]:
                if b["institution_id"] == source_id or b["component"] != req["component"]:
                    continue
                if b["id"] in batch_ids:
                    continue
                c = check_candidate(b, req, state, body.compat_mode)
                reason = (
                    c["reason"]
                    if not c["feasible"]
                    else "Eligible candidate not selected by the strategy"
                )
                alternatives[b["institution_id"]] = reason
        explanation = (
            f"Selected {source['name']} for {destination['name']}: {qty} eligible unit(s), "
            f"estimated ETA {route['eta_minutes']} min; source stock after this plan remains "
            f"{max(0, state['stock'].get((source_id, comp, group), 0) - qty)}; deadline margin "
            f"{max(0, min(deadline_margins, default=0)):.0f} min; expiry margin "
            f"{max(0, min(margins, default=0)):.1f} h."
        )
        row = Transfer(
            run_id=run_id,
            status=TransferStatus.RECOMMENDED.value,
            source_id=source_id,
            destination_id=dest_id,
            component=comp,
            blood_group=group,
            quantity=qty,
            batch_ids=batch_ids,
            request_ids=request_ids,
            allocation=allocation,
            distance_km=route["distance_km"],
            eta_minutes=route["eta_minutes"],
            planned_dispatch_at=state["now"],
            expected_arrival_at=state["now"] + timedelta(minutes=route["eta_minutes"]),
            expiry_margin_hours=min(margins, default=0),
            transport_cost_inr=round(route["distance_km"] * TRANSPORT_COST_PER_KM_INR, 2),
            processing_fee_inr=qty * COMPONENT_CONFIG[Component(comp)].fee_inr_per_unit,
            settlement=None,
            substitution=any(
                batch_map[a["batch_id"]]["blood_group"]
                != request_map[a["request_id"]]["blood_group"]
                for a in allocation
            ),
            requires_clinical_approval=any(
                batch_map[a["batch_id"]]["blood_group"]
                != request_map[a["request_id"]]["blood_group"]
                for a in allocation
            ),
            explanation=explanation,
            checks=list(unique_checks.values()),
            alternatives_rejected=[
                {"source_id": k, "reason": v} for k, v in sorted(alternatives.items())
            ],
        )
        db.add(row)
        transfers.append(row)
    db.flush()
    plan_used = defaultdict(int)
    for x in result["plan"]:
        plan_used[x["request_id"]] += x["quantity"]
    by_urgency = {}
    for urgency in ("ROUTINE", "URGENT", "CRITICAL"):
        reqs = [r for r in state["requests"] if r["urgency"] == urgency]
        by_urgency[urgency] = {
            "requested": sum(r["quantity_outstanding"] for r in reqs),
            "fulfilled": sum(min(r["quantity_outstanding"], plan_used[r["id"]]) for r in reqs),
        }
    requested = sum(r["quantity_outstanding"] for r in state["requests"])
    fulfilled = sum(x["quantity"] for x in result["plan"])
    payload = {
        "id": run_id,
        "strategy": body.strategy.value,
        "compat_mode": body.compat_mode.value,
        "solver_status": result["solver_status"],
        "runtime_ms": result["runtime_ms"],
        "input_snapshot_version": run.input_snapshot_version,
        "routing_source": provider_source,
        "totals": {
            "requested": requested,
            "fulfilled": fulfilled,
            "unmet": max(0, requested - fulfilled),
            "by_urgency": by_urgency,
        },
        "transfers": [transfer_json(t) for t in transfers],
        "unmet": result["unmet"],
        "diagnostics": result.get("diagnostics", {}),
        "allocation_breakdown": allocation_breakdown(
            [
                x
                for x in result["plan"]
                if batch_map[x["batch_id"]]["institution_id"]
                != request_map[x["request_id"]]["institution_id"]
            ],
            state,
        ),
        "shadow_mode": shadow,
        "donor_alerts": [],
    }
    if body.strategy.value in GLOBAL_STRATEGIES:
        db.flush()
        alerts = raise_donor_alerts(db, run_id, result["unmet"], state, body.compat_mode)
        db.flush()
        payload["donor_alerts"] = [donor_alert_json(a) for a in alerts]
    run.payload = payload
    audit(
        db,
        actor_role,
        actor_id,
        "OPTIMIZATION_RUN",
        "optimization_run",
        run_id,
        {"strategy": body.strategy.value, "solver_status": result["solver_status"]},
    )
    return payload


@app.on_event("startup")
def startup():
    db = SessionLocal()
    try:
        if db.count(Institution) == 0:
            reset_seed(42)
    finally:
        db.close()


@app.exception_handler(WorkflowError)
async def workflow_error_handler(_request, exc):
    return JSONResponse(
        status_code=exc.status,
        content={"error": {"code": exc.code, "message": exc.message, "details": None}},
    )


@app.exception_handler(ConflictError)
async def conflict_error_handler(_request, exc):
    return JSONResponse(
        status_code=409,
        content={
            "error": {
                "code": "concurrent_update",
                "message": "The record changed while this action was processed; refresh and retry",
                "details": str(exc),
            }
        },
    )


@app.exception_handler(HTTPException)
async def http_error_handler(_request, exc):
    detail = exc.detail
    if isinstance(detail, dict):
        body = detail
    else:
        body = {"code": "http_error", "message": str(detail), "details": None}
    return JSONResponse(status_code=exc.status_code, content={"error": body}, headers=exc.headers)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_request, exc):
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "validation_error",
                "message": "Request validation failed",
                "details": jsonable_encoder(exc.errors()),
            }
        },
    )


@app.exception_handler(Exception)
async def internal_error_handler(_request, _exc):
    return JSONResponse(
        status_code=500,
        content={
            "error": {"code": "internal_error", "message": "Internal server error", "details": None}
        },
    )


@app.middleware("http")
async def demo_auth_and_synthetic_label(request, call_next):
    if request.url.path.startswith("/api/"):
        is_preflight = (
            request.method == "OPTIONS"
            and request.headers.get("origin")
            and request.headers.get("access-control-request-method")
        )
        if is_preflight:
            return await call_next(request)
        role = request.headers.get("x-role")
        raw_id = request.headers.get("x-institution-id")
        try:
            actor_id = int(raw_id) if raw_id is not None else None
        except ValueError:
            actor_id = None
        if (
            role not in ("NETWORK_ADMIN", "BLOOD_BANK", "HOSPITAL")
            or actor_id is None
            or actor_id < 0
        ):
            response = JSONResponse(
                status_code=403,
                content={
                    "error": {
                        "code": "forbidden",
                        "message": "Valid X-Role and integer X-Institution-Id headers are required",
                        "details": None,
                    }
                },
            )
            response.headers["X-Data-Classification"] = "synthetic"
            return response
        request.state.demo_role = role
        request.state.institution_id = actor_id
        path = request.url.path
        admin_only = (
            path
            in (
                "/api/demo/reset",
                "/api/optimization",
                "/api/optimization/latest",
                "/api/optimization/run",
                "/api/disruptions",
                "/api/benchmark/run",
            )
            or path.startswith("/api/optimization/")
            or path.startswith("/api/benchmark/")
            or path.startswith("/api/simulation/")
            or (path == "/api/network/settings" and request.method != "GET")
        )
        if admin_only and role != "NETWORK_ADMIN":
            response = JSONResponse(
                status_code=403,
                content={
                    "error": {
                        "code": "forbidden",
                        "message": "NETWORK_ADMIN role required",
                        "details": None,
                    }
                },
            )
            response.headers["X-Data-Classification"] = "synthetic"
            return response
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["X-Data-Classification"] = "synthetic"
    return response


@app.get("/api/health")
def health(
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    p = provider_now(db)
    return {"status": "ok", "routing_source": p.routing_source, "demo_mode": True}


@app.post("/api/demo/reset")
def demo_reset(body: ResetBody, db: Session = Depends(get_db)):
    count = reset_seed(body.seed)
    audit(db, "NETWORK_ADMIN", None, "DEMO_RESET", "demo", body.seed, {"seed": body.seed})
    db.commit()
    return count


@app.get("/api/dashboard")
def dashboard(
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    now = datetime.utcnow()
    state = current_state(db)
    q = db.query(InventoryBatch)
    if role != "NETWORK_ADMIN":
        q = q.filter_by(institution_id=actor_id)
    batches = q.all()
    total = sum(b.quantity_total for b in batches)
    near = 0
    by = defaultdict(int)
    for b in batches:
        by[(b.blood_group, b.component)] += b.quantity_available
        if b.expires_at <= now + timedelta(hours=72) and b.screening_status == "CLEARED":
            near += b.quantity_available
    transferable = (
        sum(
            transferable_units(state, iid)
            for iid, inst in state["institutions"].items()
            if inst["operating_status"] == "OPERATIONAL"
            and inst["licence_valid"]
            and inst["transport_available"]
        )
        if role == "NETWORK_ADMIN"
        else transferable_units(state, actor_id)
    )
    scoped_requests = [
        r for r in state["requests"] if role == "NETWORK_ADMIN" or r["institution_id"] == actor_id
    ]
    unmet = sum(r["quantity_outstanding"] for r in scoped_requests)
    critical = sum(1 for r in scoped_requests if r["urgency"] == "CRITICAL")
    pending = sum(
        1
        for t in db.all(Transfer)
        if t.status in ("RECOMMENDED", "APPROVED")
        and (role != "BLOOD_BANK" or t.source_id == actor_id)
        and (role != "HOSPITAL" or t.destination_id == actor_id)
    )
    alerts = []
    if critical:
        alerts.append(
            {
                "severity": "CRITICAL",
                "text": f"{critical} critical synthetic request(s) remain open.",
            }
        )
    if near:
        alerts.append(
            {"severity": "WARNING", "text": f"{near} synthetic unit(s) expire within 72 hours."}
        )
    alerts.append(
        {
            "severity": "INFO",
            "text": "All inventory is synthetic demo data; never treat it as real hospital stock.",
        }
    )
    return {
        "total_units": total,
        "transferable_units": transferable,
        "near_expiry_units": near,
        "unmet_units": unmet,
        "critical_open_requests": critical,
        "pending_transfers": pending,
        "units_by_group": [
            {"blood_group": g, "component": c, "units": n} for (g, c), n in sorted(by.items())
        ],
        "alerts": alerts,
    }


@app.get("/api/institutions")
def institutions(
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    state = current_state(db)
    out = []
    iq = db.query(Institution)
    if role != "NETWORK_ADMIN":
        iq = iq.filter_by(id=actor_id)
    for i in iq.all():
        stock = sum(
            b.quantity_available
            for b in db.query(InventoryBatch).filter_by(institution_id=i.id).all()
        )
        transferable = (
            transferable_units(state, i.id)
            if i.operating_status == "OPERATIONAL" and i.licence_valid and i.transport_available
            else 0
        )
        demand = sum(
            r["quantity_outstanding"] for r in state["requests"] if r["institution_id"] == i.id
        )
        if i.operating_status != "OPERATIONAL" or not i.licence_valid:
            summary = "UNAVAILABLE"
        elif demand > transferable:
            summary = "SHORTAGE"
        elif transferable > demand + 4:
            summary = "SURPLUS"
        elif transferable == demand:
            summary = "BALANCED"
        else:
            summary = "AT_RISK"
        out.append(
            {
                "id": i.id,
                "name": i.name,
                "type": i.type,
                "lat": i.lat,
                "lng": i.lng,
                "operating_status": i.operating_status,
                "licence_valid": i.licence_valid,
                "status_summary": summary,
                "total_units": stock,
                "transferable_units": transferable,
                "open_demand_units": demand,
            }
        )
    return out


@app.get("/api/institutions/{institution_id}")
def institution_detail(
    institution_id: int,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    if role != "NETWORK_ADMIN" and institution_id != actor_id:
        raise HTTPException(403, "institution data is scoped to the current demo role")
    i = db.get(Institution, institution_id)
    if not i:
        raise HTTPException(404, "institution not found")
    out = {
        "id": i.id,
        "name": i.name,
        "type": i.type,
        "lat": i.lat,
        "lng": i.lng,
        "operating_status": i.operating_status,
        "licence_valid": i.licence_valid,
        "transport_available": i.transport_available,
        "data_label": "synthetic",
    }
    out["inventory"] = [
        batch_out(b) for b in db.query(InventoryBatch).filter_by(institution_id=i.id).all()
    ]
    out["requests"] = [
        request_out(r, active_reserved(db, r.id))
        for r in db.query(BloodRequest).filter_by(institution_id=i.id).all()
    ]
    out["reserves"] = [
        {
            "institution_id": x.institution_id,
            "component": x.component,
            "blood_group": x.blood_group,
            "minimum_reserve": x.minimum_reserve,
            "safety_buffer": x.safety_buffer,
        }
        for x in db.query(ReservePolicy).filter_by(institution_id=i.id).all()
    ]
    return out


@app.get("/api/inventory")
def inventory(
    institution_id: int | None = None,
    component: Component | None = None,
    blood_group: BloodGroup | None = None,
    screening_status: ScreeningStatus | None = None,
    expiring_within_hours: float | None = Query(default=None, ge=0),
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    q = db.query(InventoryBatch)
    if role != "NETWORK_ADMIN":
        if institution_id is not None and institution_id != actor_id:
            raise HTTPException(403, "inventory is scoped to the current institution")
        q = q.filter_by(institution_id=actor_id)
    if institution_id is not None:
        q = q.filter_by(institution_id=institution_id)
    if component:
        q = q.filter_by(component=component.value)
    if blood_group:
        q = q.filter_by(blood_group=blood_group.value)
    if screening_status:
        q = q.filter_by(screening_status=screening_status.value)
    rows = sorted(q.all(), key=lambda b: (b.expires_at, b.id))
    now = datetime.utcnow()
    if expiring_within_hours is not None:
        rows = [
            b
            for b in rows
            if 0 <= (b.expires_at - now).total_seconds() / 3600 <= expiring_within_hours
        ]
    return [batch_out(b, now) for b in rows]


@app.post("/api/inventory")
def inventory_create(
    body: InventoryCreate,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    inst = db.get(Institution, body.institution_id)
    if not inst:
        raise HTTPException(404, "institution not found")
    role_guard(role, actor_id, inst.id, ("NETWORK_ADMIN", "BLOOD_BANK"))
    collected = naive(body.collected_at)
    expiry = (
        naive(body.expires_at)
        if body.expires_at
        else collected + timedelta(hours=COMPONENT_CONFIG[body.component].shelf_life_hours)
    )
    if expiry <= collected:
        raise HTTPException(
            422,
            detail={
                "code": "invalid_expiry",
                "message": "Expiry must be after collection",
                "details": None,
            },
        )
    row = InventoryBatch(
        institution_id=inst.id,
        component=body.component.value,
        blood_group=body.blood_group.value,
        phenotype_tags=body.phenotype_tags,
        quantity_total=body.quantity,
        quantity_available=body.quantity,
        quantity_reserved=0,
        collected_at=collected,
        expires_at=expiry,
        screening_status=body.screening_status.value,
    )
    db.add(row)
    db.flush()
    audit(
        db,
        role,
        actor_id,
        "INVENTORY_CREATE",
        "inventory_batch",
        row.id,
        {"quantity": body.quantity},
    )
    db.commit()
    db.refresh(row)
    return batch_out(row)


@app.patch("/api/inventory/{batch_id}")
def inventory_patch(
    batch_id: int,
    body: InventoryPatch,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    row = db.get(InventoryBatch, batch_id)
    if not row:
        raise HTTPException(404, "batch not found")
    role_guard(role, actor_id, row.institution_id, ("NETWORK_ADMIN", "BLOOD_BANK"))
    before = {
        "quantity_available": row.quantity_available,
        "screening_status": row.screening_status,
    }
    if body.quantity_available is not None:
        if body.quantity_available + row.quantity_reserved > row.quantity_total:
            raise HTTPException(409, "available plus reserved cannot exceed total")
        row.quantity_available = body.quantity_available
    if body.screening_status is not None:
        row.screening_status = body.screening_status.value
    audit(
        db,
        role,
        actor_id,
        "INVENTORY_EDIT",
        "inventory_batch",
        row.id,
        {
            "before": before,
            "after": {
                "quantity_available": row.quantity_available,
                "screening_status": row.screening_status,
            },
        },
    )
    db.commit()
    db.refresh(row)
    return batch_out(row)


@app.get("/api/requests")
def requests(
    institution_id: int | None = None,
    urgency: str | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    q = db.query(BloodRequest)
    if role != "NETWORK_ADMIN":
        if institution_id is not None and institution_id != actor_id:
            raise HTTPException(403, "requests are scoped to the current institution")
        q = q.filter_by(institution_id=actor_id)
    if institution_id is not None:
        q = q.filter_by(institution_id=institution_id)
    if urgency:
        q = q.filter_by(urgency=urgency)
    if status:
        q = q.filter_by(status=status)
    return [
        request_out(r, active_reserved(db, r.id))
        for r in sorted(q.all(), key=lambda r: (r.required_by, r.id))
    ]


@app.post("/api/requests")
def request_create(
    body: RequestCreate,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    if body.urgency not in ("ROUTINE", "URGENT", "CRITICAL"):
        raise HTTPException(
            422,
            detail={
                "code": "invalid_urgency",
                "message": "Urgency must be ROUTINE, URGENT, or CRITICAL",
                "details": None,
            },
        )
    inst = db.get(Institution, body.institution_id)
    if not inst:
        raise HTTPException(404, "institution not found")
    role_guard(role, actor_id, inst.id, ("NETWORK_ADMIN", "HOSPITAL"))
    row = BloodRequest(
        institution_id=inst.id,
        component=body.component.value,
        blood_group=body.blood_group.value,
        required_phenotype_tags=body.required_phenotype_tags,
        quantity_requested=body.quantity,
        quantity_fulfilled=0,
        urgency=body.urgency,
        required_by=naive(body.required_by),
        status="OPEN",
        is_sos=body.is_sos,
    )
    db.add(row)
    db.flush()
    audit(
        db,
        role,
        actor_id,
        "REQUEST_CREATE",
        "request",
        row.id,
        {"quantity": body.quantity, "is_sos": body.is_sos},
    )
    db.commit()
    db.refresh(row)
    out = request_out(row)
    if body.is_sos:
        run = create_run(
            db,
            OptimizationCreate(
                strategy=Strategy.BLOODMESH, compat_mode=CompatMode.STRICT, time_budget_s=2
            ),
            current_state(db),
            role,
            actor_id,
        )
        db.commit()
        return {"request": out, "run": run}
    return out


@app.post("/api/optimization/run")
def optimization_run(body: OptimizationCreate, db: Session = Depends(get_db)):
    try:
        out = create_run(db, body)
        db.commit()
        return out
    except RuntimeError as exc:
        db.rollback()
        raise HTTPException(
            500, detail={"code": "optimizer_audit_failed", "message": str(exc), "details": None}
        )


@app.get("/api/optimization")
def optimization_history(
    limit: int = Query(default=10, ge=1, le=100), db: Session = Depends(get_db)
):
    rows = completed_runs(db)[:limit]
    return [
        {
            "id": r.id,
            "created_at": r.created_at.isoformat(),
            "strategy": r.strategy,
            "compat_mode": r.compat_mode,
            "solver_status": r.solver_status,
            "runtime_ms": r.runtime_ms,
            "totals": r.payload.get("totals", {}),
        }
        for r in rows
    ]


@app.get("/api/optimization/latest")
def optimization_latest(db: Session = Depends(get_db)):
    runs = completed_runs(db)
    row = runs[0] if runs else None
    if not row:
        raise HTTPException(404, "no optimization run exists")
    return row.payload


@app.get("/api/optimization/{run_id}")
def optimization_get(run_id: str, db: Session = Depends(get_db)):
    run = db.get(OptimizationRun, run_id)
    if not run:
        raise HTTPException(404, "optimization run not found")
    return run.payload


@app.get("/api/transfers")
def transfers(
    status: str | None = None,
    institution_id: int | None = None,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    rows = db.all(Transfer)
    if role == "BLOOD_BANK":
        if institution_id is not None and institution_id != actor_id:
            raise HTTPException(403, "transfers are scoped to outgoing source transfers")
        rows = [t for t in rows if t.source_id == actor_id]
    elif role == "HOSPITAL":
        if institution_id is not None and institution_id != actor_id:
            raise HTTPException(403, "transfers are scoped to incoming destination transfers")
        rows = [t for t in rows if t.destination_id == actor_id]
    if status:
        rows = [t for t in rows if t.status == status]
    if institution_id is not None:
        rows = [t for t in rows if institution_id in (t.source_id, t.destination_id)]
    return [transfer_json(t) for t in rows]


@app.post("/api/transfers/{transfer_id}/approve")
def transfer_approve(
    transfer_id: int,
    body: ApproveBody,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    settings = db.get(NetworkSettings, "current")
    if settings and settings.shadow_mode:
        raise WorkflowError(
            409,
            "shadow_mode",
            "Shadow mode is on: recommendations are recorded for comparison only",
        )
    t = approve(db, transfer_id, body.settlement.value, role, actor_id)
    return transfer_json(t)


@app.post("/api/transfers/{transfer_id}/reject")
def transfer_reject(
    transfer_id: int,
    body: ReasonBody | None = None,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    return transfer_json(
        stop(db, transfer_id, "reject", body.reason if body else None, role, actor_id)
    )


@app.post("/api/transfers/{transfer_id}/cancel")
def transfer_cancel(
    transfer_id: int,
    body: ReasonBody | None = None,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    return transfer_json(
        stop(db, transfer_id, "cancel", body.reason if body else None, role, actor_id)
    )


@app.post("/api/transfers/{transfer_id}/dispatch")
def transfer_dispatch(
    transfer_id: int,
    body: DispatchBody,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    return transfer_json(
        finish(db, transfer_id, "dispatch", body.checklist.model_dump(), role, actor_id)
    )


@app.post("/api/transfers/{transfer_id}/receive")
def transfer_receive(
    transfer_id: int,
    body: ReceiveBody,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    return transfer_json(
        finish(db, transfer_id, "receive", body.checklist.model_dump(), role, actor_id)
    )


@app.get("/api/ledger")
def ledger(
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    grouped = defaultdict(lambda: {"units_owed_to_from": 0, "fees_inr": 0})
    entries = db.all(LedgerEntry)
    if role != "NETWORK_ADMIN":
        entries = [e for e in entries if actor_id in (e.from_id, e.to_id)]
    for e in entries:
        k = (e.from_id, e.to_id, e.component)
        grouped[k]["units_owed_to_from"] += e.units_owed_to_from
        grouped[k]["fees_inr"] += e.fees_inr
    pairs = [
        {"from_id": a, "to_id": b, "component": c, **v} for (a, b, c), v in sorted(grouped.items())
    ]
    return {"pairs": pairs, "total_fees_inr": sum(e.fees_inr for e in entries)}


@app.get("/api/audit-logs")
def audit_logs(
    entity_type: str | None = None,
    entity_id: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    q = db.query(AuditLog)
    if role != "NETWORK_ADMIN":
        q = q.filter_by(institution_id=actor_id)
    if entity_type:
        q = q.filter_by(entity_type=entity_type)
    if entity_id:
        q = q.filter_by(entity_id=str(entity_id))
    return [
        {
            "id": x.id,
            "actor_role": x.actor_role,
            "institution_id": x.institution_id,
            "action": x.action,
            "entity_type": x.entity_type,
            "entity_id": x.entity_id,
            "timestamp": x.timestamp.isoformat(),
            "metadata": x.metadata_json,
        }
        for x in sorted(q.all(), key=lambda x: x.id, reverse=True)[:limit]
    ]


@app.get("/api/risks")
def risks(
    horizon_hours: int = 72,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    now = datetime.utcnow()
    expiring = []
    eq = db.query(InventoryBatch)
    if role != "NETWORK_ADMIN":
        eq = eq.filter_by(institution_id=actor_id)
    for b in (b for b in eq.all() if b.quantity_available > 0):
        hours = (b.expires_at - now).total_seconds() / 3600
        if 0 <= hours <= 168:
            expiring.append(
                {
                    "batch_id": b.id,
                    "institution_id": b.institution_id,
                    "component": b.component,
                    "blood_group": b.blood_group,
                    "units": b.quantity_available,
                    "hours_to_expiry": round(hours, 2),
                }
            )
    state = current_state(db)
    gaps = []
    for key, demand in state["daily_demand"].items():
        iid, comp, group = key
        if role != "NETWORK_ADMIN" and iid != actor_id:
            continue
        stock = state["stock"].get(key, 0)
        projected = max(0, round(demand * horizon_hours / 24 - stock))
        if projected:
            gaps.append(
                {
                    "institution_id": iid,
                    "component": comp,
                    "blood_group": group,
                    "projected_gap_units": projected,
                    "horizon_hours": horizon_hours,
                }
            )
    return {
        "expiring": expiring,
        "projected_shortages": sorted(gaps, key=lambda x: -x["projected_gap_units"]),
    }


@app.post("/api/disruptions")
def disruption(body: DisruptionCreate, db: Session = Depends(get_db)):
    state = current_state(db)
    prior = completed_runs(db)
    before = prior[0] if prior else None
    if body.type == "BANK_DOWN":
        if body.institution_id not in state["institutions"]:
            raise HTTPException(422, "institution_id is required and must exist")
        state["institutions"][body.institution_id]["operating_status"] = "UNAVAILABLE"
        for pair, route in state["routes"].items():
            if body.institution_id in pair:
                route["allowed"] = False
    elif body.type == "TRAFFIC":
        multiplier = body.traffic_multiplier or 1.5
        for route in state["routes"].values():
            route["eta_minutes"] = round(route["eta_minutes"] * multiplier)
    elif body.type == "ROUTE_BLOCKED":
        if body.from_id is None or body.to_id is None:
            raise HTTPException(422, "from_id and to_id are required")
        for pair, route in state["routes"].items():
            if pair in ((body.from_id, body.to_id), (body.to_id, body.from_id)):
                route["allowed"] = False
                route["reason"] = "route blocked by disruption"
    else:
        raise HTTPException(422, "unsupported disruption type")
    old = (
        [transfer_json(t) for t in db.find(Transfer, run_id=before.id, status="RECOMMENDED")]
        if before
        else []
    )
    after = create_run(
        db,
        OptimizationCreate(
            strategy=Strategy.BLOODMESH, compat_mode=CompatMode.STRICT, time_budget_s=2
        ),
        state,
    )
    audit(db, "NETWORK_ADMIN", None, "DISRUPTION", "disruption", uuid.uuid4(), body.model_dump())
    db.commit()
    new = after["transfers"]
    oldmap = {
        (x["source_id"], x["destination_id"], x["component"], x["blood_group"]): x for x in old
    }
    newmap = {
        (x["source_id"], x["destination_id"], x["component"], x["blood_group"]): x for x in new
    }
    added = []
    removed = []
    changed = []
    for k in sorted(oldmap.keys() - newmap.keys()):
        removed.append(oldmap[k])
    for k in sorted(newmap.keys() - oldmap.keys()):
        added.append(newmap[k])
    for k in sorted(oldmap.keys() & newmap.keys()):
        if oldmap[k]["quantity"] != newmap[k]["quantity"]:
            changed.append({"before": oldmap[k], "after": newmap[k]})
    diff = {
        "added": added,
        "removed": removed,
        "changed": changed,
        "summary": (
            f"{len(added)} added, {len(removed)} removed, "
            f"{len(changed)} changed transfer recommendation(s)."
        ),
    }
    return {"before_run_id": before.id if before else None, "after_run": after, "diff": diff}


@app.post("/api/benchmark/run")
def benchmark_run(body: BenchmarkCreate, db: Session = Depends(get_db)):
    allowed = {
        "NORMAL",
        "MULTI_EMERGENCY",
        "MASS_EXPIRY",
        "BANK_SHUTDOWN",
        "TRAFFIC_CONGESTION",
        "ALL",
    }
    if body.scenario not in allowed:
        raise HTTPException(422, "invalid benchmark scenario")
    state = current_state(db)
    scenarios = (
        ["NORMAL", "MULTI_EMERGENCY", "MASS_EXPIRY", "BANK_SHUTDOWN", "TRAFFIC_CONGESTION"]
        if body.scenario == "ALL"
        else [body.scenario]
    )
    runs = []
    notes = []
    for scenario in scenarios:
        measured = run_benchmark(state, scenario, body.seeds, body.compat_mode, body.horizon_hours)
        runs.extend(measured["scenarios"])
        notes.extend(measured["notes"])
    result = {
        "id": str(uuid.uuid4()),
        "label": "Simulated on synthetic data",
        "seeds": body.seeds,
        "scenarios": runs,
        "notes": list(dict.fromkeys(notes)),
    }
    db.add(BenchmarkResult(id=result["id"], result=result))
    db.commit()
    return result


@app.get("/api/benchmark/{benchmark_id}")
def benchmark_get(benchmark_id: str, db: Session = Depends(get_db)):
    row = db.get(BenchmarkResult, benchmark_id)
    if not row:
        raise HTTPException(404, "benchmark not found")
    return row.result


@app.get("/api/benchmark/{benchmark_id}/csv")
def benchmark_csv(benchmark_id: str, db: Session = Depends(get_db)):
    row = db.get(BenchmarkResult, benchmark_id)
    if not row:
        raise HTTPException(404, "benchmark not found")
    return Response(content=csv_text(row.result), media_type="text/csv; charset=utf-8")


# ---- Donor alerts (deck stage 4: "redistribution or targeted donor alerts") -----------------


@app.get("/api/donor-alerts")
def donor_alerts(
    status: str | None = "OPEN",
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    rows = db.all(DonorAlert)
    if status:
        rows = [a for a in rows if a.status == status]
    if role == "HOSPITAL":
        rows = [a for a in rows if a.institution_id == actor_id]
    elif role == "BLOOD_BANK":
        rows = [
            a
            for a in rows
            if any(s["institution_id"] == actor_id for s in a.details.get("collection_sites", []))
        ]
    return [donor_alert_json(a) for a in sorted(rows, key=lambda a: a.id, reverse=True)]


class DonorAlertUpdate(BaseModel):
    status: str = Field(pattern="^(RESOLVED|CANCELLED)$")
    note: str | None = Field(default=None, max_length=300)


@app.post("/api/donor-alerts/{alert_id}/status")
def donor_alert_update(
    alert_id: int,
    body: DonorAlertUpdate,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    alert = db.get(DonorAlert, alert_id)
    if not alert:
        raise HTTPException(404, "donor alert not found")
    role_guard(role, actor_id, alert.institution_id, ("NETWORK_ADMIN", "HOSPITAL"))
    alert.status = body.status
    audit(
        db,
        role,
        actor_id,
        f"DONOR_ALERT_{body.status}",
        "donor_alert",
        alert.id,
        {"note": body.note},
    )
    db.commit()
    return donor_alert_json(alert)


# ---- Network settings: shared disruptions and shadow mode -----------------------------------


class NetworkSettingsUpdate(BaseModel):
    shadow_mode: bool | None = None
    traffic_multiplier: float | None = Field(default=None, ge=0.5, le=5)
    blocked_routes: list[tuple[int, int]] | None = None


def settings_json(row):
    return {
        "shadow_mode": row.shadow_mode,
        "traffic_multiplier": row.traffic_multiplier,
        "blocked_routes": [
            [int(a), int(b)] for a, _, b in (x.partition("-") for x in row.blocked_routes)
        ],
        "storage_backend": get_store().backend,
    }


@app.get("/api/network/settings")
def network_settings_get(
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    return settings_json(db.get(NetworkSettings, "current") or NetworkSettings())


@app.put("/api/network/settings")
def network_settings_put(body: NetworkSettingsUpdate, db: Session = Depends(get_db)):
    row = db.get(NetworkSettings, "current")
    if row is None:
        row = NetworkSettings(id="current")
        db.add(row)
    if body.shadow_mode is not None:
        row.shadow_mode = body.shadow_mode
    if body.traffic_multiplier is not None:
        row.traffic_multiplier = body.traffic_multiplier
    if body.blocked_routes is not None:
        row.blocked_routes = [f"{a}-{b}" for a, b in body.blocked_routes]
    audit(
        db,
        "NETWORK_ADMIN",
        None,
        "NETWORK_SETTINGS",
        "network_settings",
        "current",
        body.model_dump(exclude_none=True),
    )
    db.commit()
    return settings_json(row)


# ---- Inventory feed connector (deck roadmap step 3: hospital & bank inventory feeds) ---------


class FeedRecord(BaseModel):
    external_ref: str = Field(min_length=1, max_length=80)
    component: Component
    blood_group: BloodGroup
    quantity: int = Field(ge=0, le=500)
    collected_at: datetime
    expires_at: datetime | None = None
    screening_status: ScreeningStatus = ScreeningStatus.CLEARED
    phenotype_tags: list[str] = Field(default_factory=list)


class InventoryFeed(BaseModel):
    institution_id: int
    records: list[dict] | None = None
    csv: str | None = Field(default=None, max_length=200_000)


def _feed_rows(body: InventoryFeed) -> list[dict]:
    if body.csv:
        import csv
        import io

        rows = []
        for row in csv.DictReader(io.StringIO(body.csv.strip())):
            row = {k.strip(): (v or "").strip() for k, v in row.items() if k}
            if row.get("phenotype_tags"):
                row["phenotype_tags"] = [
                    t for t in row["phenotype_tags"].replace(";", ",").split(",") if t
                ]
            else:
                row.pop("phenotype_tags", None)
            if not row.get("expires_at"):
                row.pop("expires_at", None)
            if not row.get("screening_status"):
                row.pop("screening_status", None)
            rows.append(row)
        return rows
    return list(body.records or [])


@app.post("/api/connectors/inventory-feed")
def inventory_feed(
    body: InventoryFeed,
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    """Idempotent stock sync: rows are matched on (institution, external_ref)."""
    validate_actor(db, role, actor_id)
    inst = db.get(Institution, body.institution_id)
    if not inst:
        raise HTTPException(404, "institution not found")
    role_guard(role, actor_id, inst.id, ("NETWORK_ADMIN", "BLOOD_BANK", "HOSPITAL"))
    existing = {
        b.external_ref: b for b in db.find(InventoryBatch, institution_id=inst.id) if b.external_ref
    }
    created = updated = 0
    rejected = []
    for idx, raw in enumerate(_feed_rows(body), start=1):
        try:
            rec = FeedRecord.model_validate(raw)
        except Exception as exc:  # pydantic ValidationError -> per-row report
            rejected.append(
                {
                    "row": idx,
                    "external_ref": raw.get("external_ref"),
                    "error": str(exc).splitlines()[0],
                }
            )
            continue
        collected = naive(rec.collected_at)
        expiry = (
            naive(rec.expires_at)
            if rec.expires_at
            else collected + timedelta(hours=COMPONENT_CONFIG[rec.component].shelf_life_hours)
        )
        if expiry <= collected:
            rejected.append(
                {"row": idx, "external_ref": rec.external_ref, "error": "expiry before collection"}
            )
            continue
        row = existing.get(rec.external_ref)
        if row is None:
            row = InventoryBatch(
                institution_id=inst.id,
                external_ref=rec.external_ref,
                quantity_reserved=0,
            )
            db.add(row)
            existing[rec.external_ref] = row
            created += 1
        else:
            if rec.quantity < row.quantity_reserved:
                rejected.append(
                    {
                        "row": idx,
                        "external_ref": rec.external_ref,
                        "error": "quantity below units reserved for approved transfers",
                    }
                )
                continue
            updated += 1
        row.component = rec.component.value
        row.blood_group = rec.blood_group.value
        row.phenotype_tags = rec.phenotype_tags
        row.quantity_total = rec.quantity
        row.quantity_available = rec.quantity - row.quantity_reserved
        row.collected_at = collected
        row.expires_at = expiry
        row.screening_status = rec.screening_status.value
    audit(
        db,
        role,
        actor_id,
        "INVENTORY_FEED",
        "institution",
        inst.id,
        {"created": created, "updated": updated, "rejected": len(rejected)},
    )
    db.commit()
    return {"institution_id": inst.id, "created": created, "updated": updated, "rejected": rejected}


# ---- Demand forecast (deck stage 2: weighted moving average) --------------------------------


@app.get("/api/forecast")
def forecast(
    component: Component = Component.RBC,
    blood_group: BloodGroup = BloodGroup.A_POS,
    institution_id: int | None = None,
    horizon_days: int = Query(default=7, ge=1, le=30),
    db: Session = Depends(get_db),
    role: str = Header(alias="X-Role"),
    actor_id: int = Header(alias="X-Institution-Id"),
):
    validate_actor(db, role, actor_id)
    if role != "NETWORK_ADMIN":
        if institution_id is not None and institution_id != actor_id:
            raise HTTPException(403, "forecasts are scoped to the current institution")
        institution_id = actor_id
    series = [
        s
        for s in db.find(
            ConsumptionSeries, component=component.value, blood_group=blood_group.value
        )
        if institution_id is None or s.institution_id == institution_id
    ]
    if not series:
        raise HTTPException(404, "no demand history for this selection")
    length = min(len(s.units) for s in series)
    units = [sum(s.units[-length:][i] for s in series) for i in range(length)]
    start = min(s.start_day for s in series)
    now = datetime.utcnow()
    scope = {s.institution_id for s in series}
    expiring = []
    stock = 0
    for b in db.find(InventoryBatch, component=component.value, blood_group=blood_group.value):
        if b.institution_id not in scope or b.screening_status != "CLEARED" or b.expires_at <= now:
            continue
        stock += b.quantity_available
        expiring.append(((b.expires_at - now).total_seconds() / 3600, b.quantity_available))
    out = forecast_series(units, start, stock, expiring, horizon_days)
    out.update(
        {
            "institution_id": institution_id,
            "component": component.value,
            "blood_group": blood_group.value,
            "scope": "institution" if institution_id is not None else "network",
            "data_label": "synthetic",
        }
    )
    return out


# ---- Digital twin (deck slide 7) and KPI evaluation (deck slide 8) --------------------------


class TwinCreate(BaseModel):
    scenario: str = "NORMAL"
    seeds: int = Field(default=2, ge=1, le=5)
    horizon_hours: int = Field(default=72, ge=12, le=168)
    replan_hours: int = Field(default=6, ge=1, le=24)
    compat_mode: CompatMode = CompatMode.COMPATIBLE
    strategies: list[Strategy] | None = None


@app.get("/api/simulation/scenarios")
def twin_scenarios():
    return [{"id": k, "description": v} for k, v in TWIN_SCENARIOS.items()]


@app.post("/api/simulation/twin")
def twin_run(body: TwinCreate, db: Session = Depends(get_db)):
    if body.scenario not in TWIN_SCENARIOS:
        raise HTTPException(422, "invalid twin scenario")
    state = current_state(db)
    result = run_twin(
        state,
        body.scenario,
        body.strategies,
        body.seeds,
        body.horizon_hours,
        body.replan_hours,
        body.compat_mode,
    )
    result["id"] = str(uuid.uuid4())
    result["kind"] = "digital_twin"
    db.add(BenchmarkResult(id=result["id"], result=result))
    audit(
        db,
        "NETWORK_ADMIN",
        None,
        "DIGITAL_TWIN_RUN",
        "simulation",
        result["id"],
        {"scenario": body.scenario, "seeds": body.seeds},
    )
    db.commit()
    return result


@app.get("/api/simulation/twin/{run_id}")
def twin_get(run_id: str, db: Session = Depends(get_db)):
    row = db.get(BenchmarkResult, run_id)
    if not row or row.result.get("kind") != "digital_twin":
        raise HTTPException(404, "simulation run not found")
    return row.result
