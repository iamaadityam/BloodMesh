"""Synthetic only. Illustrative, verify with a licensed blood bank and NBTC/state guidance."""

from datetime import UTC, datetime
from time import time

GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]
ACTIVE = ["RBC", "PLATELETS"]
CONFIG = {
    c: dict(days=d, transit=h, storage=n, fee=f)
    for c, d, h, n, f in [
        ("RBC", 42, 6, "chilled", 1200),
        ("PLATELETS", 5, 2, "controlled room temperature", 400),
        ("PLASMA", 365, 6, "frozen", 300),
        ("CRYO", 365, 6, "frozen", 200),
    ]
}


def now():
    return time() / 3600


def iso(h):
    return datetime.fromtimestamp(h * 3600, UTC).isoformat()


def key(i, c, g):
    return f"{i}/{c}/{g}"


def typ(b):
    return key(b["institution_id"], b["component"], b["blood_group"])


def active(i):
    return (
        i["licence_valid"]
        and i["transport_available"]
        and i["operating_status"] == "OPERATIONAL"
    )
