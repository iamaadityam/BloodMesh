"""API tests for pitch-deck features on the full seeded synthetic network."""

import pytest
from conftest import new_test_store
from fastapi.testclient import TestClient

from backend.app.seed import reset
from backend.app.store import Session as StoreSession

ADMIN = {"X-Role": "NETWORK_ADMIN", "X-Institution-Id": "0"}


def h(role, iid):
    return {"X-Role": role, "X-Institution-Id": str(iid)}


@pytest.fixture
def api():
    from backend.app import main

    store = new_test_store()
    reset(42, store=store)

    def override_db():
        db = StoreSession(store)
        try:
            yield db
        finally:
            db.close()

    old_startup = list(main.app.router.on_startup)
    main.app.router.on_startup.clear()
    main.app.dependency_overrides[main.get_db] = override_db
    with TestClient(main.app) as client:
        yield client
    main.app.dependency_overrides.clear()
    main.app.router.on_startup[:] = old_startup


def run(client, strategy="MIN_COST_FLOW", mode="COMPATIBLE"):
    res = client.post(
        "/api/optimization/run",
        json={"strategy": strategy, "compat_mode": mode, "time_budget_s": 1},
        headers=ADMIN,
    )
    assert res.status_code == 200, res.text
    return res.json()


def test_min_cost_flow_run_has_explainable_breakdown(api):
    out = run(api)
    assert out["solver_status"] == "OPTIMAL"
    assert out["diagnostics"]["solver"] == "ortools_min_cost_flow"
    assert out["allocation_breakdown"], "seed network should produce transfers"
    for row in out["allocation_breakdown"]:
        assert row["units_allocated"] == sum(line["units"] for line in row["lines"])
        assert row["units_allocated"] <= row["units_requested"]
        assert all(line["reason"] for line in row["lines"])
    total_transfer_units = sum(t["quantity"] for t in out["transfers"])
    assert total_transfer_units == sum(r["units_allocated"] for r in out["allocation_breakdown"])


def test_unmet_demand_raises_scoped_donor_alerts(api):
    out = run(api)
    assert out["totals"]["unmet"] > 0
    alerts = api.get("/api/donor-alerts", headers=ADMIN).json()
    assert sum(a["units_needed"] for a in alerts) == out["totals"]["unmet"]
    alert = alerts[0]
    assert alert["eligible_donor_groups"] and alert["collection_sites"]
    own = api.get("/api/donor-alerts", headers=h("HOSPITAL", alert["institution_id"])).json()
    assert {a["institution_id"] for a in own} == {alert["institution_id"]}
    other_hospital = 9 if alert["institution_id"] != 9 else 10
    blocked = api.post(
        f"/api/donor-alerts/{alert['id']}/status",
        json={"status": "RESOLVED"},
        headers=h("HOSPITAL", other_hospital),
    )
    assert blocked.status_code == 403
    done = api.post(
        f"/api/donor-alerts/{alert['id']}/status", json={"status": "RESOLVED"}, headers=ADMIN
    )
    assert done.status_code == 200 and done.json()["status"] == "RESOLVED"
    # Re-running does not duplicate alerts for the same request.
    run(api)
    again = api.get("/api/donor-alerts", headers=ADMIN).json()
    assert len({a["request_id"] for a in again}) == len(again)


def test_baseline_runs_do_not_raise_donor_alerts(api):
    run(api, strategy="NEAREST_FIRST")
    assert api.get("/api/donor-alerts", headers=ADMIN).json() == []


def test_shadow_mode_records_but_blocks_approval(api):
    assert (
        api.put(
            "/api/network/settings", json={"shadow_mode": True}, headers=h("HOSPITAL", 9)
        ).status_code
        == 403
    )
    s = api.put("/api/network/settings", json={"shadow_mode": True}, headers=ADMIN)
    assert s.status_code == 200 and s.json()["shadow_mode"] is True
    out = run(api)
    assert out["shadow_mode"] is True and out["transfers"]
    t = out["transfers"][0]
    res = api.post(f"/api/transfers/{t['id']}/approve", json={"settlement": "FEE"}, headers=ADMIN)
    assert res.status_code == 409 and res.json()["error"]["code"] == "shadow_mode"
    api.put("/api/network/settings", json={"shadow_mode": False}, headers=ADMIN)
    ok = api.post(f"/api/transfers/{t['id']}/approve", json={"settlement": "FEE"}, headers=ADMIN)
    assert ok.status_code == 200 and ok.json()["status"] == "APPROVED"


def test_network_settings_traffic_changes_routing(api):
    before = run(api)
    api.put("/api/network/settings", json={"traffic_multiplier": 3.0}, headers=ADMIN)
    after = run(api)

    def eta(o):
        return {(t["source_id"], t["destination_id"]): t["eta_minutes"] for t in o["transfers"]}

    shared = eta(before).keys() & eta(after).keys()
    assert shared and all(eta(after)[k] > eta(before)[k] for k in shared)


def test_inventory_feed_is_idempotent_and_scoped(api):
    csv = (
        "external_ref,component,blood_group,quantity,collected_at,screening_status,phenotype_tags\n"
        "LIMS-001,RBC,O-,4,2026-12-08T08:00:00,CLEARED,KELL_NEG\n"
        "LIMS-002,PLATELETS,A+,2,2026-12-08T08:00:00,,\n"
        "LIMS-003,RBC,Z+,1,2026-12-08T08:00:00,CLEARED,\n"
    )
    first = api.post(
        "/api/connectors/inventory-feed",
        json={"institution_id": 1, "csv": csv},
        headers=h("BLOOD_BANK", 1),
    )
    assert first.status_code == 200, first.text
    body = first.json()
    assert (body["created"], body["updated"], len(body["rejected"])) == (2, 0, 1)
    second = api.post(
        "/api/connectors/inventory-feed",
        json={
            "institution_id": 1,
            "records": [
                {
                    "external_ref": "LIMS-001",
                    "component": "RBC",
                    "blood_group": "O-",
                    "quantity": 6,
                    "collected_at": "2026-12-08T08:00:00",
                }
            ],
        },
        headers=h("BLOOD_BANK", 1),
    ).json()
    assert (second["created"], second["updated"]) == (0, 1)
    inv = api.get("/api/inventory?institution_id=1", headers=h("BLOOD_BANK", 1)).json()
    synced = [b for b in inv if b["blood_group"] == "O-" and b["quantity_total"] == 6]
    assert len(synced) == 1
    denied = api.post(
        "/api/connectors/inventory-feed",
        json={"institution_id": 2, "csv": csv},
        headers=h("BLOOD_BANK", 1),
    )
    assert denied.status_code == 403


def test_new_plan_supersedes_unapproved_recommendations(api):
    first = run(api)
    second = run(api)
    rows = api.get("/api/transfers", headers=ADMIN).json()
    status = {t["id"]: t["status"] for t in rows}
    assert first["transfers"] and second["transfers"]
    assert all(status[t["id"]] == "EXPIRED" for t in first["transfers"])
    assert all(status[t["id"]] == "RECOMMENDED" for t in second["transfers"])
    pending = api.get("/api/dashboard", headers=ADMIN).json()["pending_transfers"]
    assert pending == len(second["transfers"])
