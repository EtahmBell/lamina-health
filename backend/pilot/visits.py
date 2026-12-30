"""Scheduling hand-offs (referral follow-ups): after accepting a referral, the physician asks the practice's
scheduler (staff) to book the visit; staff book it in the practice's own EHR and record the outcome here.

Lamina never books anything and never contacts the patient or the referring office: a request is a hand-off
inside the practice, and its stages are true stages -- "requested" means it was sent to staff and NOT yet
confirmed; "confirmed" means a practice member recorded the booked time; "returned" means staff sent it back
with a note (the physician sees a Needs-you item). What was asked is fixed; the outcome is recorded once
(Postgres triggers, migration 0010). Every step is a pilot_event.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import Field, model_validator

from .attribution import ActorDirectory
from .clock import _now, local, practice_zone
from .models import _Strict
from .practice import PilotError, PracticeContext
from .store import PilotStore, new_id, now_iso

ACCEPTED = "accepted"
WINDOW_WORDS = {"within_2_weeks": "within 2 weeks", "within_month": "within a month"}
VISIT_TYPES = {"in_person": "In person", "telehealth": "Telehealth"}
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CLOCK = re.compile(r"^\d{2}:\d{2}$")


class VisitRequestInput(_Strict):
    """What the physician asks for: a specific time (the practice's date and clock) or a window."""
    when: Literal["specific", "window"] = "window"
    date: str | None = Field(default=None, max_length=10)
    time: str | None = Field(default=None, max_length=5)
    window: Literal["within_2_weeks", "within_month", "range"] | None = "within_2_weeks"
    window_start: str | None = Field(default=None, max_length=10)
    window_end: str | None = Field(default=None, max_length=10)
    visit_type: Literal["in_person", "telehealth"] = "in_person"
    note: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def _shape(self) -> VisitRequestInput:
        if self.when == "specific":
            if not (self.date and _DAY.match(self.date) and self.time and _CLOCK.match(self.time)):
                raise ValueError("A specific time needs a date (YYYY-MM-DD) and a time (HH:MM)")
        elif self.window == "range":
            if not (self.window_start and _DAY.match(self.window_start) and self.window_end and _DAY.match(self.window_end)):
                raise ValueError("A date range needs a start and an end (YYYY-MM-DD)")
            if self.window_end < self.window_start:
                raise ValueError("The range ends before it starts")
        elif self.window is None:
            raise ValueError("Choose when: a specific time or a window")
        return self


class VisitConfirmInput(_Strict):
    """Staff (or the physician) record the visit as booked: the final date and time, which may differ."""
    date: str = Field(max_length=10)
    time: str = Field(max_length=5)
    note: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def _shape(self) -> VisitConfirmInput:
        if not (_DAY.match(self.date) and _CLOCK.match(self.time)):
            raise ValueError("Give the booked date (YYYY-MM-DD) and time (HH:MM)")
        return self


class VisitReturnInput(_Strict):
    note: str = Field(min_length=1, max_length=300)


def _at(context: PracticeContext, day: str, clock: str) -> str:
    """A date and clock in the practice's time zone, as an ISO instant with its offset."""
    zone = practice_zone(context.practice)
    try:
        value = datetime.combine(date.fromisoformat(day), time.fromisoformat(clock), tzinfo=zone)
    except ValueError as error:
        raise PilotError("invalid_visit_time", "That date or time isn’t valid", 422) from error
    return value.isoformat(timespec="minutes")


def staff_words(store: PilotStore, practice_id: str) -> str:
    """Who books visits: the practice's one active staff member by name ("Front desk"), else "staff"."""
    staff = [member for member in store.members(practice_id) if member["role"] == "staff" and member.get("status", "active") == "active"]
    return (staff[0].get("label") or "staff") if len(staff) == 1 else "staff"


def _day_words(day: str, today: date) -> str:
    value = date.fromisoformat(day)
    label = f"{value.strftime('%b')} {value.day}"
    return label if value.year == today.year else f"{label}, {value.year}"


def visit_time_label(value: str | None, zone: ZoneInfo, now: datetime | None = None) -> str:
    """"Jan 4, 10:00 AM" in the practice's zone (the year only when it isn't this year)."""
    if not value:
        return ""
    moment = local(value, zone)
    clock = moment.strftime("%I:%M %p").lstrip("0")
    return f"{_day_words(moment.date().isoformat(), local(now or _now(), zone).date())}, {clock}"


def when_words(visit: dict, zone: ZoneInfo, now: datetime | None = None) -> str:
    """What was asked: "Jan 4, 10:00 AM", "within 2 weeks", "between Jan 4 and Jan 15"."""
    if visit.get("when") == "specific":
        return visit_time_label(visit.get("requested_time"), zone, now)
    if visit.get("window") == "range":
        today = local(now or _now(), zone).date()
        return f"between {_day_words(visit['window_start'], today)} and {_day_words(visit['window_end'], today)}"
    return WINDOW_WORDS.get(visit.get("window") or "", "")


class VisitService:
    def __init__(self, store: PilotStore, intake) -> None:
        self.store = store
        self.intake = intake

    # ------------------------------------------------------------------ reads

    def _rows(self, practice_id: str, referral_id: str) -> list[dict]:
        return self.store.fetch_all(
            "SELECT * FROM pilot_visit_requests WHERE practice_id = ? AND referral_id = ? ORDER BY created_at, rowid",
            (practice_id, referral_id))

    def latest(self, practice_id: str, referral_id: str) -> dict | None:
        rows = self._rows(practice_id, referral_id)
        return rows[-1] if rows else None

    def view(self, context: PracticeContext, referral_id: str) -> dict | None:
        """The referral page's Visit fact: the latest request and its outcome, with names (or None)."""
        row = self.latest(context.practice_id, referral_id)
        return self._describe(context.practice_id, row) if row else None

    def _describe(self, practice_id: str, row: dict, directory: ActorDirectory | None = None) -> dict:
        directory = directory or ActorDirectory(self.store, practice_id)
        name = lambda actor: directory.describe(actor)["name"] if actor else None
        return {
            "id": row["id"], "referral_id": row["referral_id"], "status": row["status"], "when": row["when_kind"],
            "requested_time": row["requested_time"], "window": row["window_kind"], "window_start": row["window_start"],
            "window_end": row["window_end"], "visit_type": row["visit_type"], "note": row["note"],
            "requested_by": row["requested_by"], "requested_by_name": name(row["requested_by"]), "requested_at": row["created_at"],
            "confirmed_time": row["confirmed_time"], "outcome_by_name": name(row["outcome_by"]), "outcome_at": row["outcome_at"],
            "outcome_note": row["outcome_note"], "sent_to": staff_words(self.store, practice_id),
        }

    def open_and_returned(self, practice_id: str) -> list[dict]:
        """Home's queue: each referral's latest request when it is still waiting on staff or was sent back."""
        latest: dict[str, dict] = {}
        for row in self.store.fetch_all(
            "SELECT * FROM pilot_visit_requests WHERE practice_id = ? ORDER BY created_at, rowid", (practice_id,)):
            latest[row["referral_id"]] = row
        directory = ActorDirectory(self.store, practice_id)
        return [self._describe(practice_id, row, directory) for row in latest.values() if row["status"] in {"requested", "returned"}]

    # ------------------------------------------------------------------ writes

    def request(self, context: PracticeContext, referral_id: str, update: VisitRequestInput) -> dict:
        """The physician asks staff to schedule an accepted referral's visit. Nothing leaves Lamina."""
        context.require_physician("ask for a visit to be scheduled")
        row = self.intake._row(context, referral_id)  # 404 for another practice's referral
        if row["status"] != ACCEPTED:
            raise PilotError("visit_not_accepted", "Accept the referral before asking for a visit", 409)
        latest = self.latest(context.practice_id, referral_id)
        if latest and latest["status"] == "requested":
            raise PilotError("visit_already_requested", "A visit request is already with staff", 409)
        if latest and latest["status"] == "confirmed":
            raise PilotError("visit_already_confirmed", "This visit is already booked", 409)
        specific = update.when == "specific"
        requested_time = _at(context, update.date or "", update.time or "") if specific else None
        window = None if specific else update.window
        request_id = new_id("visit")
        note = (update.note or "").strip() or None
        self.store.execute([(
            ("INSERT INTO pilot_visit_requests (id, practice_id, referral_id, requested_by, when_kind, requested_time, "
            "window_kind, window_start, window_end, visit_type, note, created_at, status) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested')"),
            (request_id, context.practice_id, referral_id, context.actor, update.when, requested_time, window,
             update.window_start if window == "range" else None, update.window_end if window == "range" else None,
             update.visit_type, note, now_iso()))],
            [{"event_type": "visit_requested", "actor": context.actor, "practice_id": context.practice_id,
              "referral_id": referral_id,
              "metadata": {"request_id": request_id, "when": update.when, "requested_time": requested_time, "window": window,
                           "visit_type": update.visit_type, "has_note": bool(note), "sent_to": "staff", "confirmed": False}}])
        return self.view(context, referral_id) or {}

    def _open(self, context: PracticeContext, referral_id: str) -> dict:
        if context.role not in {"physician", "staff"}:
            raise PilotError("forbidden", "Only a practice member can record a visit", 403)
        self.intake._row(context, referral_id)  # 404 for another practice's referral
        latest = self.latest(context.practice_id, referral_id)
        if not latest or latest["status"] != "requested":
            raise PilotError("no_open_visit_request", "There is no visit request waiting for this referral", 409)
        return latest

    def confirm(self, context: PracticeContext, referral_id: str, update: VisitConfirmInput, *,
                simulated: bool = False) -> dict:
        """A practice member records the visit as booked in the practice's EHR (the final time may differ)."""
        latest = self._open(context, referral_id)
        booked = _at(context, update.date, update.time)
        note = (update.note or "").strip() or None
        changed = self.store.execute([(
            ("UPDATE pilot_visit_requests SET status = 'confirmed', outcome_by = ?, outcome_at = ?, confirmed_time = ?, outcome_note = ? "
            "WHERE id = ? AND practice_id = ? AND status = 'requested'"),
            (context.actor, now_iso(), booked, note, latest["id"], context.practice_id))],
            [{"event_type": "visit_confirmed", "actor": context.actor, "practice_id": context.practice_id, "referral_id": referral_id,
              "metadata": {"request_id": latest["id"], "confirmed_time": booked, "role": context.role,
                           "differs": bool(latest["requested_time"]) and latest["requested_time"] != booked,
                           **({"demo_simulated": True} if simulated else {})}}])
        if not changed:
            raise PilotError("no_open_visit_request", "There is no visit request waiting for this referral", 409)
        return self.view(context, referral_id) or {}

    def send_back(self, context: PracticeContext, referral_id: str, update: VisitReturnInput) -> dict:
        """Staff can't book it as asked: the request goes back to the physician with a note."""
        latest = self._open(context, referral_id)
        note = update.note.strip()
        if not note:
            raise PilotError("note_required", "Say why it can’t be booked as asked", 422)
        changed = self.store.execute([(
            ("UPDATE pilot_visit_requests SET status = 'returned', outcome_by = ?, outcome_at = ?, outcome_note = ? "
            "WHERE id = ? AND practice_id = ? AND status = 'requested'"),
            (context.actor, now_iso(), note, latest["id"], context.practice_id))],
            [{"event_type": "visit_returned", "actor": context.actor, "practice_id": context.practice_id, "referral_id": referral_id,
              "metadata": {"request_id": latest["id"], "role": context.role}}])
        if not changed:
            raise PilotError("no_open_visit_request", "There is no visit request waiting for this referral", 409)
        return self.view(context, referral_id) or {}
