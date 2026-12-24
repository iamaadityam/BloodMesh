"""Firestore document models.

Each class maps to one Firestore collection. Documents are keyed by ``str(id)``; integer ids
are allocated from a per-collection counter so the REST contract keeps numeric ids.
Datetimes are naive UTC in Python and stored as Firestore timestamps.
"""

from dataclasses import dataclass, field
from datetime import datetime


def _utcnow() -> datetime:
    return datetime.utcnow()


@dataclass
class Institution:
    __collection__ = "institutions"
    id: int | None = None
    name: str = ""
    type: str = "HOSPITAL"
    lat: float = 0.0
    lng: float = 0.0
    operating_status: str = "OPERATIONAL"
    licence_valid: bool = True
    transport_available: bool = True


@dataclass
class InventoryBatch:
    __collection__ = "inventory_batches"
    id: int | None = None
    institution_id: int = 0
    component: str = "RBC"
    blood_group: str = "O+"
    phenotype_tags: list[str] = field(default_factory=list)
    quantity_total: int = 0
    quantity_available: int = 0
    quantity_reserved: int = 0
    collected_at: datetime = field(default_factory=_utcnow)
    expires_at: datetime = field(default_factory=_utcnow)
    screening_status: str = "CLEARED"
    source_batch_id: int | None = None
    external_ref: str | None = None  # id from an institution's own inventory system (feeds)
    # A feed's own count goes on including units that were sent through this app until the
    # institution takes them off. A fall of the count before they left does not show that it has:
    # it may be units used on site. So the stock shown can be too low, but not too high.
    feed_quantity: int | None = None  # the count in the last feed row for this batch
    feed_baseline: int = 0  # that count when units last left
    units_sent: int = 0  # units that it still included then

    def still_counted(self, count: int) -> int:
        """Units that were sent from here, but that a feed row with this count still includes."""
        return max(0, self.units_sent - max(0, self.feed_baseline - count))

    def send(self, units: int) -> None:
        """Take reserved units out of stock."""
        if self.external_ref:  # no other batch has a count that could still include them
            if self.feed_quantity is None:
                self.feed_quantity = self.quantity_total
            self.units_sent = self.still_counted(self.feed_quantity) + units
            self.feed_baseline = self.feed_quantity
        self.quantity_reserved -= units
        self.quantity_total -= units

    def validate(self) -> None:
        if min(self.quantity_total, self.quantity_available, self.quantity_reserved) < 0:
            raise ValueError("batch quantities must be non-negative")
        if self.quantity_available + self.quantity_reserved > self.quantity_total:
            raise ValueError("available plus reserved cannot exceed total")


@dataclass
class ReservePolicy:
    __collection__ = "reserve_policies"
    id: int | None = None
    institution_id: int = 0
    component: str = "RBC"
    blood_group: str = "O+"
    minimum_reserve: int = 0
    safety_buffer: int = 0

    def validate(self) -> None:
        if self.minimum_reserve < 0 or self.safety_buffer < 0:
            raise ValueError("reserve values must be non-negative")


@dataclass
class BloodRequest:
    __collection__ = "requests"
    id: int | None = None
    institution_id: int = 0
    component: str = "RBC"
    blood_group: str = "O+"
    required_phenotype_tags: list[str] = field(default_factory=list)
    quantity_requested: int = 0
    quantity_fulfilled: int = 0
    urgency: str = "ROUTINE"
    required_by: datetime = field(default_factory=_utcnow)
    status: str = "OPEN"
    is_sos: bool = False
    created_at: datetime = field(default_factory=_utcnow)
    # Goes up with every approval, so that two approvals for one request cannot both be saved.
    approvals: int = 0


@dataclass
class OptimizationRun:
    __collection__ = "optimization_runs"
    __json_fields__ = ("payload",)
    id: str | None = None
    strategy: str = "BLOODMESH"
    compat_mode: str = "STRICT"
    solver_status: str = "UNKNOWN"
    runtime_ms: float = 0.0
    input_snapshot_version: int = 0
    routing_source: str = "demo_estimate"
    payload: dict = field(default_factory=dict)
    created_at: datetime = field(default_factory=_utcnow)


@dataclass
class Transfer:
    __collection__ = "transfers"
    id: int | None = None
    run_id: str = ""
    status: str = "RECOMMENDED"
    source_id: int = 0
    destination_id: int = 0
    component: str = "RBC"
    blood_group: str = "O+"
    quantity: int = 0
    batch_ids: list[int] = field(default_factory=list)
    request_ids: list[int] = field(default_factory=list)
    allocation: list[dict] = field(default_factory=list)
    distance_km: float = 0.0
    eta_minutes: int = 0
    planned_dispatch_at: datetime = field(default_factory=_utcnow)
    expected_arrival_at: datetime = field(default_factory=_utcnow)
    expiry_margin_hours: float = 0.0
    transport_cost_inr: float = 0.0
    processing_fee_inr: float = 0.0
    settlement: str | None = None
    substitution: bool = False
    requires_clinical_approval: bool = False
    explanation: str = ""
    checks: list[dict] = field(default_factory=list)
    alternatives_rejected: list[dict] = field(default_factory=list)
    version: int = 1
    dispatched_at: datetime | None = None
    received_at: datetime | None = None
    routing_source: str = ""  # where the travel time came from
    # Units that no longer suited the request on arrival: recalled, expired or without its tags.
    units_unusable: int = 0


@dataclass
class LedgerEntry:
    __collection__ = "ledger_entries"
    id: int | None = None
    transfer_id: int = 0
    from_id: int = 0
    to_id: int = 0
    component: str = "RBC"
    units_owed_to_from: int = 0
    fees_inr: int = 0
    settlement: str = "FEE"


@dataclass
class AuditLog:
    __collection__ = "audit_logs"
    __json_fields__ = ("metadata_json",)
    id: int | None = None
    actor_role: str = ""
    institution_id: int | None = None
    action: str = ""
    entity_type: str = ""
    entity_id: str = ""
    timestamp: datetime = field(default_factory=_utcnow)
    metadata_json: dict = field(default_factory=dict)


@dataclass
class ConsumptionSeries:
    """Daily units issued for one institution/component/group, oldest first.

    One document per series (not per day) keeps the demo network at ~240 documents.
    """

    __collection__ = "consumption_series"
    id: str | None = None
    institution_id: int = 0
    component: str = "RBC"
    blood_group: str = "O+"
    start_day: datetime = field(default_factory=_utcnow)
    units: list[int] = field(default_factory=list)


@dataclass
class DonorAlert:
    """Targeted donor call-out raised when network stock cannot cover a shortage."""

    __collection__ = "donor_alerts"
    __json_fields__ = ("details",)
    id: int | None = None
    institution_id: int = 0
    component: str = "RBC"
    blood_group: str = "O+"
    eligible_donor_groups: list[str] = field(default_factory=list)
    required_phenotype_tags: list[str] = field(default_factory=list)
    units_needed: int = 0
    urgency: str = "URGENT"
    reason: str = ""
    status: str = "OPEN"
    run_id: str | None = None
    request_id: int | None = None
    created_at: datetime = field(default_factory=_utcnow)
    details: dict = field(default_factory=dict)


@dataclass
class NetworkSettings:
    """Shared demo network conditions (route blocks, traffic) so every API instance agrees."""

    __collection__ = "network_settings"
    id: str | None = "current"
    blocked_routes: list[str] = field(default_factory=list)
    traffic_multiplier: float = 1.0
    shadow_mode: bool = False


@dataclass
class Marker:
    """Written by changes that must not overlap, such as plans: the second to save conflicts."""

    __collection__ = "markers"
    id: str | None = None
    count: int = 0


@dataclass
class BenchmarkResult:
    __collection__ = "benchmarks"
    __json_fields__ = ("result",)
    id: str | None = None
    created_at: datetime = field(default_factory=_utcnow)
    result: dict = field(default_factory=dict)


ALL_MODELS = (
    Institution,
    InventoryBatch,
    ReservePolicy,
    BloodRequest,
    OptimizationRun,
    Transfer,
    LedgerEntry,
    AuditLog,
    ConsumptionSeries,
    DonorAlert,
    NetworkSettings,
    Marker,
    BenchmarkResult,
)
