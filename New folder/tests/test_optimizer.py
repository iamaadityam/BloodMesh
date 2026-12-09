import pytest

from backend.app.config import GROUPS
from backend.app.models.state import batch, request, seed
from backend.app.optimization.feasibility import audit_plan, compatible, prepare
from backend.app.optimization.solver import STRATEGIES, pair, solve
from backend.app.routing.providers import DemoRoutesProvider


def context():
    s = seed(42, 1000)
    return prepare(s, 1000, DemoRoutesProvider().matrix(s, 1000))


def test_global():
    p = context()
    x, status, *_ = solve(p)
    assert status == "OPTIMAL" and not audit_plan(x, p)
    assert sum(q for (a, d), q in x.items() if d <= 2) == 8


def test_pairs():
    allowed = [
        "A+ A- O+ O-",
        "A- O-",
        "B+ B- O+ O-",
        "B- O-",
        " ".join(GROUPS),
        "AB- A- B- O-",
        "O+ O-",
        "O-",
    ]
    for r, row in zip(GROUPS, allowed):
        for d in GROUPS:
            for c in ("RBC", "PLATELETS"):
                for mode in ("STRICT", "COMPATIBLE"):
                    assert compatible(d, r, c, mode) == (
                        d in row.split()
                        if c == "RBC" and mode == "COMPATIBLE"
                        else d == r
                    )


def test_competition():
    p = context()
    scores = []
    for strategy in STRATEGIES:
        plan, *_ = solve(p, strategy)
        assert not audit_plan(plan, p)
        scores.append(sum(n for (a, d), n in plan.items() if d <= 2))
    assert scores[-1] > scores[1]


@pytest.mark.parametrize(
    "case",
    [
        "expired",
        "transit",
        "reserved",
        "TESTING",
        "QUARANTINED",
        "REACTIVE",
        "unlicensed",
        "unavailable",
        "blocked",
        "deadline",
        "tags",
        "reserve",
        "proactive",
    ],
)
def test_exclusion(case):
    p = context()
    r = p["r"][2]
    p["r"] = {2: r}
    b = next(b for b in p["b"].values() if "KELL_NEG" in b["phenotype_tags"])
    if case == "expired":
        b["expires_at"] = 999
    elif case == "transit":
        b["expires_at"] = 1000.1
    elif case == "reserved":
        b.update(quantity_available=0, quantity_reserved=6)
    elif case == "unlicensed":
        p["i"][1]["licence_valid"] = False
    elif case == "unavailable":
        p["i"][1]["operating_status"] = "UNAVAILABLE"
    elif case == "blocked":
        p["blocked"].append([1, 9])
    elif case == "deadline":
        r["required_by"] = 1000.01
    elif case == "tags":
        r["required_phenotype_tags"] = ["absent"]
    elif case == "reserve":
        p["cap"].clear()
    elif case == "proactive":
        r["proactive"] = True
    else:
        b["screening_status"] = case
    assert not solve(p)[0]


def small():
    s = seed(42, 1000)
    s["b"] = []
    s["r"] = []
    return s


def problem(s, mode="STRICT"):
    return prepare(s, 1000, DemoRoutesProvider().matrix(s, 1000), mode)


def test_many_to_many():
    s = small()
    for i in [1, 2]:
        batch(s, i, "RBC", "A+", 6, 990, 1100)
    for u in ["ROUTINE", "URGENT"]:
        request(s, 8, "RBC", "A+", 6, u, 1010)
    p = problem(s)
    x = solve(p)[0]
    assert (
        len(x) == 3
        and sum(v for (a, d), v in x.items() if d == 2) == 6
        and sum(x.values()) == 8
    )
    assert audit_plan({(1, 1): 4, (1, 2): 4}, p)


def test_one_to_many_and_consolidation():
    s = small()
    for i in [1, 2]:
        batch(s, i, "RBC", "A+", 10, 990, 1100)
    for i in range(2):
        request(s, 8, "RBC", "A+", 3, "URGENT", 1010)
    p = problem(s)
    x = solve(p)[0]
    assert len({pair(p, e) for e in x}) == 1 and sum(x.values()) == 6


def test_substitution():
    s = small()
    batch(s, 1, "RBC", "O-", 5, 990, 1100)
    request(s, 8, "RBC", "A+", 3, "URGENT", 1010)
    assert not solve(problem(s))[0]
    assert sum(solve(problem(s, "COMPATIBLE"))[0].values()) == 3


def test_timeout(monkeypatch):
    from backend.app.optimization import solver

    p = context()
    clock = iter([0, 0, 999, 999])
    monkeypatch.setattr(solver, "perf_counter", lambda: next(clock))
    assert solve(p)[1] == "FEASIBLE"


def test_proactive():
    s = small()
    batch(s, 1, "RBC", "A+", 8, 990, 1030)
    r = request(s, 8, "RBC", "A+", 5, "ROUTINE", 1020)
    r["proactive"] = True
    s["history"]["8/RBC/A+"] = [3] * 90
    assert sum(solve(problem(s))[0].values()) == 3
