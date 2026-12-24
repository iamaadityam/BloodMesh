"""Google Cloud Firestore store (Firebase).

Credentials, in order:
1. ``FIREBASE_CREDENTIALS`` / ``GOOGLE_APPLICATION_CREDENTIALS`` -> service-account JSON key.
2. Otherwise Application Default Credentials (``gcloud auth application-default login``).
"""

from __future__ import annotations

import os
import threading
import time

from backend.app.store.base import MAX_TX_WRITES, ConflictError, Write
from backend.app.store.codec import REV_FIELD

COUNTERS = "_counters"


def _make_client(project: str | None):
    import firebase_admin
    from firebase_admin import credentials, firestore

    if not firebase_admin._apps:
        cred_path = os.getenv("FIREBASE_CREDENTIALS") or os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
        cred = credentials.Certificate(cred_path) if cred_path else credentials.ApplicationDefault()
        options = {"projectId": project} if project else {}
        firebase_admin.initialize_app(cred, options)
    return firestore.client()


class FirestoreStore:
    backend = "firestore"

    def __init__(self, project: str | None = None, prefix: str | None = None, client=None):
        self.project = project or os.getenv("FIREBASE_PROJECT_ID") or None
        self.prefix = prefix if prefix is not None else os.getenv("FIRESTORE_COLLECTION_PREFIX", "")
        self.client = client or _make_client(self.project)
        # Whole-collection reads are cached briefly so one page refresh (several endpoints)
        # costs one read per document instead of one per endpoint. Commits from this process
        # invalidate the touched collections immediately.
        self.cache_ttl = float(os.getenv("FIRESTORE_CACHE_TTL_S", "2"))
        self._cache: dict[str, tuple[float, list[dict]]] = {}
        self._lock = threading.Lock()

    def _col(self, collection: str):
        return self.client.collection(f"{self.prefix}{collection}")

    def _invalidate(self, collections):
        with self._lock:
            for c in collections:
                self._cache.pop(c, None)

    def get(self, collection, doc_id):
        snap = self._col(collection).document(str(doc_id)).get()
        return snap.to_dict() if snap.exists else None

    def list(self, collection, fresh=False):
        now = time.monotonic()
        with self._lock:
            hit = None if fresh else self._cache.get(collection)
            if hit and now - hit[0] < self.cache_ttl:
                return [dict(d) for d in hit[1]]
        docs = [s.to_dict() for s in self._col(collection).stream()]
        with self._lock:
            self._cache[collection] = (now, docs)
        return [dict(d) for d in docs]

    def commit(self, writes: list[Write], expect):
        from google.cloud import firestore

        if len(writes) > MAX_TX_WRITES:
            raise ValueError(f"transaction exceeds {MAX_TX_WRITES} writes")
        refs = {key: self._col(key[0]).document(key[1]) for key in expect}

        @firestore.transactional
        def run(tx):
            if refs:
                snaps = {
                    s.reference.path: s
                    for s in self.client.get_all(list(refs.values()), transaction=tx)
                }
                for key, rev in expect.items():
                    snap = snaps.get(refs[key].path)
                    current = (
                        (snap.to_dict() or {}).get(REV_FIELD, 0) if snap and snap.exists else None
                    )
                    if current != rev:
                        raise ConflictError(f"{key[0]}/{key[1]} changed concurrently")
            for w in writes:
                ref = self._col(w.collection).document(w.doc_id)
                if w.op == "delete":
                    tx.delete(ref)
                else:
                    tx.set(ref, w.data)

        try:
            run(self.client.transaction(max_attempts=5))
        finally:
            self._invalidate({w.collection for w in writes})

    def allocate_ids(self, collection, count):
        from google.cloud import firestore

        ref = self._col(COUNTERS).document(collection)

        @firestore.transactional
        def run(tx):
            snap = ref.get(transaction=tx)
            start = (snap.to_dict() or {}).get("next", 1) if snap.exists else 1
            tx.set(ref, {"next": start + count})
            return start

        start = run(self.client.transaction(max_attempts=10))
        return list(range(start, start + count))

    def bump_counter(self, collection, at_least):
        from google.cloud import firestore

        ref = self._col(COUNTERS).document(collection)

        @firestore.transactional
        def run(tx):
            snap = ref.get(transaction=tx)
            current = (snap.to_dict() or {}).get("next", 1) if snap.exists else 1
            if at_least > current:
                tx.set(ref, {"next": at_least})

        run(self.client.transaction(max_attempts=10))

    def _delete_all(self, collection):
        refs = list(self._col(collection).list_documents(page_size=400))
        for start in range(0, len(refs), 400):
            batch = self.client.batch()
            for ref in refs[start : start + 400]:
                batch.delete(ref)
            batch.commit()

    def replace_collection(self, collection, docs):
        self._delete_all(collection)
        col = self._col(collection)
        for start in range(0, len(docs), 400):
            batch = self.client.batch()
            for d in docs[start : start + 400]:
                batch.set(col.document(str(d["id"])), d)
            batch.commit()
        self._invalidate({collection})

    def wipe(self, collections):
        """Remove everything a prefixed test store wrote. The real collections have no prefix."""
        if not self.prefix:
            raise RuntimeError("only a store with a collection prefix can be wiped")
        for collection in (*collections, COUNTERS):
            self._delete_all(collection)

    def set_counter(self, collection, next_id):
        self._col(COUNTERS).document(collection).set({"next": next_id})
