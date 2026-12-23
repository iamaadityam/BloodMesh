"""Isolated persistence for tests.

By default every test gets a fresh in-process store with Firestore semantics, so the suite
needs no network or credentials. Set ``BLOODMESH_TEST_STORE=firestore`` to run the same tests
against the configured Firebase project; each test then writes under its own throwaway
collection prefix so it never touches the demo data.
"""

import os
import uuid

os.environ.setdefault("BLOODMESH_STORE", "memory")


def new_test_store():
    if os.getenv("BLOODMESH_TEST_STORE") == "firestore":
        from backend.app.store.firestore_store import FirestoreStore

        store = FirestoreStore(prefix=f"test_{uuid.uuid4().hex[:10]}_")
        store.cache_ttl = 0
        return store
    from backend.app.store.memory_store import MemoryStore

    return MemoryStore()
