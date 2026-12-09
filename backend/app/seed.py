import json
import random
from datetime import datetime, timedelta
from pathlib import Path

from backend.app.db import SessionLocal, init_db
from backend.app.models.entities import (
    AuditLog,
    BloodRequest,
    Consumption,
    Institution,
    InventoryBatch,
    LedgerEntry,
    OptimizationRun,
    ReservePolicy,
    Transfer,
)

GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]


def reset(seed: int = 42) -> dict:
    rng = random.Random(seed)
    init_db()
    db = SessionLocal()
    try:
        for model in (
            LedgerEntry,
            Transfer,
            OptimizationRun,
            AuditLog,
            Consumption,
            BloodRequest,
            ReservePolicy,
            InventoryBatch,
            Institution,
        ):
            db.query(model).delete()
        roster_path = Path(__file__).resolve().parents[2] / "data" / "institutions.json"
        roster = json.loads(roster_path.read_text(encoding="utf-8"))["institutions"]
        institutions = []
        for item in roster:
            row = Institution(
                **item,
                licence_valid=item["id"] != 15,
                operating_status="UNAVAILABLE" if item["id"] == 14 else "OPERATIONAL",
                transport_available=item["id"] != 14,
            )
            db.add(row)
            institutions.append(row)
        db.flush()
        now = datetime.utcnow().replace(minute=0, second=0, microsecond=0)
        batch_count = 0
        for inst in institutions:
            for component in ("RBC", "PLATELETS"):
                for group in GROUPS:
                    qty = (
                        (rng.randint(6, 10) if component == "RBC" else rng.randint(2, 4))
                        if inst.type == "BLOOD_BANK"
                        else (rng.randint(2, 5) if component == "RBC" else rng.randint(1, 3))
                    )
                    if qty:
                        expiry = now + timedelta(
                            days=rng.randint(1, 40 if component == "RBC" else 4)
                        )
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
                        db.add(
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
                        batch_count += 1
                    db.add(
                        ReservePolicy(
                            institution_id=inst.id,
                            component=component,
                            blood_group=group,
                            minimum_reserve=1 if inst.type == "BLOOD_BANK" else 0,
                            safety_buffer=1 if inst.type == "BLOOD_BANK" else 0,
                        )
                    )
        # Ensure rare-tag inventory and demand exist at different institutions.
        db.add(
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
        db.add(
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
        requests = []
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
            req = BloodRequest(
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
            )
            db.add(req)
            requests.append(req)
        for inst in institutions:
            for day in range(90):
                for comp in ("RBC", "PLATELETS"):
                    for group in GROUPS:
                        db.add(
                            Consumption(
                                institution_id=inst.id,
                                component=comp,
                                blood_group=group,
                                day=now - timedelta(days=90 - day),
                                units=rng.randint(0, 3 if comp == "RBC" else 5),
                            )
                        )
        db.commit()
        return {
            "seed": seed,
            "institutions": len(institutions),
            "batches": batch_count + 2,
            "requests": len(requests),
        }
    finally:
        db.close()


if __name__ == "__main__":
    print(json.dumps(reset(), indent=2))
