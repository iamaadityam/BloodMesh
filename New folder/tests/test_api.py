from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from backend.app.api.main import app
from backend.app.config import iso, now

A = {"X-Role": "NETWORK_ADMIN"}


def bank(i):
    return {"X-Role": "BLOOD_BANK", "X-Institution-Id": str(i)}


def hospital(i):
    return {"X-Role": "HOSPITAL", "X-Institution-Id": str(i)}


c = TestClient(app, base_url="http://testserver/api/")


def post(url, data=None, h=A, code=200):
    res = c.post(url, json=data or {}, headers=h)
    assert res.status_code == code, res.text
    return res.json()


def read(url, h=A, code=200):
    res = c.get(url, headers=h)
    assert res.status_code == code, res.text
    return res.json()


@pytest.fixture(autouse=True)
def reset():
    assert post("demo/reset")["institutions"] == 15


def transfer():
    return next(
        v for v in post("optimization/run")["transfers"] if v["destination_id"] == 9
    )


fee = {"settlement": "FEE"}
ship = {"checklist": dict(packaging_ok=True, cold_chain_ok=True, documents_ok=True)}
receipt = {
    "checklist": dict(visual_inspection_ok=True, temp_ok=True, documents_ok=True)
}


def test_scope():
    read("health", {}, 403)
    read("health", bank(8), 403)
    read("health", hospital(1), 403)
    assert len([i for i in read("institutions") if i["type"] == "BLOOD_BANK"]) == 8
    assert {v["institution_id"] for v in read("requests", hospital(9))} == {9}
    read("requests?institution_id=10", hospital(9), 403)
    read("requests", bank(1), 403)
    read("institutions/10", hospital(9), 403)
    read("inventory", hospital(9), 403)
    read("inventory?institution_id=2", bank(1), 403)
    assert {v["institution_id"] for v in read("inventory", bank(1))} == {1}
    for h in [bank(1), hospital(9)]:
        for path, data in [
            ("optimization/run", {}),
            ("disruptions", dict(type="BANK_DOWN", institution_id=2)),
            ("benchmark/run", dict(scenario="NORMAL")),
            ("demo/reset", {}),
        ]:
            post(path, data, h, 403)
        for url in [
            "optimization",
            "optimization/latest",
            "optimization/1",
            "ledger",
            "audit-logs",
            "benchmark/1",
            "benchmark/1/csv",
        ]:
            read(url, h, 403)


def test_creation():
    data = dict(
        institution_id=8,
        blood_group="A+",
        component="RBC",
        quantity=3,
        urgency="CRITICAL",
        required_by=iso(now() + 6),
    )
    post("requests", data, hospital(9), 403)
    post("requests", data, bank(1), 403)
    assert "id" in post("requests", data, hospital(8))
    sos = post("requests", dict(data, is_sos=True), hospital(8))
    assert set(sos) == {"request", "run"}
    assert all(z["destination_id"] == 8 for z in sos["run"]["transfers"])
    data = dict(
        institution_id=1,
        blood_group="A+",
        component="RBC",
        quantity=3,
        collected_at=iso(now() - 1),
    )
    post("inventory", data, bank(2), 403)
    post("inventory", data, hospital(9), 403)
    b = post("inventory", data, bank(1))
    for h, code in [(bank(2), 403), (hospital(8), 403), (bank(1), 200)]:
        assert (
            c.patch(
                f"inventory/{b['id']}", json=dict(quantity_available=2), headers=h
            ).status_code
            == code
        )


def test_transition_roles():
    z = transfer()
    path = f"transfers/{z['id']}/"
    for action, body in [
        ("approve", fee),
        ("dispatch", ship),
        ("reject", {}),
        ("cancel", {}),
    ]:
        for h in [bank(2), hospital(9)]:
            post(path + action, body, h, 403)
    for h in [bank(1), hospital(8)]:
        post(path + "receive", receipt, h, 403)
    assert all(v["source_id"] == 1 for v in read("transfers", bank(1)))
    assert all(v["destination_id"] == 9 for v in read("transfers", hospital(9)))
    read("transfers?institution_id=8", hospital(9), 403)
    post(path + "reject", {}, bank(1))


@pytest.mark.parametrize("settlement", ["FEE", "CREDIT"])
def test_lifecycle(settlement):
    r = post(
        "requests",
        dict(
            institution_id=9,
            component="PLATELETS",
            blood_group="A+",
            quantity=4,
            urgency="CRITICAL",
            required_by=iso(now() + 2),
            required_phenotype_tags=["KELL_NEG"],
        ),
        hospital(9),
    )
    z = next(
        z
        for z in post("optimization/run")["transfers"]
        if z["request_ids"] == [r["id"]]
    )
    path = f"transfers/{z['id']}/"
    before = read("dashboard")
    for _ in range(2):
        post(path + "approve", dict(settlement=settlement), bank(1))
    assert read("ledger")["total_fees_inr"] == (
        z["processing_fee_inr"] if settlement == "FEE" else 0
    )
    assert read("ledger")["pairs"][0]["units_owed_to_from"] == (
        z["quantity"] if settlement == "CREDIT" else 0
    )
    post(
        path + "dispatch",
        {"checklist": dict(ship["checklist"], documents_ok=False)},
        bank(1),
        422,
    )
    assert post(path + "dispatch", ship, bank(1))["batch_ids"] == z["batch_ids"]
    for _ in range(2):
        post(path + "receive", receipt, hospital(9))
    after = read("dashboard")
    assert (
        after["total_units"] == before["total_units"]
        and after["unmet_units"] == before["unmet_units"] - z["quantity"]
    )
    assert read("requests", hospital(9))[-1]["status"] == "FULFILLED"


def test_concurrent():
    z = transfer()
    other = transfer()

    def approve(v):
        return c.post(
            f"transfers/{v['id']}/approve", json=fee, headers=bank(1)
        ).status_code

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(approve, [z, other])) == [200, 409]
    winner = read("transfers?status=APPROVED")[0]
    post(f"transfers/{winner['id']}/cancel", {}, bank(1))
    assert read("ledger")["pairs"] == []
    assert all(v["quantity_reserved"] == 0 for v in read("inventory"))


def test_stale():
    z = transfer()
    url = f"inventory/{z['batch_ids'][0]}"
    assert c.patch(url, json={"quantity_available": -1}, headers=A).status_code == 422
    assert (
        c.patch(url, json={"screening_status": "TESTING"}, headers=A).status_code == 200
    )
    post(f"transfers/{z['id']}/approve", fee, A, 409)


def test_history():
    read("optimization/latest", A, 404)
    z = transfer()
    post(f"transfers/{z['id']}/approve", fee)
    preview = post("disruptions", dict(type="BANK_DOWN", institution_id=1))
    assert read("optimization/latest") == preview["after_run"]
    assert read("optimization?limit=1")[0]["id"] == 2
    assert read("institutions/1")["operating_status"] == "OPERATIONAL"
    assert read("transfers?status=APPROVED")[0]["id"] == z["id"]
    assert read("risks")["projected_shortages"]
    assert (
        post("optimization/run", dict(use_forecast=True))["solver_status"] == "OPTIMAL"
    )


def test_bench():
    before = read("inventory")
    result = post("benchmark/run", dict(scenario="NORMAL", seeds=1, horizon_hours=6))
    url = f"benchmark/{result['id']}"
    assert (
        read(url) == result
        and "Simulated on synthetic data" in c.get(url + "/csv", headers=A).text
    )
    assert [v["quantity_available"] for v in before] == [
        v["quantity_available"] for v in read("inventory")
    ]
    post("benchmark/run", dict(scenario="ALL", seeds=51), A, 422)


def test_offline_docs():
    page = c.get("http://testserver/docs")
    assert (
        page.status_code == 200
        and "/api/optimization/latest" in page.text
        and "cdn." not in page.text
    )


def test_expired_releases(monkeypatch):
    from backend.app.api import main

    z = transfer()
    post(f"transfers/{z['id']}/approve", fee)
    t = now()
    monkeypatch.setattr(main, "now", lambda: t + 24)
    assert any(v["id"] == z["id"] for v in read("transfers?status=EXPIRED"))
    assert not any(v["quantity_reserved"] for v in read("inventory"))


def test_ledger_and_disruptions():
    z = transfer()
    path = f"transfers/{z['id']}/"
    post(path + "approve", fee)
    post(path + "dispatch", ship)
    for body in [
        dict(type="TRAFFIC", traffic_multiplier=3),
        dict(type="ROUTE_BLOCKED", from_id=2, to_id=8),
    ]:
        preview = post("disruptions", body)
        assert (
            preview["diff"]["summary"]
            and read("transfers?status=DISPATCHED")[0]["id"] == z["id"]
        )
        if preview["after_run"]["transfers"]:
            post(
                f"transfers/{preview['after_run']['transfers'][0]['id']}/approve",
                fee,
                A,
                409,
            )


def test_property_and_local():
    for strategy in ["INDEPENDENT", "FEFO_ONLY", "NEAREST_FIRST", "BLOODMESH"]:
        r = post("optimization/run", dict(strategy=strategy))
        t = r["totals"]
        assert t["requested"] == t["fulfilled"] + sum(v["quantity"] for v in r["unmet"])
        if strategy == "INDEPENDENT":
            assert not r["transfers"]
