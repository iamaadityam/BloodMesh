"""Persistence: Google Cloud Firestore (Firebase).

``BLOODMESH_STORE=memory`` swaps in an in-process store with the same semantics; it exists for
the automated test suite only and is never selected by default.
"""

import os

from dotenv import load_dotenv

from backend.app.store.base import ConflictError
from backend.app.store.session import Session

load_dotenv()

_store = None


def make_store():
    kind = os.getenv("BLOODMESH_STORE", "firestore").lower()
    if kind == "memory":
        from backend.app.store.memory_store import MemoryStore

        return MemoryStore()
    if kind != "firestore":
        raise RuntimeError(f"Unsupported BLOODMESH_STORE={kind!r}; use 'firestore'")
    from backend.app.store.firestore_store import FirestoreStore

    return FirestoreStore()


def get_store():
    global _store
    if _store is None:
        _store = make_store()
    return _store


def set_store(store) -> None:
    global _store
    _store = store


def SessionLocal() -> Session:  # noqa: N802 - kept for call-site familiarity
    return Session(get_store())


__all__ = ["ConflictError", "Session", "SessionLocal", "get_store", "set_store", "make_store"]
