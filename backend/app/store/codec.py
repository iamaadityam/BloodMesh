"""Convert dataclass entities to Firestore-safe documents and back."""

import json
import typing
from dataclasses import fields
from datetime import UTC, datetime
from functools import cache

REV_FIELD = "_rev"


@cache
def _datetime_fields(model) -> frozenset[str]:
    hints = typing.get_type_hints(model)
    out = set()
    for f in fields(model):
        hint = hints.get(f.name)
        args = typing.get_args(hint)
        if hint is datetime or datetime in args:
            out.add(f.name)
    return frozenset(out)


def _json_fields(model) -> tuple[str, ...]:
    return getattr(model, "__json_fields__", ())


def _to_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _to_naive(value) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if value.tzinfo is not None:
        value = value.astimezone(UTC).replace(tzinfo=None)
    # Firestore returns DatetimeWithNanoseconds; normalise to a plain datetime.
    return datetime(
        value.year,
        value.month,
        value.day,
        value.hour,
        value.minute,
        value.second,
        value.microsecond,
    )


def to_doc(obj) -> dict:
    model = type(obj)
    dts = _datetime_fields(model)
    js = _json_fields(model)
    doc = {}
    for f in fields(model):
        value = getattr(obj, f.name)
        if f.name in dts and value is not None:
            value = _to_utc(value)
        elif f.name in js:
            value = json.dumps(value, default=str, sort_keys=True)
        doc[f.name] = value
    return doc


def from_doc(model, doc: dict):
    dts = _datetime_fields(model)
    js = _json_fields(model)
    kwargs = {}
    for f in fields(model):
        if f.name not in doc:
            continue
        value = doc[f.name]
        if f.name in dts:
            value = _to_naive(value)
        elif f.name in js and isinstance(value, str):
            value = json.loads(value)
        kwargs[f.name] = value
    return model(**kwargs)


def comparable(obj) -> str:
    """Stable serialisation used for dirty checking."""
    return json.dumps(to_doc(obj), default=str, sort_keys=True)
