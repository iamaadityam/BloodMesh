"""Unit of work over a document store.

Objects loaded through a session are tracked; ``commit()`` writes every new, changed or deleted
object in one Firestore transaction. Each document carries a ``_rev`` counter, and the commit
fails with ``ConflictError`` if any document written (or fetched with ``get``) changed since it
was read. This gives the approval workflow the same "no double allocation" guarantee the SQLite
version got from ``BEGIN IMMEDIATE``.
"""

import uuid
from dataclasses import fields

from backend.app.store.base import ConflictError, Write
from backend.app.store.codec import REV_FIELD, comparable, from_doc, to_doc


def _key(obj_or_model, doc_id=None):
    model = obj_or_model if isinstance(obj_or_model, type) else type(obj_or_model)
    ident = doc_id if doc_id is not None else obj_or_model.id
    return model, str(ident)


def _int_ids(model) -> bool:
    hint = next(f.type for f in fields(model) if f.name == "id")
    return "int" in str(hint)


def _sort_key(obj):
    return (0, obj.id, "") if isinstance(obj.id, int) else (1, 0, str(obj.id))


class Query:
    """Equality-only query helper (Firestore-style filtering over a collection)."""

    def __init__(self, session, model, filters=None):
        self.session = session
        self.model = model
        self.filters = dict(filters or {})

    def filter_by(self, **eq):
        return Query(self.session, self.model, {**self.filters, **eq})

    def all(self):
        return self.session.find(self.model, **self.filters)

    def first(self):
        rows = self.all()
        return rows[0] if rows else None

    def one(self):
        rows = self.all()
        if len(rows) != 1:
            raise LookupError(f"expected one {self.model.__name__}, found {len(rows)}")
        return rows[0]

    def count(self):
        return len(self.all())


class Session:
    def __init__(self, store):
        self.store = store
        self._identity: dict[tuple, object] = {}
        self._snap: dict[tuple, tuple[str, int]] = {}
        self._verify: set[tuple] = set()
        self._new: list = []
        self._deleted: dict[tuple, object] = {}
        self._bumped: dict[type, int] = {}

    # ---- loading -------------------------------------------------------------------------
    def _track(self, model, doc: dict, verify: bool):
        key = _key(model, doc["id"])
        if key in self._identity:
            obj = self._identity[key]
        else:
            obj = from_doc(model, doc)
            self._identity[key] = obj
            self._snap[key] = (comparable(obj), int(doc.get(REV_FIELD, 0)))
        if verify:
            self._verify.add(key)
        return obj

    def get(self, model, doc_id):
        if doc_id is None:
            return None
        key = _key(model, doc_id)
        if key in self._deleted:
            return None
        if key in self._identity:
            self._verify.add(key)
            return self._identity[key]
        doc = self.store.get(model.__collection__, str(doc_id))
        return self._track(model, doc, verify=True) if doc else None

    def watch(self, obj):
        """Make the commit fail if ``obj`` changes before then, although it is only read here."""
        self._verify.add(_key(obj))

    def all(self, model, fresh=False):
        out = {}
        for doc in self.store.list(model.__collection__, fresh=fresh):
            key = _key(model, doc["id"])
            if key in self._deleted:
                continue
            out[key] = self._track(model, doc, verify=False)
        for obj in self._new:
            if isinstance(obj, model) and obj.id is not None:
                out[_key(obj)] = obj
        return sorted(out.values(), key=_sort_key)

    def find(self, model, **eq):
        return [o for o in self.all(model) if all(getattr(o, k) == v for k, v in eq.items())]

    def first(self, model, **eq):
        rows = self.find(model, **eq)
        return rows[0] if rows else None

    def count(self, model, **eq):
        return len(self.find(model, **eq))

    def query(self, model):
        return Query(self, model)

    # ---- changes -------------------------------------------------------------------------
    def add(self, obj):
        if any(o is obj for o in self._new):
            return
        if obj.id is not None and _key(obj) in self._identity:
            return
        self._new.append(obj)

    def add_all(self, objs):
        for obj in objs:
            self.add(obj)

    def delete(self, obj):
        if any(o is obj for o in self._new):
            self._new = [o for o in self._new if o is not obj]
            return
        key = _key(obj)
        self._identity.pop(key, None)
        self._deleted[key] = obj

    def flush(self):
        pending = {}
        explicit = {}
        for obj in self._new:
            if obj.id is None:
                pending.setdefault(type(obj), []).append(obj)
            elif isinstance(obj.id, int):
                explicit[type(obj)] = max(explicit.get(type(obj), 0), obj.id)
        for model, top in explicit.items():
            if self._bumped.get(model, 0) < top:
                self.store.bump_counter(model.__collection__, top + 1)
                self._bumped[model] = top
        for model, objs in pending.items():
            if _int_ids(model):
                for obj, new_id in zip(
                    objs, self.store.allocate_ids(model.__collection__, len(objs))
                ):
                    obj.id = new_id
            else:
                for obj in objs:
                    obj.id = str(uuid.uuid4())

    def refresh(self, _obj):
        """Objects are kept current in memory; nothing to reload."""

    def commit(self):
        self.flush()
        writes: list[Write] = []
        expect: dict[tuple[str, str], int | None] = {}
        new_revs = {}
        for obj in self._new:
            if hasattr(obj, "validate"):
                obj.validate()
            model, doc_id = _key(obj)
            doc = to_doc(obj) | {REV_FIELD: 1}
            writes.append(Write("set", model.__collection__, doc_id, doc))
            expect[(model.__collection__, doc_id)] = None
            new_revs[(model, doc_id)] = 1
        for key, obj in self._identity.items():
            model, doc_id = key
            state, rev = self._snap[key]
            if comparable(obj) != state:
                if hasattr(obj, "validate"):
                    obj.validate()
                writes.append(
                    Write("set", model.__collection__, doc_id, to_doc(obj) | {REV_FIELD: rev + 1})
                )
                expect[(model.__collection__, doc_id)] = rev
                new_revs[key] = rev + 1
            elif key in self._verify:
                expect[(model.__collection__, doc_id)] = rev
        for key in self._deleted:
            model, doc_id = key
            writes.append(Write("delete", model.__collection__, doc_id))
            rev = self._snap.get(key, (None, 0))[1]
            expect[(model.__collection__, doc_id)] = rev
        if not writes:
            self._verify.clear()
            return
        self.store.commit(writes, expect)
        for obj in self._new:
            self._identity[_key(obj)] = obj
        for key, rev in new_revs.items():
            self._snap[key] = (comparable(self._identity[key]), rev)
        for key in self._deleted:
            self._snap.pop(key, None)
        self._new = []
        self._deleted = {}
        self._verify.clear()

    def outdated(self) -> bool:
        """Whether a record that was read with ``get`` or ``watch`` has changed since then."""
        expect = {
            (model.__collection__, doc_id): self._snap[(model, doc_id)][1]
            for model, doc_id in self._verify
        }
        try:
            self.store.commit([], expect)
        except ConflictError:
            return True
        return False

    def rollback(self):
        self._identity.clear()
        self._snap.clear()
        self._verify.clear()
        self._new = []
        self._deleted = {}

    def close(self):
        self.rollback()
