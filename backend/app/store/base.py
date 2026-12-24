"""Storage interface shared by the Firestore store and the test-only memory store."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

# Firestore refuses larger transactions. The memory store applies the same limit.
MAX_TX_WRITES = 500


class ConflictError(Exception):
    """A document changed between read and commit (optimistic concurrency failure)."""


@dataclass(frozen=True)
class Write:
    op: str  # "set" or "delete"
    collection: str
    doc_id: str
    data: dict | None = None


class Store(Protocol):
    backend: str

    def get(self, collection: str, doc_id: str) -> dict | None: ...

    def list(self, collection: str, fresh: bool = False) -> list[dict]:
        """All documents. ``fresh`` skips any cache, to see what other servers have just saved."""

    def commit(self, writes: list[Write], expect: dict[tuple[str, str], int | None]) -> None:
        """Apply writes atomically.

        ``expect`` maps (collection, doc_id) to the revision read earlier; ``None`` means the
        document must not exist. Any mismatch raises ``ConflictError`` and nothing is written.
        """

    def allocate_ids(self, collection: str, count: int) -> list[int]: ...

    def bump_counter(self, collection: str, at_least: int) -> None:
        """Ensure future allocated ids are >= ``at_least`` (after explicit-id inserts)."""

    def replace_collection(self, collection: str, docs: list[dict]) -> None:
        """Delete every document in ``collection`` and bulk-write ``docs`` (demo reset only)."""

    def set_counter(self, collection: str, next_id: int) -> None: ...
