import uuid
from datetime import datetime, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.db import Base
from backend.app.models.entities import (
    BloodRequest,
    Institution,
    InventoryBatch,
    LedgerEntry,
    OptimizationRun,
    ReservePolicy,
    Transfer,
)
from backend.app.services.workflow import WorkflowError, approve, finish, stop


def fixture_db():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, expire_on_commit=False)
    db = Session()
    now = datetime.utcnow()
    source = Institution(
        id=1,
        name="Fictional Source",
        type="BLOOD_BANK",
        lat=28.6,
        lng=77.2,
        operating_status="OPERATIONAL",
        licence_valid=True,
        transport_available=True,
    )
    dest = Institution(
        id=2,
        name="Fictional Receiver",
        type="HOSPITAL",
        lat=28.7,
        lng=77.2,
        operating_status="OPERATIONAL",
        licence_valid=True,
        transport_available=True,
    )
    db.add_all([source, dest])
    db.flush()
    batch = InventoryBatch(
        institution_id=1,
        component="RBC",
        blood_group="A+",
        phenotype_tags=["LEUKOREDUCED"],
        quantity_total=5,
        quantity_available=5,
        quantity_reserved=0,
        collected_at=now - timedelta(days=1),
        expires_at=now + timedelta(days=20),
        screening_status="CLEARED",
    )
    req = BloodRequest(
        institution_id=2,
        component="RBC",
        blood_group="A+",
        required_phenotype_tags=["LEUKOREDUCED"],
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
    transfer = Transfer(
        run_id=run_id,
        status="RECOMMENDED",
        source_id=1,
        destination_id=2,
        component="RBC",
        blood_group="A+",
        quantity=2,
        batch_ids=[batch.id],
        request_ids=[req.id],
        allocation=[{"batch_id": batch.id, "request_id": req.id, "quantity": 2}],
        distance_km=10,
        eta_minutes=10,
        planned_dispatch_at=now,
        expected_arrival_at=now + timedelta(minutes=10),
        expiry_margin_hours=470,
        transport_cost_inr=200,
        processing_fee_inr=240,
        settlement=None,
        substitution=False,
        requires_clinical_approval=False,
        explanation="test",
        checks=[],
        alternatives_rejected=[],
    )
    db.add(transfer)
    db.commit()
    return db, batch.id, req.id, transfer.id


def test_approval_dispatch_receive_is_idempotent_and_keeps_lineage():
    db, batch_id, request_id, transfer_id = fixture_db()
    t = approve(db, transfer_id, "FEE", "NETWORK_ADMIN", None)
    assert t.status == "APPROVED"
    batch = db.get(InventoryBatch, batch_id)
    assert (batch.quantity_available, batch.quantity_reserved, batch.quantity_total) == (3, 2, 5)
    assert db.query(LedgerEntry).filter_by(transfer_id=transfer_id).one().fees_inr == 240
    assert approve(db, transfer_id, "FEE", "NETWORK_ADMIN", None).status == "APPROVED"
    finish(
        db,
        transfer_id,
        "dispatch",
        {"cold_chain_ok": True, "packaging_ok": True, "documents_ok": True},
        "NETWORK_ADMIN",
        None,
    )
    batch = db.get(InventoryBatch, batch_id)
    assert (batch.quantity_available, batch.quantity_reserved, batch.quantity_total) == (3, 0, 3)
    finish(
        db,
        transfer_id,
        "receive",
        {"visual_inspection_ok": True, "temp_ok": True, "documents_ok": True},
        "HOSPITAL",
        2,
    )
    finish(
        db,
        transfer_id,
        "receive",
        {"visual_inspection_ok": True, "temp_ok": True, "documents_ok": True},
        "HOSPITAL",
        2,
    )
    received = db.query(InventoryBatch).filter_by(institution_id=2).one()
    assert received.quantity_available == 2 and received.source_batch_id == batch_id
    req = db.get(BloodRequest, request_id)
    assert req.quantity_fulfilled == 2 and req.status == "FULFILLED"
    assert db.get(Transfer, transfer_id).status == "RECEIVED"
    db.close()


def test_cancel_releases_reserved_units_and_removes_settlement_entry():
    db, batch_id, _, transfer_id = fixture_db()
    approve(db, transfer_id, "CREDIT", "NETWORK_ADMIN", None)
    assert db.query(LedgerEntry).count() == 1
    stop(db, transfer_id, "cancel", "scenario cancelled", "NETWORK_ADMIN", None)
    batch = db.get(InventoryBatch, batch_id)
    assert (batch.quantity_available, batch.quantity_reserved) == (5, 0)
    assert db.query(LedgerEntry).count() == 0
    db.close()


def test_stale_approval_rejected_after_screening_change():
    db, batch_id, _, transfer_id = fixture_db()
    db.get(InventoryBatch, batch_id).screening_status = "QUARANTINED"
    db.commit()
    with pytest.raises(WorkflowError) as error:
        approve(db, transfer_id, "FEE", "NETWORK_ADMIN", None)
    assert error.value.status == 409
    db.rollback()
    db.close()
