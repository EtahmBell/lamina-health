"""A seed-only clock, so a new demo practice has a believable past (decisions 12 days ago, yesterday's
activity) written by the real services, not back-filled by hand.

Pilot modules read the time with `datetime.now(UTC)`. `install()` swaps each pilot module's `datetime`
name for `ShiftedDatetime`, whose `now()` adds an offset held in a context variable. The offset is zero
everywhere except inside `seed_clock(...)` in the seeding thread, so live requests (other threads and
contexts) always see the real time. `isinstance(x, ShiftedDatetime)` is true for any datetime, so code
that checks for a datetime behaves as before. Installed only by the demo practice installer.
"""

from __future__ import annotations

import importlib
import pkgutil
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime, timedelta

_REAL = datetime
_offset: ContextVar[timedelta] = ContextVar("lamina_demo_seed_offset", default=timedelta(0))


class _Meta(type):
    def __instancecheck__(cls, instance: object) -> bool:
        return isinstance(instance, _REAL)

    def __subclasscheck__(cls, subclass: type) -> bool:
        return issubclass(subclass, _REAL)


class ShiftedDatetime(_REAL, metaclass=_Meta):
    @classmethod
    def now(cls, tz=None):  # type: ignore[override]
        return _REAL.now(tz) + _offset.get()

    @classmethod
    def utcnow(cls):  # type: ignore[override]
        return _REAL.now(UTC).replace(tzinfo=None) + _offset.get()


def _modules() -> list[str]:
    from backend import pilot

    names = [f"backend.pilot.{info.name}" for info in pkgutil.iter_modules(pilot.__path__)]
    return [*names, "backend.workflow", "backend.physician_onboarding"]


_installed = False


def install() -> None:
    """Idempotent. Only the pilot's own modules (and the shared workflow store) are patched."""
    global _installed
    if _installed:
        return
    for name in _modules():
        module = importlib.import_module(name)
        if getattr(module, "datetime", None) is _REAL:
            module.datetime = ShiftedDatetime  # type: ignore[attr-defined]
    _installed = True


def installed() -> bool:
    return _installed


@contextmanager
def seed_clock(at: datetime) -> Iterator[None]:
    """Inside the block (this thread/context only), pilot code reads `at` as now (plus elapsed time)."""
    token = _offset.set(at - _REAL.now(UTC))
    try:
        yield
    finally:
        _offset.reset(token)
