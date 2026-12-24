"""Deterministic synthetic demo network, written to Firestore in bulk."""

import json
import random
from datetime import datetime, timedelta
from pathlib import Path

from backend.app.models.entities import (
    ALL_MODELS,
    BloodRequest,
    ConsumptionSeries,
    Institution,
    InventoryBatch,
    NetworkSettings,
    ReservePolicy,
)
from backend.app.store import get_store
from backend.app.store.codec import REV_FIELD, to_doc

GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]
DEFAULT_BLOCKED_ROUTES = ["1-15", "2-14", "3-13"]
HISTORY_DAYS = 90


class _Collector:
    """Collects seed rows in insertion order and assigns sequential ids per collection."""

    def __init__(self):
        self.rows: dict[type, list] = {m: [] for m in ALL_MODELS}

    def add(self, obj):
        bucket = self.rows[type(obj)]
        if obj.id is None:
            obj.id = len(bucket) + 1
        bucket.append(obj)
        return obj


def build_network(seed: int = 42) -> _Collector:
    rng = random.Random(seed)
    out = _Collector()
    roster_path = Path(__file__).resolve().parents[2] / "data" / "institutions.json"
    roster = json.loads(roster_path.read_text(encoding="utf-8"))["institutions"]
    institutions = []
    for item in roster:
        institutions.append(
            out.add(
                Institution(
                    **item,
                    licence_valid=item["id"] != 15,
                    operating_status="UNAVAILABLE" if item["id"] == 14 else "OPERATIONAL",
                    transport_available=item["id"] != 14,
                )
            )
        )
    now = datetime.utcnow().replace(minute=0, second=0, microsecond=0)
    for inst in institutions:
        for component in ("RBC", "PLATELETS"):
            for group in GROUPS:
                qty = (
                    (rng.randint(6, 10) if component == "RBC" else rng.randint(2, 4))
                    if inst.type == "BLOOD_BANK"
                    else (rng.randint(2, 5) if component == "RBC" else rng.randint(1, 3))
                )
                if qty:
                    expiry = now + timedelta(days=rng.randint(1, 40 if component == "RBC" else 4))
                    status = (
                        "TESTING"
                        if inst.id == 2 and group == "A+"
                        else "QUARANTINED"
                        if inst.id == 5 and group == "O+"
                        else "CLEARED"
                    )
                    tags = []
                    if group == "O-" and inst.id in (3, 8):
                        tags = ["KELL_NEG"]
                    if inst.id == 4 and group == "A-":
                        tags = ["BOMBAY"]
                    out.add(
                        InventoryBatch(
                            institution_id=inst.id,
                            component=component,
                            blood_group=group,
                            phenotype_tags=tags,
                            quantity_total=qty,
                            quantity_available=qty,
                            quantity_reserved=0,
                            collected_at=now - timedelta(days=2),
                            expires_at=expiry,
                            screening_status=status,
                        )
                    )
                out.add(
                    ReservePolicy(
                        institution_id=inst.id,
                        component=component,
                        blood_group=group,
                        minimum_reserve=1 if inst.type == "BLOOD_BANK" else 0,
                        safety_buffer=1 if inst.type == "BLOOD_BANK" else 0,
                    )
                )
    # Rare-tag inventory and demand at different institutions.
    out.add(
        InventoryBatch(
            institution_id=3,
            component="RBC",
            blood_group="A-",
            phenotype_tags=["KELL_NEG", "LEUKOREDUCED"],
            quantity_total=2,
            quantity_available=2,
            quantity_reserved=0,
            collected_at=now - timedelta(days=1),
            expires_at=now + timedelta(days=28),
            screening_status="CLEARED",
        )
    )
    out.add(
        InventoryBatch(
            institution_id=6,
            component="RBC",
            blood_group="B+",
            phenotype_tags=["BOMBAY"],
            quantity_total=1,
            quantity_available=1,
            quantity_reserved=0,
            collected_at=now - timedelta(days=1),
            expires_at=now + timedelta(days=21),
            screening_status="CLEARED",
        )
    )
    for inst_id, comp, group, qty, urgency, tags in [
        (9, "RBC", "A+", 9, "URGENT", []),
        (10, "PLATELETS", "O+", 13, "CRITICAL", []),
        (11, "PLATELETS", "A+", 11, "URGENT", []),
        (12, "PLATELETS", "B+", 12, "ROUTINE", []),
        (13, "RBC", "B+", 8, "URGENT", []),
        (9, "RBC", "A-", 2, "CRITICAL", ["KELL_NEG"]),
        (13, "RBC", "B+", 2, "URGENT", ["BOMBAY"]),
        (9, "RBC", "O-", 3, "ROUTINE", []),
    ]:
        out.add(
            BloodRequest(
                institution_id=inst_id,
                component=comp,
                blood_group=group,
                required_phenotype_tags=tags,
                quantity_requested=qty,
                quantity_fulfilled=0,
                urgency=urgency,
                required_by=now
                + timedelta(
                    hours=8 if urgency == "CRITICAL" else 24 if urgency == "URGENT" else 72
                ),
                status="OPEN",
                is_sos=urgency == "CRITICAL",
                created_at=now,
            )
        )
    # Daily issue history (same draw order as the per-day rows it replaces).
    series: dict[tuple, list[int]] = {}
    for inst in institutions:
        for _day in range(HISTORY_DAYS):
            for comp in ("RBC", "PLATELETS"):
                for group in GROUPS:
                    series.setdefault((inst.id, comp, group), []).append(
                        rng.randint(0, 3 if comp == "RBC" else 5)
                    )
    start = now - timedelta(days=HISTORY_DAYS)
    for (iid, comp, group), units in series.items():
        out.add(
            ConsumptionSeries(
                id=f"{iid}_{comp}_{group}",
                institution_id=iid,
                component=comp,
                blood_group=group,
                start_day=start,
                units=units,
            )
        )
    out.add(NetworkSettings(id="current", blocked_routes=list(DEFAULT_BLOCKED_ROUTES)))
    return out


def reset(seed: int = 42, store=None) -> dict:
    store = store or get_store()
    network = build_network(seed)
    # The app seeds itself when there are no institutions. They go first and come back last, so a
    # reset that is interrupted is done again at the next start.
    store.replace_collection(Institution.__collection__, [])
    for model in sorted(ALL_MODELS, key=lambda m: m is Institution):
        rows = network.rows[model]
        int_ids = [r.id for r in rows if isinstance(r.id, int)]
        store.set_counter(model.__collection__, (max(int_ids) if int_ids else 0) + 1)
        store.replace_collection(model.__collection__, [to_doc(r) | {REV_FIELD: 1} for r in rows])
    return {
        "seed": seed,
        "institutions": len(network.rows[Institution]),
        "batches": len(network.rows[InventoryBatch]),
        "requests": len(network.rows[BloodRequest]),
    }


if __name__ == "__main__":
    print(json.dumps(reset(), indent=2))
