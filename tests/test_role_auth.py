import uuid
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.db import Base
from backend.app.models.entities import (
    BloodRequest,
    Institution,
    InventoryBatch,
    OptimizationRun,
    ReservePolicy,
    Transfer,
)


def seed_api_db(Session):
    db = Session()
    now = datetime.utcnow()
    for iid, name, kind in [
        (1, "Fictional Bank One", "BLOOD_BANK"),
        (2, "Fictional Hospital Two", "HOSPITAL"),
        (3, "Fictional Bank Three", "BLOOD_BANK"),
        (4, "Fictional Hospital Four", "HOSPITAL"),
    ]:
        db.add(
            Institution(
                id=iid,
                name=name,
                type=kind,
                lat=28.6 + iid / 100,
                lng=77.2,
                operating_status="OPERATIONAL",
                licence_valid=True,
                transport_available=True,
            )
        )
    db.flush()
    batch = InventoryBatch(
        institution_id=1,
        component="RBC",
        blood_group="A+",
        phenotype_tags=[],
        quantity_total=12,
        quantity_available=12,
        quantity_reserved=0,
        collected_at=now - timedelta(days=1),
        expires_at=now + timedelta(days=20),
        screening_status="CLEARED",
    )
    req = BloodRequest(
        institution_id=2,
        component="RBC",
        blood_group="A+",
        required_phenotype_tags=[],
        quantity_requested=2,
        quantity_fulfilled=0,
        urgency="URGENT",
        required_by=now + timedelta(hours=12),
        status="OPEN",
        is_sos=False,
    )
    db.add_all(
        [
            batch,
            req,
            ReservePolicy(
                institution_id=1,
                component="RBC",
                blood_group="A+",
                minimum_reserve=1,
                safety_buffer=0,
            ),
        ]
    )
    db.flush()
    run_id = str(uuid.uuid4())
    db.add(
        OptimizationRun(
            id=run_id,
            strategy="BLOODMESH",
            compat_mode="STRICT",
            solver_status="OPTIMAL",
            runtime_ms=1,
            input_snapshot_version=1,
            routing_source="demo_estimate",
            payload={},
        )
    )
    db.flush()
    transfers = []
    for tid, dest in [(1, 2), (2, 4), (3, 2)]:
        t = Transfer(
            id=tid,
            run_id=run_id,
            status="RECOMMENDED",
            source_id=1,
            destination_id=dest,
            component="RBC",
            blood_group="A+",
            quantity=1,
            batch_ids=[batch.id],
            request_ids=[req.id],
            allocation=[{"batch_id": batch.id, "request_id": req.id, "quantity": 1}],
            distance_km=10,
            eta_minutes=10,
            planned_dispatch_at=now,
            expected_arrival_at=now + timedelta(minutes=10),
            expiry_margin_hours=470,
            transport_cost_inr=200,
            processing_fee_inr=120,
            settlement=None,
            substitution=False,
            requires_clinical_approval=False,
            explanation="test",
            checks=[],
            alternatives_rejected=[],
        )
        db.add(t)
        transfers.append(t)
    db.commit()
    ids = {"batch": batch.id, "request": req.id, "run": run_id}
    db.close()
    return ids


@pytest.fixture
def api():
    from backend.app import main

    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, expire_on_commit=False)
    ids = seed_api_db(Session)
    old_startup = list(main.app.router.on_startup)
    main.app.router.on_startup.clear()

    def override_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    main.app.dependency_overrides[main.get_db] = override_db
    main.app.state.blocked_routes = set()
    main.app.state.traffic_multiplier = 1.0
    with TestClient(main.app) as client:
        yield client, main, ids
    main.app.dependency_overrides.clear()
    main.app.router.on_startup[:] = old_startup
    engine.dispose()


def h(role, iid):
    return {"X-Role": role, "X-Institution-Id": str(iid)}


def test_headers_are_required_and_invalid_role_is_forbidden(api):
    client, _, _ = api
    assert client.get("/api/health").status_code == 403
    assert (
        client.get("/api/health", headers={"X-Role": "ROOT", "X-Institution-Id": "1"}).status_code
        == 403
    )
    assert (
        client.get(
            "/api/health", headers={"X-Role": "HOSPITAL", "X-Institution-Id": "x"}
        ).status_code
        == 403
    )
    assert client.get("/api/requests", headers=h("HOSPITAL", 1)).status_code == 403
    ok = client.get("/api/health", headers=h("HOSPITAL", 2))
    assert ok.status_code == 200 and ok.headers["x-data-classification"] == "synthetic"


def test_hospital_reads_and_creates_only_own_requests(api):
    client, _, ids = api
    own = client.get("/api/requests", headers=h("HOSPITAL", 2))
    assert own.status_code == 200 and [r["institution_id"] for r in own.json()] == [2]
    assert client.get("/api/requests?institution_id=4", headers=h("HOSPITAL", 2)).status_code == 403
    payload = {
        "institution_id": 2,
        "component": "RBC",
        "blood_group": "A+",
        "quantity": 1,
        "urgency": "URGENT",
        "required_by": (datetime.utcnow() + timedelta(hours=6)).isoformat(),
    }
    created = client.post("/api/requests", json=payload, headers=h("HOSPITAL", 2))
    assert (
        created.status_code == 200
        and created.json()["institution_id"] == 2
        and "run" not in created.json()
    )
    payload["institution_id"] = 4
    assert client.post("/api/requests", json=payload, headers=h("HOSPITAL", 2)).status_code == 403
    payload["institution_id"] = 2
    payload["is_sos"] = True
    sos = client.post("/api/requests", json=payload, headers=h("HOSPITAL", 2))
    assert (
        sos.status_code == 200 and set(sos.json()) == {"request", "run"} and sos.json()["run"]["id"]
    )
    result = sos.json()
    assert result["request"]["is_sos"] is True
    assert result["request"]["institution_id"] == 2
    assert set(result["run"]) == {"id", "transfers"}
    assert all(t["destination_id"] == 2 for t in result["run"]["transfers"])


def test_hospital_inventory_and_transfer_visibility_are_scoped(api):
    client, _, _ = api
    assert client.get("/api/inventory", headers=h("HOSPITAL", 2)).json() == []
    assert (
        client.post(
            "/api/inventory",
            json={
                "institution_id": 2,
                "component": "RBC",
                "blood_group": "A+",
                "quantity": 1,
                "collected_at": datetime.utcnow().isoformat(),
            },
            headers=h("HOSPITAL", 2),
        ).status_code
        == 403
    )
    assert (
        client.get("/api/inventory?institution_id=1", headers=h("HOSPITAL", 2)).status_code == 403
    )
    assert client.get("/api/transfers", headers=h("HOSPITAL", 2)).json()[0]["destination_id"] == 2
    assert (
        client.get("/api/transfers?institution_id=1", headers=h("HOSPITAL", 2)).status_code == 403
    )
    assert [x["id"] for x in client.get("/api/institutions", headers=h("HOSPITAL", 2)).json()] == [
        2
    ]
    assert client.get("/api/institutions/1", headers=h("HOSPITAL", 2)).status_code == 403


def test_blood_bank_manages_only_own_inventory_and_outgoing_transfers(api):
    client, _, _ = api
    now = datetime.utcnow()
    payload = {
        "institution_id": 1,
        "component": "RBC",
        "blood_group": "A+",
        "quantity": 2,
        "collected_at": (now - timedelta(days=1)).isoformat(),
    }
    created = client.post("/api/inventory", json=payload, headers=h("BLOOD_BANK", 1))
    assert created.status_code == 200
    patched = client.patch(
        f"/api/inventory/{created.json()['id']}",
        json={"quantity_available": 1},
        headers=h("BLOOD_BANK", 1),
    )
    assert patched.status_code == 200 and patched.json()["quantity_available"] == 1
    payload["institution_id"] = 2
    assert (
        client.post("/api/inventory", json=payload, headers=h("BLOOD_BANK", 1)).status_code == 403
    )
    assert (
        client.get("/api/inventory?institution_id=2", headers=h("BLOOD_BANK", 1)).status_code == 403
    )
    assert client.get("/api/transfers", headers=h("BLOOD_BANK", 3)).json() == []
    assert (
        client.get("/api/transfers?institution_id=2", headers=h("BLOOD_BANK", 1)).status_code == 403
    )


def test_blood_bank_transfer_actions_and_hospital_receipt_scope(api):
    client, _, ids = api
    assert (
        client.post(
            "/api/transfers/1/approve", json={"settlement": "FEE"}, headers=h("BLOOD_BANK", 3)
        ).status_code
        == 403
    )
    approved = client.post(
        "/api/transfers/1/approve", json={"settlement": "FEE"}, headers=h("BLOOD_BANK", 1)
    )
    assert approved.status_code == 200 and approved.json()["status"] == "APPROVED"
    assert (
        client.post(
            "/api/transfers/1/dispatch",
            json={"checklist": {"cold_chain_ok": True, "packaging_ok": True, "documents_ok": True}},
            headers=h("BLOOD_BANK", 3),
        ).status_code
        == 403
    )
    dispatched = client.post(
        "/api/transfers/1/dispatch",
        json={"checklist": {"cold_chain_ok": True, "packaging_ok": True, "documents_ok": True}},
        headers=h("BLOOD_BANK", 1),
    )
    assert dispatched.status_code == 200
    assert (
        client.post(
            "/api/transfers/1/receive",
            json={
                "checklist": {"visual_inspection_ok": True, "temp_ok": True, "documents_ok": True}
            },
            headers=h("HOSPITAL", 4),
        ).status_code
        == 403
    )
    received = client.post(
        "/api/transfers/1/receive",
        json={"checklist": {"visual_inspection_ok": True, "temp_ok": True, "documents_ok": True}},
        headers=h("HOSPITAL", 2),
    )
    assert received.status_code == 200 and received.json()["status"] == "RECEIVED"
    assert (
        client.post("/api/transfers/2/cancel", json={}, headers=h("BLOOD_BANK", 3)).status_code
        == 403
    )
    assert (
        client.post("/api/transfers/2/cancel", json={}, headers=h("BLOOD_BANK", 1)).status_code
        == 200
    )
    assert (
        client.post(
            "/api/transfers/3/reject", json={"reason": "not required"}, headers=h("BLOOD_BANK", 1)
        ).status_code
        == 200
    )


def test_network_admin_only_routes_and_new_optimization_lookups(api, monkeypatch):
    client, main, _ = api
    assert main.BenchmarkCreate().seeds == 10
    with pytest.raises(ValidationError):
        main.BenchmarkCreate(seeds=51)
    for path, body in [
        ("/api/optimization/run", {}),
        ("/api/disruptions", {}),
        ("/api/benchmark/run", {}),
        ("/api/demo/reset", {}),
    ]:
        assert client.post(path, json=body, headers=h("HOSPITAL", 2)).status_code == 403
    assert client.get("/api/optimization/latest", headers=h("NETWORK_ADMIN", 0)).status_code == 404
    run = client.post(
        "/api/optimization/run",
        json={"strategy": "BLOODMESH", "compat_mode": "STRICT", "time_budget_s": 1},
        headers=h("NETWORK_ADMIN", 0),
    )
    assert run.status_code == 200
    assert (
        client.get("/api/optimization/latest", headers=h("NETWORK_ADMIN", 0)).json()["id"]
        == run.json()["id"]
    )
    history = client.get("/api/optimization?limit=10", headers=h("NETWORK_ADMIN", 0))
    assert history.status_code == 200 and history.json()[0]["id"] == run.json()["id"]
    detail = client.get("/api/institutions/1", headers=h("NETWORK_ADMIN", 0))
    assert detail.status_code == 200
    policy = detail.json()["reserves"][0]
    assert set(policy) == {
        "institution_id",
        "component",
        "blood_group",
        "minimum_reserve",
        "safety_buffer",
    }
    disruption = client.post(
        "/api/disruptions",
        json={"type": "ROUTE_BLOCKED", "from_id": 1, "to_id": 2},
        headers=h("NETWORK_ADMIN", 0),
    )
    assert disruption.status_code == 200 and disruption.json()["after_run"]["id"]
    benchmark = client.post(
        "/api/benchmark/run", json={"scenario": "NORMAL", "seeds": 1}, headers=h("NETWORK_ADMIN", 0)
    )
    assert benchmark.status_code == 200 and benchmark.json()["seeds"] == 1
    monkeypatch.setattr(
        main,
        "reset_seed",
        lambda seed: {"seed": seed, "institutions": 15, "batches": 1000, "requests": 8},
    )
    reset = client.post("/api/demo/reset", json={"seed": 7}, headers=h("NETWORK_ADMIN", 0))
    assert reset.status_code == 200 and reset.json() == {
        "seed": 7,
        "institutions": 15,
        "batches": 1000,
        "requests": 8,
    }


def test_wrong_roles_cannot_manage_or_receive_transfers(api):
    client, _, _ = api
    assert (
        client.post(
            "/api/requests",
            json={
                "institution_id": 1,
                "component": "RBC",
                "blood_group": "A+",
                "quantity": 1,
                "urgency": "URGENT",
                "required_by": (datetime.utcnow() + timedelta(hours=6)).isoformat(),
            },
            headers=h("BLOOD_BANK", 1),
        ).status_code
        == 403
    )
    inventory = client.get("/api/inventory", headers=h("NETWORK_ADMIN", 0)).json()
    assert inventory
    batch_id = inventory[0]["id"]
    assert (
        client.patch(
            f"/api/inventory/{batch_id}", json={"quantity_available": 0}, headers=h("HOSPITAL", 2)
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/transfers/1/approve", json={"settlement": "FEE"}, headers=h("HOSPITAL", 2)
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/transfers/2/receive",
            json={
                "checklist": {"visual_inspection_ok": True, "temp_ok": True, "documents_ok": True}
            },
            headers=h("BLOOD_BANK", 1),
        ).status_code
        == 403
    )


def test_demo_roster_has_fictional_names_and_requested_mix():
    import json
    from pathlib import Path

    data = json.loads(Path("data/institutions.json").read_text(encoding="utf-8"))
    institutions = data["institutions"]
    assert len(institutions) == 15
    assert sum(x["type"] == "BLOOD_BANK" for x in institutions) == 8
    assert sum(x["type"] == "HOSPITAL" for x in institutions) == 7
    banned = ("AIIMS", "ROTARY", "MAX", "FORTIS", "APOLLO", "SAFDARJUNG")
    assert all(not any(token in x["name"].upper() for token in banned) for x in institutions)
    assert "verify before use" in data["coordinates_note"].lower()
