"""Dates in the practice's time zone.

Lamina stores every time in UTC; people read them in their practice's day. Everything the product
says about "when" -- Home, Patients, Activity, the assistant -- goes through here, so "today" and
"yesterday" mean the practice's today and yesterday (a referral received at 11 pm in Los Angeles
is "today" there, although it is already tomorrow in UTC).
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

DEFAULT_TIME_ZONE = "America/Los_Angeles"


def _now() -> datetime:
    return datetime.now(UTC)  # one place, so tests can hold the clock (e.g. just after midnight UTC)


def valid_time_zone(name: str | None) -> bool:
    return bool(name) and name in available_timezones()


def practice_zone(practice: dict | None) -> ZoneInfo:
    """The practice's zone; the default when none (or an unknown one) is recorded."""
    name = (practice or {}).get("time_zone") or DEFAULT_TIME_ZONE
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(DEFAULT_TIME_ZONE)


def _parse(value: str | datetime) -> datetime:
    moment = value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)  # stored times are UTC


def local(value: str | datetime, zone: ZoneInfo) -> datetime:
    return _parse(value).astimezone(zone)


def local_date(value: str | datetime, zone: ZoneInfo) -> date:
    return local(value, zone).date()


def day_label(value: str | datetime | None, zone: ZoneInfo, now: datetime | None = None) -> str:
    """'today', 'yesterday', or 'Nov 26' (with the year when it isn't this year), in the practice's day."""
    if not value:
        return ""
    day = local_date(value, zone)
    today = local_date(now or _now(), zone)
    if day == today:
        return "today"
    if (today - day).days == 1:
        return "yesterday"
    label = f"{day.strftime('%b')} {day.day}"
    return label if day.year == today.year else f"{label}, {day.year}"


def time_label(value: str | datetime | None, zone: ZoneInfo, now: datetime | None = None) -> str:
    """'today at 3:05 PM', 'yesterday at 9:12 AM', 'Nov 26 at 4:40 PM' -- in the practice's zone."""
    if not value:
        return ""
    moment = local(value, zone)
    clock = moment.strftime("%I:%M %p").lstrip("0")
    return f"{day_label(value, zone, now)} at {clock}"
