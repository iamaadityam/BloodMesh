"""In-process store with Firestore semantics. Used only by the automated test suite."""

from __future__ import annotations

import copy
import threading

from backend.app.store.base import MAX_TX_WRITES, ConflictError, Write
from backend.app.store.codec import REV_FIELD


class MemoryStore:
    backend = "memory"

    def __init__(self):
        self._data: dict[str, dict[str, dict]] = {}
        self._counters: dict[str, int] = {}
        self._lock = threading.RLock()

    def get(self, collection, doc_id):
        with self._lock:
            doc = self._data.get(collection, {}).get(str(doc_id))
            return copy.deepcopy(doc) if doc is not None else None

    def list(self, collection, fresh=False):
        with self._lock:
            return [copy.deepcopy(d) for d in self._data.get(collection, {}).values()]

    def commit(self, writes: list[Write], expect):
        if len(writes) > MAX_TX_WRITES:
            raise ValueError(f"transaction exceeds {MAX_TX_WRITES} writes")
        with self._lock:
            for (collection, doc_id), rev in expect.items():
                current = self._data.get(collection, {}).get(doc_id)
                current_rev = None if current is None else current.get(REV_FIELD, 0)
                if current_rev != rev:
                    raise ConflictError(f"{collection}/{doc_id} changed concurrently")
            for w in writes:
                bucket = self._data.setdefault(w.collection, {})
                if w.op == "delete":
                    bucket.pop(w.doc_id, None)
                else:
                    bucket[w.doc_id] = copy.deepcopy(w.data)

    def allocate_ids(self, collection, count):
        with self._lock:
            start = self._counters.get(collection, 1)
            self._counters[collection] = start + count
            return list(range(start, start + count))

    def bump_counter(self, collection, at_least):
        with self._lock:
            self._counters[collection] = max(self._counters.get(collection, 1), at_least)

    def replace_collection(self, collection, docs):
        with self._lock:
            self._data[collection] = {str(d["id"]): copy.deepcopy(d) for d in docs}

    def set_counter(self, collection, next_id):
        with self._lock:
            self._counters[collection] = next_id
