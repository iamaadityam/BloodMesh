"""Rules that keep unsafe, promised or missing blood out of a transfer, checked through the API."""

import threading
from datetime import datetime, timedelta

import httpx
import pytest
from conftest import new_test_store
from fastapi.testclient import TestClient

from backend.app import main
from backend.app.models.entities import (
    BloodRequest,
    DonorAlert,
    Institution,
    InventoryBatch,
    LedgerEntry,
    NetworkSettings,
    OptimizationRun,
    ReservePolicy,
    Transfer,
)
from backend.app.routing.provider import DemoRoutesProvider, GoogleRoutesProvider
from backend.app.seed import reset
from backend.app.store import ConflictError
from backend.app.store import Session as StoreSession
from backend.app.store.firestore_store import FirestoreStore
from backend.app.store.memory_store import MemoryStore

ADMIN = {"X-Role": "NETWORK_ADMIN", "X-Institution-Id": "0"}
BANK = {"X-Role": "BLOOD_BANK", "X-Institution-Id": "1"}
HOSPITAL = {"X-Role": "HOSPITAL", "X-Institution-Id": "2"}
OTHER_HOSPITAL = {"X-Role": "HOSPITAL", "X-Institution-Id": "4"}
DISPATCH = {"checklist": {"cold_chain_ok": True, "packaging_ok": True, "documents_ok": True}}
RECEIVE = {"checklist": {"visual_inspection_ok": True, "temp_ok": True, "documents_ok": True}}


class Network:
    """Banks 1 and 3, hospitals 2 and 4, no stock. Every helper saves at once."""

    def __init__(self, client, store):
        self.client, self.store = client, store

    def save(self, *objs):
        db = StoreSession(self.store)
        db.add_all(objs)
        db.commit()
        return objs[0].id

    def change(self, model, ident, **values):
        db = StoreSession(self.store)
        row = db.get(model, ident)
        for key, value in values.items():
            setattr(row, key, value)
        db.commit()

    def read(self, model, ident):
        return StoreSession(self.store).get(model, ident)

    def all(self, model):
        return StoreSession(self.store).all(model)

    def batch(self, units, at=1, group="A+", component="RBC", days=20, **more):
        now = datetime.utcnow()
        return self.save(
            InventoryBatch(
                institution_id=at,
                component=component,
                blood_group=group,
                quantity_total=units,
                quantity_available=units,
                collected_at=now - timedelta(days=1),
                expires_at=now + timedelta(days=days),
                **more,
            )
        )

    def request(self, units, at=2, group="A+", hours=12, urgency="URGENT", **more):
        return self.save(
            BloodRequest(
                institution_id=at,
                blood_group=group,
                quantity_requested=units,
                urgency=urgency,
                required_by=datetime.utcnow() + timedelta(hours=hours),
                **more,
            )
        )

    def transfer(self, *lines, group="A+", at=1, to=2, component="RBC"):
        """A proposal made of (batch, request, units) lines."""
        self.save(OptimizationRun(id=f"run-{len(self.all(OptimizationRun))}"))
        return self.save(
            Transfer(
                run_id="run-0",
                source_id=at,
                destination_id=to,
                component=component,
                blood_group=group,
                quantity=sum(q for _, _, q in lines),
                batch_ids=sorted({b for b, _, _ in lines}),
                request_ids=sorted({r for _, r, _ in lines}),
                allocation=[{"batch_id": b, "request_id": r, "quantity": q} for b, r, q in lines],
                eta_minutes=10,
            )
        )

    def floor(self, units, group="A+"):
        self.save(ReservePolicy(institution_id=1, blood_group=group, minimum_reserve=units))

    def post(self, path, body=None, who=ADMIN):
        return self.client.post(f"/api/{path}", json=body or {}, headers=who)

    def get(self, path, who=ADMIN):
        res = self.client.get(f"/api/{path}", headers=who)
        assert res.status_code == 200, res.text
        return res.json()

    def approve(self, transfer_id, who=ADMIN):
        return self.post(f"transfers/{transfer_id}/approve", {"settlement": "FEE"}, who)

    def dispatch(self, transfer_id):
        return self.post(f"transfers/{transfer_id}/dispatch", DISPATCH)

    def receive(self, transfer_id):
        return self.post(f"transfers/{transfer_id}/receive", RECEIVE)

    def plan(self, strategy="MIN_COST_FLOW"):
        res = self.post("optimization/run", {"strategy": strategy, "time_budget_s": 1})
        assert res.status_code == 200, res.text
        return res.json()

    def feed(self, *records, who=BANK, at=1):
        res = self.post(
            "connectors/inventory-feed", {"institution_id": at, "records": records}, who
        )
        assert res.status_code == 200, res.text
        return res.json()

    def fed_batch(self, ref):
        return next(b for b in self.all(InventoryBatch) if b.external_ref == ref)


def serve(store):
    def override_db():
        db = StoreSession(store)
        try:
            yield db
        finally:
            db.close()

    main.app.dependency_overrides[main.get_db] = override_db


@pytest.fixture
def client():
    startup = list(main.app.router.on_startup)
    main.app.router.on_startup.clear()
    with TestClient(main.app, raise_server_exceptions=False) as test_client:
        yield test_client
    main.app.dependency_overrides.clear()
    main.app.router.on_startup[:] = startup


@pytest.fixture
def net(client):
    store = new_test_store()
    serve(store)
    network = Network(client, store)
    network.save(
        *(
            Institution(id=i, name=f"Site {i}", type=kind, lat=28.6 + i / 100, lng=77.2)
            for i, kind in [(1, "BLOOD_BANK"), (2, "HOSPITAL"), (3, "BLOOD_BANK"), (4, "HOSPITAL")]
        )
    )
    return network


@pytest.fixture
def demo(client):
    store = new_test_store()
    reset(42, store=store)
    serve(store)
    return Network(client, store)


def feed_row(ref="L1", **values):
    collected = (datetime.utcnow() - timedelta(days=1)).isoformat()
    row = {"external_ref": ref, "component": "RBC", "blood_group": "A+", "quantity": 10}
    return {**row, "collected_at": collected, "screening_status": "CLEARED", **values}


def before_next_read(store, model, action):
    """Let another user's change land after the transfer was read and before its ``model`` is."""
    real = store.get

    def get(collection, doc_id):
        if collection == model.__collection__:
            store.get = real
            action()
        return real(collection, doc_id)

    store.get = get


def before_next_commit(store, action):
    """Let another user's change land after this one was checked and before it is saved."""
    real = store.commit

    def commit(writes, expect):
        store.commit = real
        action()
        real(writes, expect)

    store.commit = commit


# ---- Dispatch ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("model", "at", "change"),
    [
        (InventoryBatch, "batch", {"screening_status": "QUARANTINED"}),
        (InventoryBatch, "batch", {"expires_at": datetime(2020, 1, 1)}),
        (InventoryBatch, "batch", {"blood_group": "B+"}),
        (InventoryBatch, "batch", {"phenotype_tags": []}),
        (BloodRequest, "request", {"required_by": datetime(2020, 1, 1)}),
        (Institution, 2, {"operating_status": "UNAVAILABLE"}),
        (Institution, 1, {"licence_valid": False}),
    ],
)
def test_units_do_not_leave_when_the_approval_no_longer_holds(net, model, at, change):
    ids = {
        "batch": net.batch(5, phenotype_tags=["KELL_NEG"]),
        "request": net.request(2, required_phenotype_tags=["KELL_NEG"]),
    }
    transfer = net.transfer((ids["batch"], ids["request"], 2))
    assert net.approve(transfer).status_code == 200
    net.change(model, ids.get(at, at), **change)

    res = net.dispatch(transfer)

    assert res.status_code == 409
    assert res.json()["error"]["code"] == "stale_recommendation"
    assert "Cancel this transfer" in res.json()["error"]["message"]
    assert net.read(Transfer, transfer).status == "APPROVED"
    assert net.read(InventoryBatch, ids["batch"]).quantity_reserved == 2
    assert net.post(f"transfers/{transfer}/cancel").status_code == 200
    assert net.read(InventoryBatch, ids["batch"]).quantity_available == 5


def test_a_batch_whose_group_changed_does_not_leave_even_if_the_new_one_would_fit(net):
    batch = net.batch(5, group="O-")
    transfer = net.transfer((batch, net.request(2), 2), group="O-")
    net.change(OptimizationRun, "run-0", compat_mode="COMPATIBLE")
    assert net.approve(transfer).status_code == 200
    net.change(InventoryBatch, batch, blood_group="A-")
    res = net.dispatch(transfer)
    assert res.status_code == 409 and "different component" in res.json()["error"]["message"]


@pytest.mark.parametrize(
    "change",
    [
        {"screening_status": "QUARANTINED"},
        {"expires_at": datetime(2020, 1, 1)},
        {"phenotype_tags": []},
    ],
)
def test_units_recalled_on_the_way_do_not_count_as_delivered(net, change):
    batch = net.batch(5, phenotype_tags=["KELL_NEG"])
    request = net.request(2, required_phenotype_tags=["KELL_NEG"])
    transfer = net.transfer((batch, request, 2))
    assert net.approve(transfer).status_code == net.dispatch(transfer).status_code == 200
    net.change(InventoryBatch, batch, **change)
    res = net.receive(transfer)
    assert res.status_code == 200 and res.json()["units_unusable"] == 2
    row = net.read(BloodRequest, request)
    assert (row.quantity_fulfilled, row.status) == (0, "OPEN")
    assert net.plan()["totals"]["requested"] == 2


@pytest.mark.parametrize(
    ("approved", "first", "second", "code", "message"),
    [
        (False, "approve", "approve", 200, None),
        (True, "dispatch", "dispatch", 200, None),
        (True, "cancel", "cancel", 200, None),
        (True, "dispatch", "cancel", 409, "A dispatched transfer cannot be rejected or cancelled"),
        (True, "cancel", "dispatch", 409, "Transfer must be approved before dispatch"),
    ],
)
def test_second_of_two_users_on_one_transfer_hears_what_is_true(
    net, approved, first, second, code, message
):
    transfer = net.transfer((net.batch(4), net.request(4), 4))
    if approved:
        assert net.approve(transfer).status_code == 200
    act = {
        "approve": net.approve,
        "dispatch": net.dispatch,
        "cancel": lambda t: net.post(f"transfers/{t}/cancel"),
    }
    before_next_read(net.store, InventoryBatch, lambda: act[first](transfer))
    res = act[second](transfer)
    assert res.status_code == code, res.text
    assert message is None or res.json()["error"]["message"] == message


# ---- Approval ---------------------------------------------------------------------------------


def test_received_units_keep_the_type_that_was_sent(net):
    batch = net.batch(5)
    transfer = net.transfer((batch, net.request(2), 2))
    assert net.approve(transfer).status_code == net.dispatch(transfer).status_code == 200
    net.change(InventoryBatch, batch, blood_group="B-", component="PLATELETS")
    assert net.receive(transfer).status_code == 200
    (arrived,) = (b for b in net.all(InventoryBatch) if b.institution_id == 2)
    assert (arrived.component, arrived.blood_group, arrived.quantity_total) == ("RBC", "A+", 2)


def test_reserve_counts_only_stock_that_can_be_used(net):
    net.floor(2)
    batch, other, request = net.batch(5), net.batch(10), net.request(4)
    expired = net.batch(10, days=-1)
    transfer = net.transfer((batch, request, 4))
    net.change(InventoryBatch, other, screening_status="QUARANTINED")
    res = net.approve(transfer)
    assert res.status_code == 409 and "reserve" in res.json()["error"]["message"]
    net.change(InventoryBatch, other, screening_status="CLEARED")
    assert net.approve(transfer).status_code == 200
    assert net.read(InventoryBatch, expired).quantity_available == 10


def test_lines_that_share_a_batch_are_added_up(net):
    batch, _other = net.batch(6), net.batch(9)
    transfer = net.transfer((batch, net.request(3), 3), (batch, net.request(3), 3))
    net.change(InventoryBatch, batch, quantity_available=5, quantity_total=5)
    res = net.approve(transfer)
    assert res.status_code == 409, res.text
    assert "Batch stock" in res.json()["error"]["message"]


@pytest.mark.parametrize("other_bank", [1, 3])
def test_overlapping_approvals_do_not_fill_a_request_twice(net, other_bank):
    request = net.request(4)
    first = net.transfer((net.batch(9), request, 4))
    second = net.transfer((net.batch(9, at=other_bank), request, 4), at=other_bank)
    before_next_commit(net.store, lambda: net.approve(second))
    res = net.approve(first)
    assert res.status_code == 409
    assert res.json()["error"]["message"] == "Request demand is already allocated"
    assert net.read(Transfer, second).status == "APPROVED"
    assert sum(b.quantity_reserved for b in net.all(InventoryBatch)) == 4


def test_overlapping_approvals_do_not_break_the_reserve(net):
    net.floor(5)
    first = net.transfer((net.batch(5), net.request(4), 4))
    second = net.transfer((net.batch(5), net.request(4), 4))
    before_next_commit(net.store, lambda: net.approve(second))
    res = net.approve(first)
    assert res.status_code == 409 and "reserve" in res.json()["error"]["message"]
    assert sum(b.quantity_available for b in net.all(InventoryBatch)) == 6


def test_overlapping_approvals_that_both_fit_are_both_saved(net):
    batch = net.batch(9)
    first = net.transfer((batch, net.request(4), 4))
    second = net.transfer((batch, net.request(4), 4))
    before_next_commit(net.store, lambda: net.approve(second))
    assert net.approve(first).status_code == 200
    assert net.read(InventoryBatch, batch).quantity_reserved == 8


class OtherServer(MemoryStore):
    """Shares the data of a store, but keeps every list it has read, like a Firestore cache."""

    def __init__(self, store):
        super().__init__()
        self._data, self._counters, self._lock = store._data, store._counters, store._lock
        self.lists = {}

    def list(self, collection, fresh=False):
        if fresh or collection not in self.lists:
            self.lists[collection] = super().list(collection)
        return self.lists[collection]


@pytest.fixture
def in_memory(net):
    if not isinstance(net.store, MemoryStore):
        pytest.skip("imitates a second server on the in-memory store")


def test_cancelling_on_another_server_also_removes_the_fee(net, in_memory):
    transfer = net.transfer((net.batch(4), net.request(4), 4))
    other = OtherServer(net.store)
    other.list(LedgerEntry.__collection__)
    assert net.approve(transfer).status_code == 200
    assert net.get("ledger")["total_fees_inr"] > 0
    serve(other)
    assert net.post(f"transfers/{transfer}/cancel").status_code == 200
    serve(net.store)
    assert net.get("ledger")["total_fees_inr"] == 0


def test_approval_sees_what_another_server_has_just_approved(net, in_memory):
    net.floor(5, group="B+")
    request = net.request(4)
    same_request = [net.transfer((net.batch(9), request, 4)) for _ in range(2)]
    same_stock = [
        net.transfer((net.batch(5, group="B+"), net.request(4, group="B+"), 4), group="B+")
        for _ in range(2)
    ]
    both_fit = [
        net.transfer((net.batch(9, group="O+"), net.request(4, group="O+"), 4), group="O+")
        for _ in range(2)
    ]
    other = OtherServer(net.store)
    for model in (Transfer, InventoryBatch):
        other.list(model.__collection__)
    assert net.approve(same_request[0]).status_code == 200
    assert net.approve(same_stock[0]).status_code == 200
    assert net.approve(both_fit[0]).status_code == 200
    serve(other)
    assert net.approve(both_fit[1]).status_code == 200
    assert net.approve(same_request[1]).status_code == 409
    assert net.approve(same_stock[1]).status_code == 409


# ---- Plans ------------------------------------------------------------------------------------


def test_two_first_plans_at_once_leave_one_set_of_proposals(net):
    net.batch(9)
    net.request(4)
    before_next_commit(net.store, net.plan)
    assert net.post("optimization/run", {"strategy": "MIN_COST_FLOW"}).status_code == 200
    assert [t.quantity for t in net.all(Transfer) if t.status == "RECOMMENDED"] == [4]


def test_two_later_plans_at_once_leave_one_set_of_proposals(net):
    net.batch(9)
    net.request(4)
    (transfer,) = net.plan()["transfers"]
    assert net.post(f"transfers/{transfer['id']}/reject").status_code == 200
    before_next_commit(net.store, net.plan)
    assert net.post("optimization/run", {"strategy": "MIN_COST_FLOW"}).status_code == 200
    assert [t.quantity for t in net.all(Transfer) if t.status == "RECOMMENDED"] == [4]


@pytest.mark.parametrize("planned_before", [False, True])
@pytest.mark.parametrize(
    ("path", "body"),
    [("optimization/run", {"strategy": "MIN_COST_FLOW"}), ("disruptions", {"type": "TRAFFIC"})],
)
def test_slow_plan_does_not_drop_an_sos_sent_meanwhile(
    net, monkeypatch, path, body, planned_before
):
    net.batch(30)
    net.request(1, at=4)
    if planned_before:
        (transfer,) = net.plan()["transfers"]
        assert net.post(f"transfers/{transfer['id']}/reject").status_code == 200
    real = main.optimize

    def slow(*args):
        monkeypatch.setattr(main, "optimize", real)
        assert [t["quantity"] for t in sos(net, HOSPITAL, 5).json()["run"]["transfers"]] == [5]
        return real(*args)

    monkeypatch.setattr(main, "optimize", slow)
    assert net.post(path, body).status_code == 200
    assert sorted(t.quantity for t in net.all(Transfer) if t.status == "RECOMMENDED") == [1, 5]


def test_plan_does_not_count_units_that_are_approved_while_it_reads(net):
    net.batch(9)
    net.request(4)
    (transfer,) = net.plan()["transfers"]
    net.request(9, at=4)
    real = net.store.list
    reads = []

    def read(collection, fresh=False):
        if collection in (InventoryBatch.__collection__, Transfer.__collection__):
            reads.append(collection)
            if len(reads) == 2:
                assert net.approve(transfer["id"]).status_code == 200
        return real(collection, fresh=fresh)

    net.store.list = read
    run = net.plan()
    net.store.list = real
    assert sum(t["quantity"] for t in run["transfers"]) == 5
    assert [net.approve(t["id"]).status_code for t in run["transfers"]] == [200]


def test_absurd_traffic_is_refused(net):
    body = {"type": "TRAFFIC", "traffic_multiplier": 1e9}
    assert net.post("disruptions", body).status_code == 422


def test_plan_sees_requests_another_server_has_just_saved(net, in_memory):
    net.batch(9)
    other = OtherServer(net.store)
    for model in (BloodRequest, InventoryBatch, Transfer):
        other.list(model.__collection__)
    net.request(4)
    serve(other)
    assert net.plan()["totals"]["fulfilled"] == 4


@pytest.mark.parametrize("year", [3500, 9999])
def test_dates_far_away_do_not_stop_planning(net, year):
    far = datetime(year, 12, 31)
    net.feed(feed_row(expires_at=far.isoformat()))
    net.request(3)
    net.change(BloodRequest, net.request(2), required_by=far)
    for strategy in ("MIN_COST_FLOW", "BLOODMESH", "NEAREST_FIRST", "FEFO_ONLY"):
        assert net.plan(strategy)["totals"]["fulfilled"] == 5
    assert net.post("disruptions", {"type": "TRAFFIC"}).status_code == 200
    assert sos(net, HOSPITAL).json()["run"]["transfers"]
    benchmark = {"scenario": "NORMAL", "seeds": 1, "compat_mode": "STRICT", "horizon_hours": 24}
    assert net.post("benchmark/run", benchmark).status_code == 200


def test_explanations_subtract_every_transfer_of_the_plan(net):
    net.batch(10)
    net.request(3)
    net.request(3, at=4)
    texts = [t["explanation"] for t in net.plan()["transfers"]]
    assert len(texts) == 2 and all("remains 4;" in text for text in texts)


# ---- SOS --------------------------------------------------------------------------------------


def sos(net, who, units=2, **values):
    deadline = (datetime.utcnow() + timedelta(hours=8)).isoformat()
    body = {"institution_id": int(who["X-Institution-Id"]), "component": "RBC", "is_sos": True}
    body |= {"blood_group": "A+", "quantity": units, "urgency": "CRITICAL"}
    return net.post("requests", {**body, "required_by": deadline, **values}, who)


def test_sos_requests_sent_together_all_get_a_plan(net):
    net.batch(30)
    net.request(1)
    net.plan()
    together = threading.Barrier(4)
    answers = []

    def send(who):
        together.wait()
        answers.append(sos(net, who))

    threads = [threading.Thread(target=send, args=(who,)) for who in (HOSPITAL, OTHER_HOSPITAL) * 2]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert [a.status_code for a in answers] == [200] * 4
    assert all(a.json()["run"] for a in answers)
    assert len([r for r in net.all(BloodRequest) if r.is_sos]) == 4
    proposed = [t.quantity for t in net.all(Transfer) if t.status == "RECOMMENDED"]
    assert sum(proposed) == 1 + 4 * 2


def test_sos_is_planned_again_when_an_approval_gets_in_first(net):
    net.batch(9)
    net.request(4)
    waiting = net.plan()["transfers"][0]["id"]
    real, commits = net.store.commit, []

    def commit(writes, expect):
        commits.append(writes)
        if len(commits) == 2:  # the request is saved first, then its plan
            net.store.commit = real
            assert net.approve(waiting).status_code == 200
        real(writes, expect)

    net.store.commit = commit
    res = sos(net, HOSPITAL)
    assert res.status_code == 200
    assert [t["quantity"] for t in res.json()["run"]["transfers"]] == [2]
    assert net.read(Transfer, waiting).status == "APPROVED"


def test_sos_that_cannot_be_planned_is_still_reported_as_saved(net, monkeypatch):
    def refuse(*_args, **_kwargs):
        raise ConflictError("busy")

    monkeypatch.setattr(main, "create_run", refuse)
    res = sos(net, HOSPITAL)
    assert res.status_code == 200
    assert res.json()["run"] is None
    assert net.read(BloodRequest, res.json()["request"]["id"]).is_sos


def test_sos_answer_holds_only_the_hospitals_own_part(net):
    net.batch(20)
    net.batch(5, at=3, group="B-")
    net.request(5, at=4)
    net.request(8, at=4, group="B-")
    run = sos(net, HOSPITAL, units=25).json()["run"]
    everything = net.get("optimization/latest")
    assert everything["id"] == run["id"]
    assert {t["destination_id"] for t in everything["transfers"]} == {2, 4}
    for key in ("unmet", "allocation_breakdown", "donor_alerts"):
        assert {row["institution_id"] for row in everything[key]} == {2, 4}
    assert run["transfers"] and run["unmet"] and run["allocation_breakdown"] and run["donor_alerts"]
    assert {t["destination_id"] for t in run["transfers"]} == {2}
    for key in ("unmet", "allocation_breakdown", "donor_alerts"):
        assert {row["institution_id"] for row in run[key]} == {2}
    assert "totals" not in run and "diagnostics" not in run
    whole = sos(net, ADMIN, institution_id=2).json()["run"]
    assert "totals" in whole and {u["institution_id"] for u in whole["unmet"]} == {2, 4}


# ---- Times ------------------------------------------------------------------------------------


def test_times_with_an_offset_are_converted_to_utc(net):
    ist = {"component": "PLATELETS", "blood_group": "A+", "quantity": 2}
    ist |= {"collected_at": "2026-12-01T10:00:00+05:30", "expires_at": "2026-12-04T10:00:00+05:30"}
    created = net.post("inventory", {"institution_id": 1, **ist}, BANK).json()
    assert created["collected_at"] == "2026-12-01T04:30:00"
    assert created["expires_at"] == "2026-12-04T04:30:00"
    net.feed({"external_ref": "L1", **ist})
    assert net.fed_batch("L1").expires_at == datetime(2026, 12, 4, 4, 30)
    due = datetime.utcnow().replace(microsecond=0) + timedelta(hours=9)
    local = f"{(due + timedelta(hours=5, minutes=30)).isoformat()}+05:30"
    body = {"institution_id": 2, "component": "RBC", "blood_group": "A+", "quantity": 1}
    res = net.post("requests", {**body, "urgency": "URGENT", "required_by": local}, HOSPITAL)
    assert res.json()["required_by"] == due.isoformat()


def test_stock_added_without_a_collection_time_is_collected_now(net):
    stock = {"institution_id": 1, "component": "PLATELETS", "blood_group": "A+", "quantity": 2}
    row = net.post("inventory", stock, BANK).json()
    age = datetime.utcnow() - datetime.fromisoformat(row["collected_at"])
    assert timedelta(0) <= age < timedelta(minutes=1)


def test_deadlines_in_the_past_and_collections_in_the_future_are_refused(net):
    late = sos(net, HOSPITAL, required_by=(datetime.utcnow() - timedelta(minutes=5)).isoformat())
    assert late.status_code == 422 and "deadline" in late.json()["error"]["message"]
    assert net.all(BloodRequest) == []
    tomorrow = (datetime.utcnow() + timedelta(days=1)).isoformat()
    stock = {"institution_id": 1, "component": "PLATELETS", "blood_group": "A+", "quantity": 2}
    early = net.post("inventory", {**stock, "collected_at": tomorrow}, BANK)
    assert early.status_code == 422 and "collection" in early.json()["error"]["message"]
    row = net.feed(feed_row(collected_at=tomorrow))["rejected"]
    assert [r["error"] for r in row] == ["collection in the future"]
    assert net.all(InventoryBatch) == []


# ---- Stock feed -------------------------------------------------------------------------------


def test_feed_cannot_change_the_type_of_units_promised_to_a_hospital(net):
    net.feed(feed_row(), feed_row("L2"))
    batch = net.fed_batch("L1").id
    transfer = net.transfer((batch, net.request(4), 4))
    assert net.approve(transfer).status_code == 200
    for step in (None, net.dispatch):
        if step:
            assert step(transfer).status_code == 200
        out = net.feed(feed_row(blood_group="B-"), feed_row("L2", blood_group="B-"))
        assert [r["external_ref"] for r in out["rejected"]] == ["L1"]
        assert net.read(InventoryBatch, batch).blood_group == "A+"
    assert net.receive(transfer).status_code == 200
    assert net.feed(feed_row(blood_group="B-"))["updated"] == 1
    assert {b.blood_group for b in net.all(InventoryBatch) if b.institution_id == 2} == {"A+"}


def test_feed_keeps_what_a_row_leaves_out(net):
    expires = (datetime.utcnow() + timedelta(days=9)).replace(microsecond=0)
    net.feed(feed_row(expires_at=expires.isoformat(), phenotype_tags=["KELL_NEG"]))
    batch = net.fed_batch("L1").id
    assert net.client.patch(
        f"/api/inventory/{batch}", json={"screening_status": "QUARANTINED"}, headers=BANK
    ).is_success
    row = feed_row(quantity=8)
    csv = "external_ref,component,blood_group,quantity,collected_at,screening_status,phenotype_tags"
    csv += f"\nL1,RBC,A+,8,{row['collected_at']},,\nL2,RBC,A+,3,{row['collected_at']},,\n"
    body = {"institution_id": 1, "csv": csv}
    assert net.post("connectors/inventory-feed", body, BANK).json()["updated"] == 1
    kept = net.read(InventoryBatch, batch)
    assert (kept.quantity_total, kept.screening_status) == (8, "QUARANTINED")
    assert (kept.expires_at, kept.phenotype_tags) == (expires, ["KELL_NEG"])
    # Nothing says that a new batch has passed screening, so it cannot be planned yet.
    assert net.fed_batch("L2").screening_status == "TESTING"
    net.feed(feed_row(screening_status="CLEARED"))
    assert net.read(InventoryBatch, batch).screening_status == "CLEARED"


def test_feed_works_out_the_expiry_again_when_it_was_never_given(net):
    net.feed(feed_row(collected_at="2026-12-01T00:00:00"))
    net.feed(feed_row(collected_at="2026-12-03T00:00:00"))
    assert net.fed_batch("L1").expires_at == datetime(2026, 12, 3) + timedelta(days=42)


def test_sending_a_feed_again_does_not_bring_back_units_that_have_left(net):
    net.feed(feed_row(quantity=10))
    batch = net.fed_batch("L1").id
    transfer = net.transfer((batch, net.request(4), 4))
    assert net.approve(transfer).status_code == 200
    assert net.dispatch(transfer).status_code == 200

    def total_after(quantity):
        net.feed(feed_row(quantity=quantity))
        return net.read(InventoryBatch, batch).quantity_total

    assert total_after(10) == 6  # the same file
    assert total_after(10) == 6
    assert total_after(100) == 96  # a typing error, and its correction
    assert total_after(10) == 6
    assert total_after(6) == 6  # the bank's own system has recorded the transfer
    assert total_after(5) == 5
    # The next transfer starts from the count as it is now.
    transfer = net.transfer((batch, net.request(2), 2))
    assert net.approve(transfer).status_code == net.dispatch(transfer).status_code == 200
    assert net.read(InventoryBatch, batch).quantity_total == 3
    assert total_after(5) == 3
    assert total_after(3) == 3
    assert total_after(0) == 0


def test_units_used_on_site_before_a_transfer_leaves_are_not_taken_for_it(net):
    net.feed(feed_row(quantity=20))
    batch = net.fed_batch("L1").id
    first = net.transfer((batch, net.request(4), 4))
    second = net.transfer((batch, net.request(2), 2))
    assert net.approve(first).status_code == net.approve(second).status_code == 200
    net.feed(feed_row(quantity=15))  # five were used on site
    for transfer, left in ((first, 11), (second, 9)):
        assert net.dispatch(transfer).status_code == 200
        assert net.read(InventoryBatch, batch).quantity_total == left
    for count, left in ((15, 9), (11, 9), (9, 9), (8, 8)):
        net.feed(feed_row(quantity=count))
        assert net.read(InventoryBatch, batch).quantity_total == left


def test_batches_fed_before_counts_were_kept_are_counted_from_now_on(net):
    batch = net.batch(6, external_ref="L1", quantity_reserved=0)
    transfer = net.transfer((batch, net.request(4), 4))
    assert net.approve(transfer).status_code == 200
    net.change(InventoryBatch, batch, feed_quantity=None, feed_baseline=0)
    assert net.dispatch(transfer).status_code == 200
    net.feed(feed_row(quantity=6))
    assert net.read(InventoryBatch, batch).quantity_total == 2


def test_staff_can_correct_a_count_that_missed_a_recorded_transfer(net):
    net.feed(feed_row(quantity=10))
    batch = net.fed_batch("L1").id
    transfer = net.transfer((batch, net.request(4), 4))
    assert net.approve(transfer).status_code == net.dispatch(transfer).status_code == 200

    def correct(units):
        body = {"quantity_available": units}
        return net.client.patch(f"/api/inventory/{batch}", json=body, headers=BANK).status_code

    assert correct(11) == 409
    assert correct(9) == 200
    net.feed(feed_row(quantity=10))
    assert net.read(InventoryBatch, batch).quantity_available == 9
    net.feed(feed_row(quantity=9))
    assert net.read(InventoryBatch, batch).quantity_available == 9
    assert correct(10) == 409


@pytest.mark.parametrize(
    "row",
    [
        {"quantity": 0},
        {"quantity": -1},
        {"blood_group": "B-"},
        {"collected_at": "2099-01-01T00:00:00"},
        {"expires_at": "2000-01-01T00:00:00"},
    ],
)
def test_a_recalled_batch_is_held_back_even_if_its_row_is_refused(net, row):
    net.feed(feed_row(quantity=10))
    batch = net.fed_batch("L1").id
    transfer = net.transfer((batch, net.request(4), 4))
    assert net.approve(transfer).status_code == 200
    (refused,) = net.feed(feed_row(**row, screening_status="QUARANTINED"))["rejected"]
    assert refused["error"].endswith("; screening status saved")
    assert net.read(InventoryBatch, batch).screening_status == "QUARANTINED"
    assert net.dispatch(transfer).status_code == 409
    (refused,) = net.feed(feed_row(**row, screening_status="CLEARED"))["rejected"]
    assert "saved" not in refused["error"]
    assert net.read(InventoryBatch, batch).screening_status == "QUARANTINED"


def test_a_refused_row_does_not_make_a_batch_look_safer(net):
    net.feed(feed_row(screening_status="REACTIVE"), feed_row(screening_status="TESTING"))
    assert net.fed_batch("L1").screening_status == "REACTIVE"
    (refused,) = net.feed(feed_row(quantity=-1, screening_status="QUARANTINED"))["rejected"]
    assert "saved" not in refused["error"]
    assert net.fed_batch("L1").screening_status == "REACTIVE"


def test_units_that_left_a_batch_without_a_feed_cannot_be_put_back(net):
    batch = net.batch(10)
    transfer = net.transfer((batch, net.request(4), 4))
    assert net.approve(transfer).status_code == net.dispatch(transfer).status_code == 200
    body = {"quantity_available": 10}
    assert net.client.patch(f"/api/inventory/{batch}", json=body, headers=BANK).status_code == 409
    assert net.read(InventoryBatch, batch).quantity_total == 6


def test_two_feeds_at_once_add_a_new_batch_once(net):
    before_next_commit(net.store, lambda: net.feed(feed_row()))
    assert net.feed(feed_row())["updated"] == 1
    assert [b.quantity_total for b in net.all(InventoryBatch)] == [10]


def test_only_the_first_row_for_a_batch_is_used(net):
    out = net.feed(feed_row(quantity=10), feed_row(quantity=5), feed_row("L2"))
    assert out["created"] == 2
    (again,) = out["rejected"]
    assert (again["row"], again["error"]) == (2, "batch listed twice in this file")
    assert net.fed_batch("L1").quantity_total == 10
    nameless = feed_row()
    del nameless["external_ref"]
    for row in net.feed(nameless, nameless)["rejected"]:
        assert "twice" not in row["error"]


def test_csv_files_are_read_whatever_their_line_endings_and_spaces(net):
    def send(csv):
        return net.post("connectors/inventory-feed", {"institution_id": 1, "csv": csv}, BANK)

    row = "RBC,A+,3,2026-12-01T00:00:00,KELL_NEG; LEUKOREDUCED"
    head = "external_ref,component,blood_group,quantity,collected_at,phenotype_tags"
    for end in ("\n", "\r\n", "\r"):
        res = send(end.join([head, f"L{ord(end[-1])}{len(end)},{row}"]))
        assert res.status_code == 200 and res.json()["created"] == 1
    assert {tuple(b.phenotype_tags) for b in net.all(InventoryBatch)} == {
        ("KELL_NEG", "LEUKOREDUCED")
    }
    broken = send(f'{head}\nL9,"' + "x" * 140_000)
    assert broken.status_code == 422 and "read as CSV" in broken.json()["error"]["message"]
    long = send(head + "\n" * 200_001)
    assert long.status_code == 422 and "Send it in parts" in long.json()["error"]["message"]


def test_long_feeds_are_saved_in_parts(net):
    rows = [feed_row(f"L{i}", quantity=1) for i in range(950)] + [feed_row("bad", quantity=-1)]
    out = net.feed(*rows)
    assert (out["created"], out["updated"], len(out["rejected"])) == (950, 0, 1)
    assert out["rejected"][0]["row"] == 951
    assert len(net.all(InventoryBatch)) == 950
    assert net.feed(*rows)["updated"] == 950


# ---- Donor alerts -----------------------------------------------------------------------------


def test_alert_stays_open_until_the_transfers_are_approved(net):
    request = net.request(4)
    net.plan()
    (alert,) = net.get("donor-alerts", HOSPITAL)
    assert (alert["units_needed"], alert["units_awaiting_approval"]) == (4, 0)

    net.batch(3)
    transfer = net.plan()["transfers"][0]["id"]
    (partly,) = net.get("donor-alerts")
    assert (partly["units_needed"], partly["units_awaiting_approval"]) == (1, 3)
    net.batch(9)
    transfer = net.plan()["transfers"][0]["id"]
    (planned,) = net.get("donor-alerts")
    assert planned["id"] == alert["id"]
    assert (planned["units_needed"], planned["units_awaiting_approval"]) == (0, 4)

    assert net.post(f"transfers/{transfer}/reject").status_code == 200
    (rejected,) = net.get("donor-alerts")
    assert (rejected["units_needed"], rejected["units_awaiting_approval"]) == (4, 0)

    transfer = net.plan()["transfers"][0]["id"]
    net.plan("INDEPENDENT")  # takes the proposals away without making new ones
    assert net.get("donor-alerts")[0]["units_awaiting_approval"] == 0
    transfer = net.plan()["transfers"][0]["id"]
    assert net.approve(transfer).status_code == 200
    assert net.get("donor-alerts") == []
    assert [a["status"] for a in net.get("donor-alerts?status=COVERED")] == ["COVERED"]

    assert net.post(f"transfers/{transfer}/cancel").status_code == 200
    (again,) = net.get("donor-alerts")
    assert (again["request_id"], again["units_needed"]) == (request, 4)
    assert len(net.all(DonorAlert)) == 1


def test_alert_does_not_ask_for_units_that_have_arrived(net):
    net.request(4)
    net.batch(3)
    (transfer,) = net.plan()["transfers"]
    for step in (net.approve, net.dispatch, net.receive):
        assert step(transfer["id"]).status_code == 200
        (alert,) = net.get("donor-alerts")
        assert (alert["units_needed"], alert["units_awaiting_approval"]) == (1, 0)


def test_plan_answers_with_the_same_alerts_as_the_alert_list(net):
    net.request(4)
    net.batch(3)
    (alert,) = net.plan()["donor_alerts"]
    assert (alert["units_needed"], alert["units_awaiting_approval"]) == (1, 3)
    assert [alert] == net.get("donor-alerts") == net.get("optimization/latest")["donor_alerts"]


def test_no_donors_are_called_once_the_deadline_has_passed(net):
    request = net.request(4)
    net.plan()
    assert len(net.get("donor-alerts")) == 1
    net.change(BloodRequest, request, required_by=datetime.utcnow() - timedelta(hours=1))
    net.batch(30)
    assert net.get("donor-alerts") == []
    assert len(net.get("donor-alerts?status=EXPIRED")) == 1
    (unmet,) = net.plan()["unmet"]
    assert unmet["reason"] == "The deadline has passed"
    net.change(DonorAlert, 1, status="CANCELLED")
    assert net.plan()["donor_alerts"] == []
    assert len(net.all(DonorAlert)) == 1


def test_alert_names_the_phenotype_donors_must_match(net):
    net.request(2, required_phenotype_tags=["BOMBAY"])
    net.batch(9)
    net.plan()
    (alert,) = net.get("donor-alerts", BANK)
    assert alert["required_phenotype_tags"] == ["BOMBAY"]
    assert "BOMBAY" in alert["reason"]


# ---- Figures ----------------------------------------------------------------------------------


def test_figures_leave_out_stock_that_cannot_be_used(net):
    net.batch(7, days=2)
    net.batch(20, days=-3)
    net.batch(30, days=2, screening_status="QUARANTINED")
    dash = net.get("dashboard", BANK)
    assert (dash["total_units"], dash["near_expiry_units"]) == (7, 7)
    assert sum(row["units"] for row in dash["units_by_group"]) == 7
    assert net.get("institutions", BANK)[0]["total_units"] == 7


def test_facilities_with_open_requests_are_short(demo):
    sites = {i["id"]: i for i in demo.get("institutions")}
    short = {i for i, site in sites.items() if site["status_summary"] == "SHORTAGE"}
    assert short == {9, 10, 11, 12, 13}


def test_risks_follow_the_chosen_horizon(net):
    for days in (0.5, 2, 6):
        net.batch(1, days=days)
    net.batch(1, days=0.5, screening_status="TESTING")
    assert len(net.get("risks?horizon_hours=24")["expiring"]) == 1
    assert len(net.get("risks")["expiring"]) == 2
    assert len(net.get("risks?horizon_hours=168")["expiring"]) == 3
    for hours in (-5, 0, 721):
        res = net.client.get(f"/api/risks?horizon_hours={hours}", headers=ADMIN)
        assert res.status_code == 422


def test_projected_shortages_keep_the_reserve(demo):
    def gaps():
        return {
            (g["institution_id"], g["component"], g["blood_group"]): g["projected_gap_units"]
            for g in demo.get("risks?horizon_hours=120")["projected_shortages"]
        }

    before = gaps()
    policy = next(p for p in demo.all(ReservePolicy) if p.institution_id == 1)
    demo.change(ReservePolicy, policy.id, minimum_reserve=policy.minimum_reserve + 50)
    key = (1, policy.component, policy.blood_group)
    after = gaps()
    assert 45 <= after.pop(key) - before.pop(key, 0) <= 50
    assert after == before


# ---- Settings and set-up ----------------------------------------------------------------------


def test_unknown_routes_are_refused_and_bad_ones_do_no_harm(net):
    def put(*routes):
        return net.client.put(
            "/api/network/settings", json={"blocked_routes": routes}, headers=ADMIN
        )

    assert put([1, 2]).json()["blocked_routes"] == [[1, 2]]
    for bad in ([-1, 2], [1, 99], [2, 2]):
        assert put([1, 2], bad).status_code == 422
    assert net.get("network/settings", HOSPITAL)["blocked_routes"] == [[1, 2]]
    net.change(NetworkSettings, "current", blocked_routes=["-1-2", "3-4"])
    assert net.get("network/settings", HOSPITAL)["blocked_routes"] == [[3, 4]]


@pytest.mark.parametrize("already_seeded", [False, True])
def test_seeding_that_is_interrupted_is_done_again(monkeypatch, already_seeded):
    store = MemoryStore()
    if already_seeded:
        reset(42, store=store)
    real = store.replace_collection

    def fail(collection, docs):
        if collection == BloodRequest.__collection__:
            real(collection, [])  # the old documents go before the new ones are written
            raise OSError("connection lost")
        real(collection, docs)

    store.replace_collection = fail
    with pytest.raises(OSError):
        reset(42, store=store)
    store.replace_collection = real
    monkeypatch.setattr(main, "SessionLocal", lambda: StoreSession(store))
    monkeypatch.setattr("backend.app.seed.get_store", lambda: store)
    main.startup()
    assert len(StoreSession(store).all(BloodRequest)) == 8
    assert len(StoreSession(store).all(Institution)) == 15


def test_no_two_sites_share_a_place(demo):
    places = {(i["lat"], i["lng"]) for i in demo.get("institutions")}
    assert len(places) == 15


class FakeFirestore:
    """The few client calls that listing and wiping use."""

    def __init__(self):
        self.docs, self.reads = {}, 0

    def collection(self, name):
        client = self

        class Ref:
            def __init__(self, doc_id):
                self.key = (name, doc_id)

        class Snapshot:
            def __init__(self, data):
                self.to_dict = lambda: data

        class Collection:
            def list_documents(self, page_size):
                return [Ref(d) for c, d in client.docs if c == name]

            def stream(self):
                client.reads += 1
                return [Snapshot(v) for (c, _), v in client.docs.items() if c == name]

        return Collection()

    def batch(self):
        client = self

        class Batch:
            def delete(self, ref):
                del client.docs[ref.key]

            def commit(self):
                pass

        return Batch()


def test_firestore_lists_can_skip_the_cache_and_test_data_is_removed():
    client = FakeFirestore()
    client.docs = {("test_a", "1"): {"id": 1}, ("test__counters", "a"): {}, ("a", "1"): {"id": 1}}
    store = FirestoreStore(prefix="test_", client=client)
    store.cache_ttl = 60
    assert store.list("a") == store.list("a") == [{"id": 1}] and client.reads == 1
    store.list("a", fresh=True)
    assert client.reads == 2
    store.wipe(["a"])
    assert list(client.docs) == [("a", "1")]
    with pytest.raises(RuntimeError):
        FirestoreStore(prefix="", client=client).wipe(["a"])


# ---- Travel times -----------------------------------------------------------------------------


@pytest.fixture
def google(monkeypatch):
    """Live routing with a pretend Google. Set ``answer`` to what it should send back."""

    class Google:
        calls = 0
        clock = 0.0

        @staticmethod
        def matrix(sites, duration="1200s"):
            route = {"condition": "ROUTE_EXISTS", "distanceMeters": 9000, "duration": duration}
            return [
                {**route, "originIndex": i, "destinationIndex": j}
                for i in range(sites)
                for j in range(sites)
            ]

        answer = matrix

    def handler(request):
        Google.calls += 1
        out = Google.answer(request.read().decode().count("latLng") // 2)
        return out if isinstance(out, httpx.Response) else httpx.Response(200, json=out)

    real = httpx.Client
    transport = httpx.MockTransport(handler)
    monkeypatch.setenv("ROUTING_MODE", "google")
    monkeypatch.setenv("GOOGLE_MAPS_SERVER_API_KEY", "test-key")
    monkeypatch.setattr(httpx, "Client", lambda **kw: real(transport=transport, **kw))
    monkeypatch.setattr(GoogleRoutesProvider, "_matrix_cache", {})
    monkeypatch.setattr(
        "backend.app.routing.provider.monotonic", lambda: Google.clock, raising=False
    )
    return Google


def etas(run):
    return {t["eta_minutes"] for t in run["transfers"]}


@pytest.mark.parametrize("answer", [httpx.Response(429), [], {"error": "quota"}, ["?"]])
def test_estimates_take_over_when_google_fails(net, google, answer):
    google.answer = lambda _sites: answer
    net.batch(9)
    net.request(4)
    run = net.plan()
    assert run["routing_source"] == "estimate_fallback" and len(run["transfers"]) == 1
    for who in (BANK, HOSPITAL):
        assert [t["routing_source"] for t in net.get("transfers", who)] == ["estimate_fallback"]
    for page in ("dashboard", "institutions", "risks"):
        net.get(page)
    google.answer = google.matrix
    assert net.plan()["routing_source"] == "google_live"


def test_live_travel_times_are_kept_for_three_minutes(net, google):
    net.batch(9)
    net.request(4)
    assert etas(net.plan()) == {20}
    google.answer = lambda sites: google.matrix(sites, "3600s")
    google.clock = 170.0
    assert etas(net.plan()) == {20}
    google.clock = 190.0
    assert etas(net.plan()) == {60}


def test_traffic_setting_also_lengthens_live_travel_times(net, google):
    net.batch(9)
    net.request(4)
    assert etas(net.plan()) == {20}
    net.client.put("/api/network/settings", json={"traffic_multiplier": 2}, headers=ADMIN)
    assert etas(net.plan()) == {40}


def test_routes_without_a_duration_are_not_used():
    parse = GoogleRoutesProvider.parse_element
    route = {"condition": "ROUTE_EXISTS", "distanceMeters": 100, "duration": "5s"}
    assert parse(route).allowed and parse(route).eta_minutes == 1
    assert parse({**route, "duration": "61s"}).eta_minutes == 2
    assert not parse({k: v for k, v in route.items() if k != "duration"}).allowed
    assert not parse({k: v for k, v in route.items() if k != "distanceMeters"}).allowed
    assert not parse({**route, "status": {"code": 3}}).allowed
    assert parse({**route, "status": {}}).allowed


def test_rush_hour_is_indian_time():
    a = {"id": 1, "lat": 28.6, "lng": 77.2}
    b = {"id": 2, "lat": 28.7, "lng": 77.2}

    def minutes(utc):
        at = datetime.fromisoformat(f"2026-12-01T{utc}")
        return DemoRoutesProvider().route(a, b, at).eta_minutes

    quiet = minutes("08:00")  # 13:30 in Delhi
    assert minutes("04:00") > quiet and minutes("12:00") > quiet  # 09:30 and 17:30
    assert minutes("02:29") == quiet and minutes("02:30") > quiet  # from 08:00
    assert minutes("18:00") == quiet and minutes("23:00") == quiet
