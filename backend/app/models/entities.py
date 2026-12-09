from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import JSON

from backend.app.db import Base


class Institution(Base):
    __tablename__ = "institutions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    type: Mapped[str] = mapped_column(String(20))
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    operating_status: Mapped[str] = mapped_column(String(20), default="OPERATIONAL")
    licence_valid: Mapped[bool] = mapped_column(Boolean, default=True)
    transport_available: Mapped[bool] = mapped_column(Boolean, default=True)


class InventoryBatch(Base):
    __tablename__ = "inventory_batches"
    __table_args__ = (
        CheckConstraint(
            "quantity_total >= 0 AND quantity_available >= 0 AND quantity_reserved >= 0"
        ),
        CheckConstraint("quantity_available + quantity_reserved <= quantity_total"),
    )
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    institution_id: Mapped[int] = mapped_column(ForeignKey("institutions.id"), index=True)
    component: Mapped[str] = mapped_column(String(20), index=True)
    blood_group: Mapped[str] = mapped_column(String(3), index=True)
    phenotype_tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    quantity_total: Mapped[int] = mapped_column(Integer)
    quantity_available: Mapped[int] = mapped_column(Integer)
    quantity_reserved: Mapped[int] = mapped_column(Integer, default=0)
    collected_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    screening_status: Mapped[str] = mapped_column(String(20), default="CLEARED")
    source_batch_id: Mapped[int | None] = mapped_column(Integer, nullable=True)


class ReservePolicy(Base):
    __tablename__ = "reserve_policies"
    __table_args__ = (CheckConstraint("minimum_reserve >= 0 AND safety_buffer >= 0"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    institution_id: Mapped[int] = mapped_column(ForeignKey("institutions.id"), index=True)
    component: Mapped[str] = mapped_column(String(20))
    blood_group: Mapped[str] = mapped_column(String(3))
    minimum_reserve: Mapped[int] = mapped_column(Integer, default=0)
    safety_buffer: Mapped[int] = mapped_column(Integer, default=0)


class BloodRequest(Base):
    __tablename__ = "requests"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    institution_id: Mapped[int] = mapped_column(ForeignKey("institutions.id"), index=True)
    component: Mapped[str] = mapped_column(String(20), index=True)
    blood_group: Mapped[str] = mapped_column(String(3), index=True)
    required_phenotype_tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    quantity_requested: Mapped[int] = mapped_column(Integer)
    quantity_fulfilled: Mapped[int] = mapped_column(Integer, default=0)
    urgency: Mapped[str] = mapped_column(String(20), index=True)
    required_by: Mapped[datetime] = mapped_column(DateTime, index=True)
    status: Mapped[str] = mapped_column(String(20), default="OPEN", index=True)
    is_sos: Mapped[bool] = mapped_column(Boolean, default=False)


class OptimizationRun(Base):
    __tablename__ = "optimization_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    strategy: Mapped[str] = mapped_column(String(20))
    compat_mode: Mapped[str] = mapped_column(String(20))
    solver_status: Mapped[str] = mapped_column(String(20))
    runtime_ms: Mapped[float] = mapped_column(Float)
    input_snapshot_version: Mapped[int] = mapped_column(Integer)
    routing_source: Mapped[str] = mapped_column(String(30))
    payload: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class Transfer(Base):
    __tablename__ = "transfers"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("optimization_runs.id"), index=True)
    status: Mapped[str] = mapped_column(String(20), index=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("institutions.id"), index=True)
    destination_id: Mapped[int] = mapped_column(ForeignKey("institutions.id"), index=True)
    component: Mapped[str] = mapped_column(String(20))
    blood_group: Mapped[str] = mapped_column(String(3))
    quantity: Mapped[int] = mapped_column(Integer)
    batch_ids: Mapped[list[int]] = mapped_column(JSON)
    request_ids: Mapped[list[int]] = mapped_column(JSON)
    allocation: Mapped[list[dict]] = mapped_column(JSON, default=list)
    distance_km: Mapped[float] = mapped_column(Float)
    eta_minutes: Mapped[int] = mapped_column(Integer)
    planned_dispatch_at: Mapped[datetime] = mapped_column(DateTime)
    expected_arrival_at: Mapped[datetime] = mapped_column(DateTime)
    expiry_margin_hours: Mapped[float] = mapped_column(Float)
    transport_cost_inr: Mapped[float] = mapped_column(Float, default=0)
    processing_fee_inr: Mapped[float] = mapped_column(Float, default=0)
    settlement: Mapped[str | None] = mapped_column(String(10), nullable=True)
    substitution: Mapped[bool] = mapped_column(Boolean, default=False)
    requires_clinical_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    explanation: Mapped[str] = mapped_column(Text)
    checks: Mapped[list[dict]] = mapped_column(JSON)
    alternatives_rejected: Mapped[list[dict]] = mapped_column(JSON)
    version: Mapped[int] = mapped_column(Integer, default=1)
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    received_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class LedgerEntry(Base):
    __tablename__ = "ledger_entries"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    transfer_id: Mapped[int] = mapped_column(ForeignKey("transfers.id"), unique=True)
    from_id: Mapped[int] = mapped_column(Integer)
    to_id: Mapped[int] = mapped_column(Integer)
    component: Mapped[str] = mapped_column(String(20))
    units_owed_to_from: Mapped[int] = mapped_column(Integer, default=0)
    fees_inr: Mapped[int] = mapped_column(Integer, default=0)
    settlement: Mapped[str] = mapped_column(String(10))


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor_role: Mapped[str] = mapped_column(String(30))
    institution_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    action: Mapped[str] = mapped_column(String(60))
    entity_type: Mapped[str] = mapped_column(String(40), index=True)
    entity_id: Mapped[str] = mapped_column(String(80), index=True)
    timestamp: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    metadata_json: Mapped[dict] = mapped_column("metadata", JSON, default=dict)


class Consumption(Base):
    __tablename__ = "consumption_history"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    institution_id: Mapped[int] = mapped_column(Integer, index=True)
    component: Mapped[str] = mapped_column(String(20))
    blood_group: Mapped[str] = mapped_column(String(3))
    day: Mapped[datetime] = mapped_column(DateTime, index=True)
    units: Mapped[int] = mapped_column(Integer)
