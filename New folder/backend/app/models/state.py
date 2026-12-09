import json
import os
import random
from contextlib import contextmanager
from pathlib import Path

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Column,
    Integer,
    MetaData,
    String,
    Table,
    create_engine,
)

from ..config import ACTIVE, CONFIG, GROUPS, key, now

engine = create_engine(
    os.getenv("DATABASE_URL", "sqlite:///bloodmesh.db"), connect_args={"timeout": 60}
)
md = MetaData()
snapshot = Table(
    "snapshot", md, Column("id", Integer, primary_key=True), Column("body", JSON)
)
stock = Table(
    "inventory",
    md,
    Column("id", Integer, primary_key=True),
    *[Column(x, Integer, nullable=False) for x in ["available", "reserved", "total"]],
    CheckConstraint("available>=0 AND reserved>=0 AND available+reserved<=total"),
)
components = Table(
    "components",
    md,
    Column("component", String, primary_key=True),
    Column("config", JSON),
)
md.create_all(engine)


def batch(s, i, c, g, q, t, e, tags=None, status="CLEARED"):
    b = dict(
        id=len(s["b"]) + 1,
        institution_id=i,
        component=c,
        blood_group=g,
        quantity_total=q,
        quantity_available=q,
        quantity_reserved=0,
        collected_at=t,
        expires_at=e,
        phenotype_tags=tags or [],
        screening_status=status,
    )
    s["b"].append(b)
    return b


def request(s, i, c, g, q, u, d, tags=None, sos=False):
    r = dict(
        id=len(s["r"]) + 1,
        institution_id=i,
        component=c,
        blood_group=g,
        quantity_requested=q,
        quantity_fulfilled=0,
        quantity_outstanding=q,
        required_by=d,
        urgency=u,
        required_phenotype_tags=tags or [],
        is_sos=sos,
        status="OPEN",
    )
    s["r"].append(r)
    return r


def seed(n=42, t=None):
    t = t or now()
    rng = random.Random(n)
    s = dict(
        i=json.loads(
            (Path(__file__).resolve().parents[3] / "data/institutions.json").read_text()
        ),
        b=[],
        r=[],
        policy={},
        history={},
        blocked=[[3, 8], [7, 11]],
        traffic=1,
        runs=[],
        transfers=[],
        logs=[],
        version=0,
    )
    for i in range(1, 16):
        for c in ACTIVE:
            for g in GROUPS:
                k = key(i, c, g)
                s["policy"][k] = dict(
                    institution_id=i,
                    component=c,
                    blood_group=g,
                    minimum_reserve=1,
                    safety_buffer=1,
                )
                s["history"][k] = [rng.randrange(3 if i >= 8 else 2) for _ in range(90)]
                if c == "PLATELETS" and g == "A+":
                    continue
                q = rng.randint(6, 10) if i <= 7 else rng.randint(1, 4)
                for a in [q - 1, 1]:
                    if a:
                        e = t + rng.randint(4, 24 * CONFIG[c]["days"])
                        batch(
                            s,
                            i,
                            c,
                            g,
                            a,
                            e - 24 * CONFIG[c]["days"],
                            e,
                            ["IRRADIATED"] if i == 4 else [],
                        )
    for i in [1, 2]:
        batch(
            s, i, "PLATELETS", "A+", 6, t - 106, t + 14, ["KELL_NEG"] if i == 1 else []
        )
    for i, v in enumerate(["TESTING", "QUARANTINED", "REACTIVE"], 1):
        batch(s, i, "RBC", "B+", 3, t, t + 100, [], v)
    for i in [8, 9, 10]:
        request(
            s,
            i,
            "PLATELETS",
            "A+",
            4 if i != 10 else 2,
            "CRITICAL" if i != 10 else "URGENT",
            t + i - 5,
            ["KELL_NEG"] if i == 9 else [],
        )
    for i in range(8, 14):
        request(
            s,
            i,
            "RBC",
            GROUPS[i - 8],
            rng.randint(4, 8),
            "URGENT" if i < 11 else "ROUTINE",
            t + 20,
            ["IRRADIATED"] if i == 11 else [],
        )
    return s


@contextmanager
def transaction(write=True):
    with engine.connect() as db:
        db.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
        s = db.scalar(snapshot.select().with_only_columns(snapshot.c.body))
        if s is None:
            s = seed()
        yield s
        if write:
            s["version"] += 1
            db.execute(stock.delete())
            db.execute(
                stock.insert(),
                [
                    dict(
                        id=b["id"],
                        available=b["quantity_available"],
                        reserved=b["quantity_reserved"],
                        total=b["quantity_total"],
                    )
                    for b in s["b"]
                ],
            )
            db.execute(snapshot.delete())
            db.execute(snapshot.insert().values(id=1, body=s))
            if not db.scalar(components.select().limit(1)):
                db.execute(
                    components.insert(),
                    [dict(component=c, config=v) for c, v in CONFIG.items()],
                )
        db.commit()


if __name__ == "__main__":
    with transaction() as s:
        s.clear()
        s.update(seed())
        print(len(s["b"]), sum(b["quantity_total"] for b in s["b"]))
