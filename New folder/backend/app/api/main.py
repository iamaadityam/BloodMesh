from collections import Counter
from copy import deepcopy

from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from sqlalchemy import JSON, Column, Integer, MetaData, Table, create_engine
from starlette.exceptions import HTTPException

from ..config import CONFIG, active, iso, now
from ..models.state import batch, engine, request, seed, transaction
from ..optimization.feasibility import prepare, usable
from ..routing.providers import provider
from ..schemas import inputs as m
from ..services.workflow import (
    expire,
    get,
    ledger,
    log,
    public_run,
    require,
    run,
    transition,
)
from ..simulation.bench import benchmark, export
from .offline import docs

app = FastAPI(
    docs_url=None,
    redoc_url=None,
    title="BloodMesh • Synthetic inventory",
    description="Demo role switching, not real auth. Qualified staff decide compatibility, crossmatch and clinical use.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Data-Source"],
)


@app.middleware("http")
async def synthetic(req, call_next):
    res = await call_next(req)
    res.headers["X-Data-Source"] = "Synthetic demo inventory"
    return res


@app.exception_handler(HTTPException)
@app.exception_handler(RequestValidationError)
async def error(req, exc):
    code = getattr(exc, "status_code", 422)
    return JSONResponse(
        {
            "error": dict(
                code=str(code),
                message=getattr(exc, "detail", "Validation failed"),
                details=[dict(loc=e["loc"], msg=e["msg"]) for e in exc.errors()]
                if code == 422 and hasattr(exc, "errors")
                else None,
            )
        },
        status_code=code,
    )


ADMIN = "NETWORK_ADMIN"
BANK = "BLOOD_BANK"
HOSP = "HOSPITAL"


def auth(
    req: Request,
    x_role: str | None = Header(None),
    x_institution_id: str | None = Header(None),
):
    i = (
        int(x_institution_id)
        if x_institution_id
        and x_institution_id.isascii()
        and x_institution_id.isdigit()
        and len(x_institution_id) < 9
        else None
    )
    require(
        x_role in (ADMIN, BANK, HOSP)
        and (x_institution_id is None or i in range(1, 16)),
        "Invalid demo identity",
        403,
    )
    if x_role != ADMIN:
        with transaction(False) as s:
            require(
                any(v["id"] == i and v["type"] == x_role for v in s["i"]),
                "Institution mismatch",
                403,
            )
    return x_role, i


def allow(user, role=None, i=None):
    require(
        user[0] == ADMIN or (user[0] == role and (i is None or i == user[1])),
        "Forbidden",
        403,
    )


def admin(user=Depends(auth)):
    allow(user)
    return user


def read():
    with transaction(False) as s:
        count = len(s["logs"])
        expire(s, now())
    if count != len(s["logs"]):
        with transaction() as s:
            expire(s, now())
    yield s


def write():
    with transaction() as s:
        expire(s, now())
        yield s


R = Depends(read)
W = Depends(write)
U = Depends(auth)
A = Depends(admin)
with transaction():
    pass


def view(b, t):
    h = round(b["expires_at"] - t, 3)
    return dict(
        b,
        collected_at=iso(b["collected_at"]),
        expires_at=iso(b["expires_at"]),
        hours_to_expiry=h,
        at_risk=0 < h <= 48,
    )


def demand(r):
    return dict(r, required_by=iso(r["required_by"]))


@app.get("/api/health")
def health(user=U):
    return dict(status="ok", routing_source=provider.source, demo_mode=True)


@app.post("/api/demo/reset")
def reset(body: m.Reset, user=A, s=W):
    old = s["logs"]
    v = s["version"]
    s.clear()
    s.update(seed(body.seed))
    s.update(logs=old, version=v)
    log(s, user, "RESET", "demo", 0, seed=body.seed)
    return dict(
        seed=body.seed,
        institutions=len(s["i"]),
        batches=len(s["b"]),
        requests=len(s["r"]),
    )


def info(s, a, p):
    i = a["id"]
    q = sum(
        b["quantity_available"] + b["quantity_reserved"]
        for b in s["b"]
        if b["institution_id"] == i
    )
    f = sum(v for k, v in p["cap"].items() if k.startswith(f"{i}/")) if active(a) else 0
    n = sum(r["quantity_outstanding"] for r in s["r"] if r["institution_id"] == i)
    return dict(
        **{
            k: a[k]
            for k in [
                "id",
                "type",
                "lat",
                "lng",
                "name",
                "licence_valid",
                "operating_status",
            ]
        },
        total_units=q,
        transferable_units=f,
        open_demand_units=n,
        status_summary="UNAVAILABLE"
        if not active(a)
        else "SHORTAGE"
        if n
        else "SURPLUS"
        if f >= 30
        else "AT_RISK"
        if f < 10
        else "BALANCED",
    )


@app.get("/api/institutions")
def institutions(user=U, s=R):
    p = prepare(s, now(), {})
    return [info(s, a, p) for a in s["i"] if user[0] == ADMIN or a["id"] == user[1]]


@app.get("/api/institutions/{id}")
def institution(id: int, user=U, s=R):
    allow(user, user[0], id)
    t = now()
    return dict(
        info(s, get(s["i"], id), prepare(s, t, {})),
        inventory=[view(b, t) for b in s["b"] if b["institution_id"] == id],
        requests=[demand(r) for r in s["r"] if r["institution_id"] == id],
        reserves=[v for v in s["policy"].values() if v["institution_id"] == id],
    )


@app.get("/api/dashboard")
def dashboard(user=U, s=R):
    rows = institutions(user, s)
    ids = {v["id"] for v in rows}
    t = now()
    g = Counter()
    near = 0
    for b in s["b"]:
        if b["institution_id"] in ids:
            g[b["blood_group"], b["component"]] += (
                b["quantity_available"] + b["quantity_reserved"]
            )
            if usable(b, t) and b["expires_at"] <= t + 48:
                near += b["quantity_available"]
    return dict(
        total_units=sum(g.values()),
        transferable_units=sum(a["transferable_units"] for a in rows),
        near_expiry_units=near,
        unmet_units=sum(a["open_demand_units"] for a in rows),
        critical_open_requests=sum(
            r["institution_id"] in ids
            and r["urgency"] == "CRITICAL"
            and r["quantity_outstanding"] > 0
            for r in s["r"]
        ),
        pending_transfers=sum(
            z["status"] in ("RECOMMENDED", "APPROVED", "DISPATCHED")
            and bool(ids & {z["source_id"], z["destination_id"]})
            for z in s["transfers"]
        ),
        units_by_group=[
            dict(blood_group=k, component=c, units=v) for (k, c), v in g.items()
        ],
        alerts=[
            dict(
                severity="INFO",
                text=f"Synthetic inventory. {near} cleared available units expire within 48 hours.",
            )
        ],
    )


@app.get("/api/inventory")
def inventory(
    institution_id: int | None = None,
    component: m.Component | None = None,
    blood_group: m.Group | None = None,
    screening_status: m.Screen | None = None,
    expiring_within_hours: float | None = None,
    user=U,
    s=R,
):
    allow(user, BANK, institution_id)
    t = now()
    return [
        view(b, t)
        for b in s["b"]
        if all(
            v is None or b[k] == v
            for k, v in dict(
                institution_id=institution_id if user[0] == ADMIN else user[1],
                component=component,
                blood_group=blood_group,
                screening_status=screening_status,
            ).items()
        )
        and (
            expiring_within_hours is None
            or 0 < b["expires_at"] - t <= expiring_within_hours
        )
    ]


@app.post("/api/inventory")
def add(body: m.Inventory, user=U, s=W):
    x = body
    allow(user, BANK, x.institution_id)
    get(s["i"], x.institution_id)
    t = x.collected_at.timestamp() / 3600
    end = t + CONFIG[x.component]["days"] * 24
    e = x.expires_at.timestamp() / 3600 if x.expires_at else end
    require(t <= now() and t < e <= end, "Invalid dates", 422)
    b = batch(
        s,
        x.institution_id,
        x.component,
        x.blood_group,
        x.quantity,
        t,
        e,
        x.phenotype_tags,
        x.screening_status,
    )
    log(
        s,
        user,
        "ADD",
        "batch",
        b["id"],
        **x.model_dump(mode="json", exclude={"institution_id"}),
    )
    return view(b, now())


@app.patch("/api/inventory/{id}")
def edit(id: int, body: m.Patch, user=U, s=W):
    allow(user, BANK)
    b = get(s["b"], id)
    allow(user, BANK, b["institution_id"])
    changes = body.model_dump(exclude_none=True)
    require(changes, "Empty edit", 422)
    if body.quantity_available is not None:
        require(body.quantity_available + b["quantity_reserved"] <= b["quantity_total"])
    b.update(changes)
    log(s, user, "EDIT", "batch", id, **changes)
    return view(b, now())


@app.get("/api/requests")
def requests(
    institution_id: int | None = None,
    urgency: m.Urgency | None = None,
    status: str | None = None,
    user=U,
    s=R,
):
    allow(user, HOSP, institution_id)
    return [
        demand(r)
        for r in s["r"]
        if all(
            v is None or r[k] == v
            for k, v in dict(
                institution_id=institution_id if user[0] == ADMIN else user[1],
                urgency=urgency,
                status=status,
            ).items()
        )
    ]


@app.post("/api/requests")
def create(body: m.Demand, user=U, s=W):
    x = body
    allow(user, HOSP, x.institution_id)
    get(s["i"], x.institution_id)
    d = x.required_by.timestamp() / 3600
    require(d > now(), "Past deadline", 422)
    r = request(
        s,
        x.institution_id,
        x.component,
        x.blood_group,
        x.quantity,
        x.urgency,
        d,
        x.required_phenotype_tags,
        x.is_sos,
    )
    log(s, user, "CREATE", "request", r["id"])
    if not x.is_sos:
        return demand(r)
    result = run(s, user, m.Run())
    if user[0] != ADMIN:
        result = deepcopy(result)
        result["transfers"] = [
            z for z in result["transfers"] if z["destination_id"] == user[1]
        ]
        result["unmet"] = [v for v in result["unmet"] if v["institution_id"] == user[1]]
        for z in result["transfers"]:
            z["alternatives_rejected"] = []
        needs = prepare(s, now(), {})["r"].values()
        for u, v in result["totals"]["by_urgency"].items():
            requested = sum(
                row["need"]
                for row in needs
                if row["institution_id"] == user[1] and row["urgency"] == u
            )
            missing = sum(a["quantity"] for a in result["unmet"] if a["urgency"] == u)
            v.update(fulfilled=requested - missing, requested=requested)
        f = sum(v["fulfilled"] for v in result["totals"]["by_urgency"].values())
        n = sum(a["quantity"] for a in result["unmet"])
        result["totals"].update(requested=f + n, fulfilled=f, unmet=n)
    return dict(request=demand(r), run=result)


@app.post("/api/optimization/run")
def optimize(body: m.Run, user=A, s=W):
    return run(s, user, body)


@app.get("/api/optimization")
def history(limit: int = Query(10, ge=1), user=A, s=R):
    return [
        {
            k: v[k]
            for k in (
                "id",
                "created_at",
                "strategy",
                "compat_mode",
                "solver_status",
                "runtime_ms",
                "totals",
            )
        }
        for v in s["runs"][::-1][:limit]
    ]


@app.get("/api/optimization/latest")
def latest(user=A, s=R):
    require(s["runs"], "No runs", 404)
    return public_run(s["runs"][-1])


@app.get("/api/optimization/{id}")
def result(id: int, user=A, s=R):
    return public_run(get(s["runs"], id))


@app.post("/api/disruptions")
def disrupt(body: m.Disruption, user=A, s=W):
    before = next((r for r in reversed(s["runs"]) if not r["preview"]), None) or run(
        s, user, m.Run()
    )
    copy = deepcopy(s)
    if body.type == "BANK_DOWN":
        require(body.institution_id, "Missing institution", 422)
        get(copy["i"], body.institution_id)["operating_status"] = "UNAVAILABLE"
    elif body.type == "TRAFFIC":
        require(body.traffic_multiplier, "Missing multiplier", 422)
        copy["traffic"] = body.traffic_multiplier
    else:
        require(body.from_id and body.to_id, "Missing endpoints", 422)
        for i in [body.from_id, body.to_id]:
            get(copy["i"], i)
        copy["blocked"].append([body.from_id, body.to_id])
    after = run(
        s,
        user,
        m.Run(strategy=before["strategy"], compat_mode=before["compat_mode"]),
        copy,
    )

    def index(r):
        return {
            (z["batch_ids"][0], z["request_ids"][0]): z
            for z in r["transfers"]
            if get(s["transfers"], z["id"])["status"] == "RECOMMENDED"
        }

    a, b = index(before), index(after)
    added = [b[k] for k in sorted(b.keys() - a.keys())]
    removed = [a[k] for k in sorted(a.keys() - b.keys())]
    changed = [
        dict(before=a[k], after=b[k])
        for k in sorted(a.keys() & b.keys())
        if any(a[k][f] != b[k][f] for f in ("quantity", "eta_minutes", "distance_km"))
    ]
    log(s, user, "DISRUPTION", "run", after["id"], params=body.model_dump())
    return dict(
        before_run_id=before["id"],
        after_run=after,
        diff=dict(
            added=added,
            removed=removed,
            changed=changed,
            summary=f"Preview: {len(added)} added, {len(removed)} removed, {len(changed)} changed.",
        ),
    )


@app.get("/api/transfers")
def transfers(
    status: str | None = None, institution_id: int | None = None, user=U, s=R
):
    allow(user, user[0], institution_id)
    return [
        z if user[0] == ADMIN else dict(z, alternatives_rejected=[])
        for z in s["transfers"]
        if (status is None or status == z["status"])
        and (
            institution_id is None
            or institution_id in (z["source_id"], z["destination_id"])
        )
        and (
            user[0] == ADMIN
            or z["source_id" if user[0] == BANK else "destination_id"] == user[1]
        )
    ]


def move(id, body, user, s, action):
    z = get(s["transfers"], id)
    if action == "receive":
        allow(user, HOSP, z["destination_id"])
    else:
        allow(user, BANK, z["source_id"])
    result = transition(s, user, z, action, body)
    return result if user[0] == ADMIN else dict(result, alternatives_rejected=[])


@app.post("/api/transfers/{id}/approve")
def approve(id: int, body: m.Approve, user=U, s=W):
    return move(id, body, user, s, "approve")


@app.post("/api/transfers/{id}/dispatch")
def dispatch(id: int, body: m.Dispatch, user=U, s=W):
    return move(id, body, user, s, "dispatch")


@app.post("/api/transfers/{id}/receive")
def receive(id: int, body: m.Receive, user=U, s=W):
    return move(id, body, user, s, "receive")


@app.post("/api/transfers/{id}/cancel")
def cancel(id: int, body: m.Reason, user=U, s=W):
    return move(id, body, user, s, "cancel")


@app.post("/api/transfers/{id}/reject")
def reject(id: int, body: m.Reason, user=U, s=W):
    return move(id, body, user, s, "reject")


@app.get("/api/ledger")
def balances(user=A, s=R):
    return ledger(s)


@app.get("/api/audit-logs")
def logs(
    entity_type: str | None = None,
    entity_id: int | None = None,
    limit: int = Query(100, ge=1),
    user=A,
    s=R,
):
    return [
        v
        for v in reversed(s["logs"])
        if (entity_type is None or v["entity_type"] == entity_type)
        and (entity_id is None or v["entity_id"] == entity_id)
    ][:limit]


@app.get("/api/risks")
def risks(user=U, s=R):
    from ..forecasting.predict import risks

    return risks(s, now(), None if user[0] == ADMIN else user[1])


# Keep measured reports outside the operational data file.
report_engine = create_engine(
    engine.url.set(database=(engine.url.database or "bloodmesh") + ".reports")
)
benchmeta = MetaData()
reports = Table(
    "reports", benchmeta, Column("id", Integer, primary_key=True), Column("body", JSON)
)
benchmeta.create_all(report_engine)


@app.post("/api/benchmark/run")
def measure(body: m.Benchmark, user=A):
    result = benchmark(body)
    with report_engine.begin() as db:
        result["id"] = db.execute(
            reports.insert().values(body=result)
        ).inserted_primary_key[0]
    return result


@app.get("/api/benchmark/{id}")
def report(id: int, user=A):
    with report_engine.connect() as db:
        row = db.scalar(
            reports.select().with_only_columns(reports.c.body).where(reports.c.id == id)
        )
    require(row, "No report", 404)
    return dict(row, id=id)


@app.get("/api/benchmark/{id}/csv")
def csv_report(id: int, user=A):
    return Response(export(report(id, user)), media_type="text/csv")


@app.get("/docs", include_in_schema=False)
def documentation():
    return docs(app)
