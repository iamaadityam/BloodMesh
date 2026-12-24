"""Isolated persistence for tests.

By default every test gets a fresh in-process store with Firestore semantics, so the suite
needs no network or credentials. Set ``BLOODMESH_TEST_STORE=firestore`` to run the same tests
against the configured Firebase project; each test then writes under its own throwaway
collection prefix, so it never touches the demo data, and removes it when it ends.
"""

import os
import uuid

import pytest

os.environ.setdefault("BLOODMESH_STORE", "memory")
os.environ["ROUTING_MODE"] = "demo"  # a key in .env must not make the tests call Google

_firestore_stores = []


@pytest.fixture(autouse=True)
def remove_firestore_test_data():
    yield
    from backend.app.models.entities import ALL_MODELS

    while _firestore_stores:
        _firestore_stores.pop().wipe([m.__collection__ for m in ALL_MODELS])


def new_test_store():
    if os.getenv("BLOODMESH_TEST_STORE") == "firestore":
        from backend.app.store.firestore_store import FirestoreStore

        store = FirestoreStore(prefix=f"test_{uuid.uuid4().hex[:10]}_")
        store.cache_ttl = 0
        _firestore_stores.append(store)
        return store
    from backend.app.store.memory_store import MemoryStore

    return MemoryStore()
