"""A reference scope for one read-only page projection (Home).

While a projection runs, reference data that cannot change underneath it -- the practice's member
list and members' display names -- is read once and reused, instead of once per row that names
someone. It never holds referral state, stages, requests or events (those are always read fresh),
and it ends when the projection returns: nothing outlives the request.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, TypeVar

T = TypeVar("T")
_scope: ContextVar[dict[Any, Any] | None] = ContextVar("lamina_reference_scope", default=None)


@contextmanager
def reference_scope() -> Iterator[None]:
    """Nested scopes share the outermost one."""
    if _scope.get() is not None:
        yield
        return
    token = _scope.set({})
    try:
        yield
    finally:
        _scope.reset(token)


def remembered(key: Any, compute: Callable[[], T]) -> T:
    """`compute()` once per scope for this key; outside a scope, always `compute()`."""
    cache = _scope.get()
    if cache is None:
        return compute()
    if key not in cache:
        cache[key] = compute()
    return cache[key]
