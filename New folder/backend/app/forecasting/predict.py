from math import ceil

import numpy as np

from ..config import active, typ
from ..optimization.feasibility import usable, wma


def smooth(h, alpha=0.25):
    value = h[0] if h else 0
    for v in h[1:]:
        value = alpha * v + (1 - alpha) * value
    return value


def backtest(h):
    result = {}
    for name, fn in [("wma", wma), ("ses", smooth)]:
        errors = np.array([abs(fn(h[:i]) - h[i]) for i in range(14, len(h))])
        total = sum(h[14:])
        result[name] = dict(
            mae=float(errors.mean()) if errors.size else 0,
            wape=float(100 * errors.sum() / total) if total else None,
        )
    return result


def risks(s, t, institution=None, hours=72):
    expiring = []
    short = []
    by = {}
    for b in s["b"]:
        if usable(b, t):
            by.setdefault(typ(b), []).append(
                [b["expires_at"], b["quantity_available"], b["id"]]
            )
    for k, h in s["history"].items():
        i, c, g = k.split("/")
        i = int(i)
        if institution and i != institution:
            continue
        stock = sorted(by.get(k, []))
        rate = (wma(h) + smooth(h)) / 48
        gap = 0
        for hour in range(1, hours + 1):
            while stock and stock[0][0] <= t + hour:
                e, q, a = stock.pop(0)
                if q > 1e-8:
                    expiring.append(
                        dict(
                            batch_id=a,
                            institution_id=i,
                            component=c,
                            blood_group=g,
                            units=ceil(q - 1e-8),
                            hours_to_expiry=round(e - t, 3),
                        )
                    )
            need = rate
            while stock and need > 0:
                used = min(need, stock[0][1])
                need -= used
                stock[0][1] -= used
                if stock[0][1] <= 1e-8:
                    stock.pop(0)
            gap += need
        if gap > 1e-8:
            short.append(
                dict(
                    institution_id=i,
                    component=c,
                    blood_group=g,
                    projected_gap_units=ceil(gap - 1e-8),
                    horizon_hours=hours,
                )
            )
    return dict(expiring=expiring, projected_shortages=short)


def add_proactive(p):
    occupied = {typ(r) for r in p["r"].values()}
    for k, h in p["history"].items():
        i, c, g = k.split("/")
        i = int(i)
        n = int(wma(h) * 2) - p["stock"][k]
        if k in occupied or not active(p["i"][i]) or n <= 0:
            continue
        if not any(
            usable(b, p["t"])
            and b["component"] == c
            and b["blood_group"] == g
            and b["expires_at"] <= p["t"] + 48
            and p["cap"][typ(b)]
            for b in p["b"].values()
        ):
            continue
        d = -len(p["r"]) - 1
        p["r"][d] = dict(
            id=d,
            institution_id=i,
            component=c,
            blood_group=g,
            need=n,
            urgency="ROUTINE",
            required_by=p["t"] + 24,
            required_phenotype_tags=[],
            proactive=True,
        )
