"""Read-only reconstruction of slide 6 with fixed time, supplies and travel times."""
from datetime import datetime, timedelta

from backend.app.enums import CompatMode, Strategy
from backend.app.optimization.solver import optimize


def pitch_case(mode: CompatMode):
    now = datetime(2026, 12, 9, 9)
    suppliers = [
        ("Metro North Bank", "A+", 9, 14, 11, "Soonest expiry (FEFO)"),
        ("Central Blood Hub", "A+", 7, 19, 13, "Fast route, reserve safe"),
        ("Eastside Bank", "A-", 5, 24, 12, "Compatible fallback"),
    ]
    state = dict(now=now, batches=[], institutions={}, requests=[], stock={}, reserves={},
                 routes={}, daily_demand={(4, "RBC", "A+"): 10})
    for i, (name, group, qty, eta, day, _) in enumerate(suppliers, 1):
        key = (i, "RBC", group)
        state["stock"][key] = qty
        state["reserves"][key] = 2
        state["routes"][i, 4] = dict(allowed=True, eta_minutes=eta, distance_km=eta/3)
        state["batches"].append(dict(id=i, institution_id=i, blood_group=group,
            component="RBC", quantity_available=qty, screening_status="CLEARED",
            expires_at=now.replace(day=day)))
    for i in range(1, 5):
        state["institutions"][i] = dict(id=i, operating_status="OPERATIONAL",
                                       licence_valid=True, transport_available=True)
    state["requests"].append(dict(id=1, institution_id=4, component="RBC", blood_group="A+",
                                  quantity_outstanding=15, urgency="URGENT",
                                  required_by=now + timedelta(hours=1)))
    result = optimize(state, Strategy.BLOODMESH, mode)
    rows = []
    for item in sorted(result["plan"], key=lambda a: a["batch_id"]):
        name, group, stock, eta, day, reason = suppliers[item["batch_id"]-1]
        rows.append(dict(name=name, group=group, units=item["quantity"], eta=eta,
                         expiry=f"Dec {day}", reason=reason, remaining=stock-item["quantity"]))
    units = sum(x["units"] for x in rows)
    return dict(rows=rows, units=units, engine=result["engine"],
                average=round(sum(x["eta"]*x["units"] for x in rows) / units, 1))
