from ortools.sat.python import cp_model

from backend.app.enums import CompatMode, Strategy
from backend.app.optimization.solver import optimize
from backend.app.routing.provider import DemoRoutesProvider
from backend.app.seed import reset
from backend.app.services.state import build_state
from backend.app.simulation import twin
from backend.app.simulation.twin import SCENARIOS, _Sim, run_twin
from backend.app.store import Session
from backend.app.store.memory_store import MemoryStore

FAST = [Strategy.INDEPENDENT, Strategy.NEAREST_FIRST, Strategy.MIN_COST_FLOW]


def seeded_state():
    store = MemoryStore()
    reset(42, store=store)
    return build_state(Session(store), DemoRoutesProvider(set()), set())


def test_twin_is_deterministic_and_compares_against_nearest_bank():
    state = seeded_state()
    a = run_twin(
        state, "NORMAL", FAST, seeds=1, horizon_hours=24, compat_mode=CompatMode.COMPATIBLE
    )
    b = run_twin(
        state, "NORMAL", FAST, seeds=1, horizon_hours=24, compat_mode=CompatMode.COMPATIBLE
    )

    def strip(r):
        return {
            k: {m: v["mean"] for m, v in kp.items() if m != "runtime_ms"}
            for k, kp in r["strategies"].items()
        }

    assert strip(a) == strip(b)
    assert a["baseline"] == "NEAREST_FIRST" and set(a["vs_baseline"]) == {
        "INDEPENDENT",
        "MIN_COST_FLOW",
    }
    independent = a["strategies"]["INDEPENDENT"]
    assert independent["shipments"]["mean"] == 0 and independent["transport_cost_inr"]["mean"] == 0
    # A strategy that ships nothing must not be credited with faster or cheaper delivery.
    assert a["vs_baseline"]["INDEPENDENT"]["avg_delivery_min"]["verdict"] == "not_applicable"
    assert a["vs_baseline"]["INDEPENDENT"]["transport_cost_inr"]["verdict"] == "not_applicable"


def test_every_deck_scenario_produces_bounded_kpis():
    state = seeded_state()
    for scenario in SCENARIOS:
        out = run_twin(
            state,
            scenario,
            [Strategy.NEAREST_FIRST, Strategy.MIN_COST_FLOW],
            seeds=1,
            horizon_hours=24,
        )
        for kpis in out["strategies"].values():
            for pct in (
                "wastage_pct",
                "urgent_fulfilment_pct",
                "fulfilment_pct",
                "inventory_utilisation_pct",
            ):
                assert 0 <= kpis[pct]["mean"] <= 100
            assert kpis["demand_units"]["mean"] > 0
        assert len(out["timeline"]["NEAREST_FIRST"]) == 25


def test_redistribution_beats_isolated_silos_on_fulfilment():
    out = run_twin(seeded_state(), "EMERGENCY_SURGE", FAST, seeds=1, horizon_hours=24)
    s = out["strategies"]
    assert s["MIN_COST_FLOW"]["fulfilment_pct"]["mean"] > s["INDEPENDENT"]["fulfilment_pct"]["mean"]


def test_units_on_the_road_at_the_end_are_not_unmet():
    state = seeded_state()
    for route in state["routes"].values():
        route["eta_minutes"] = 90
    sim = _Sim(state, Strategy.NEAREST_FIRST, "EMERGENCY_SURGE", 0, 3, 6, CompatMode.COMPATIBLE, 2)
    # The emergency comes in the last simulated hour. Its units arrive in time, after the end.
    sim.rates = {}
    kpis = sim.run()
    assert kpis["demand_units"] == 13
    assert kpis["in_transit_at_end"] == 13
    assert kpis["unmet_units"] == 0
    assert kpis["urgent_fulfilment_pct"] == 100


def test_cp_sat_covers_as_much_as_min_cost_flow_in_every_plan(monkeypatch):
    """Also without any solver time, so the result does not depend on the speed of the computer."""
    plans = []

    def spy(state, strategy, mode, _budget):
        ours = optimize(state, strategy, mode, 0.001)
        flow = optimize(state, Strategy.MIN_COST_FLOW, mode)
        plans.append([sum(u["quantity"] for u in out["unmet"]) for out in (ours, flow)])
        return ours

    monkeypatch.setattr(twin, "optimize", spy)
    monkeypatch.setattr(cp_model.CpSolver, "Solve", lambda *_: cp_model.UNKNOWN)
    sim = _Sim(seeded_state(), Strategy.BLOODMESH, "NORMAL", 0, 12, 6, CompatMode.COMPATIBLE, 2)
    kpis = sim.run()
    assert plans and all(ours <= flow for ours, flow in plans)
    assert kpis["shipments"] > 0
