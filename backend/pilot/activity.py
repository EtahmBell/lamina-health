"""Activity: "What I did" -- recent practice events, each with WHO did it and a truthful stage.

Read-only. Stages follow the product rule "every agent action shows its stage": proposed,
prepared, approved, sent, received, confirmed -- and never more than the system recorded. A draft
is "Prepared", never "Sent"; something the referring office reported is "Received", and only a
person verifying it in Lamina makes it "Confirmed". Human decisions (accept, redirect, decline,
mark ready) are not agent stages: they carry the verb and the person's name instead.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta

from . import clock
from .attribution import ActorDirectory
from .practice import PracticeContext
from .store import PilotStore

# An information request's stage, in the same words (a draft is never "Sent"; a reply is
# "Received" until it is verified; "Confirmed" only once everything asked for is in).
REQUEST_STAGES: dict[str, str] = {
    "draft": "Prepared · not sent",
    "approved": "Approved · not sent yet",
    "sent": "Sent",
    "partially_resolved": "Received · partial reply, not yet verified",
    "resolved": "Confirmed · everything asked for is in",
    "cancelled": "Cancelled · not sent",
}


def request_stage(status: str) -> str:
    return REQUEST_STAGES.get(status, status.replace("_", " "))


# event_type -> (stage or None for a human decision, what happened)
ACTIVITY_EVENTS: dict[str, tuple[str | None, str]] = {
    "referral_received": ("Received", "Referral received"),
    "intake_document_received": ("Received", "Document received"),
    "intake_extracted": ("Read", "Read a received document"),
    "referral_triaged": ("Prepared", "Triaged against the practice’s rules"),
    "recommendation_changed": ("Prepared", "Re-checked after a rule changed"),
    "missing_information_request_created": ("Prepared", "Drafted an information request"),
    "missing_information_request_sent": ("Sent", "Information request sent"),
    "sender_response_received": ("Received", "Referring office replied"),
    "referral_item_recorded": ("Received", "Recorded an item as received"),
    "referral_item_verified": ("Confirmed", "Verified an item in Lamina"),
    "missing_information_resolved": ("Confirmed", "Missing information resolved"),
    "learning_proposed": ("Proposed", "Proposed a change to how the agent represents the physician"),
    "learning_confirmed": ("Confirmed", "Rule confirmed"),
    "learning_edited": ("Confirmed", "Rule confirmed (edited)"),
    # ux-agent: one statement edited or retired on Your agent → Rules (a new rule version).
    "rule_statement_edited": ("Confirmed", "Rule edited (new version)"),
    "rule_statement_retired": ("Confirmed", "Rule retired (new version)"),
    "referral_marked_ready": (None, "Marked ready for the physician"),
    "referral_escalated": (None, "Flagged for the physician"),
    "referral_accepted": (None, "Accepted"),
    "referral_redirected": (None, "Redirected"),
    "referral_declined": (None, "Declined"),
    "referring_office_notified": (None, "Marked the referring office as told"),
    # Scheduling hand-offs, inside the practice (Lamina books nothing): a request is "sent to staff, not
    # confirmed" until a practice member records the booked time.
    "visit_requested": (None, "Visit requested · sent to staff"),
    "visit_confirmed": (None, "Visit confirmed"),
    "visit_returned": (None, "Visit request sent back"),
}
STAGES = ("Proposed", "Prepared", "Approved", "Sent", "Received", "Read", "Confirmed")


# Today's four numbers (Activity, calm pass). Each counts ONE completed event type at its true
# stage: a drafted request is never a "request sent", a reply is "received" (not verified), and an
# accepted referral is "handed to scheduling" (Lamina doesn't book it; the practice's scheduler does).
DAY_NUMBERS: tuple[tuple[str, str, str, str], ...] = (
    ("triaged", "referral_triaged", "referral triaged", "referrals triaged"),
    ("requests_sent", "missing_information_request_sent", "request sent", "requests sent"),
    ("replies_received", "sender_response_received", "reply received", "replies received"),
    ("handed_to_scheduling", "referral_accepted", "handed to scheduling", "handed to scheduling"),
)
# Channels and the referring office aren't the practice "doing" something: they're not counted.
NOT_COUNTED_ROLES = {"channel", "referring_office", "system"}
WEEK = 7
MAX_ENTRIES = 400


def _actions(count: int) -> str:
    return f"{count} action{'' if count == 1 else 's'}"


_SENTENCE_NUMBERS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"]


def _sentence_number(count: int) -> str:
    """A number that starts a sentence: spelled out up to ten ("Ten documents ..."), numerals above."""
    return _SENTENCE_NUMBERS[count] if 0 <= count < len(_SENTENCE_NUMBERS) else str(count)


def _outside_line(count: int) -> str:
    """What arrived from outside (faxes, emails, the referring office), in correct number. Always its
    own sentence, so it never meets the actors' numbers ("... and you took 12. Ten documents ...")."""
    number = _sentence_number(count)
    return f"{number} document or message came in from outside." if count == 1         else f"{number} documents and messages came in from outside."


def day_summary(entries: list[dict], events: list[dict], *, zone, reader: str,
                now: datetime | None = None) -> dict:
    """Today in the practice's time zone: who did how much, and four completed-action counts.

    `entries` are the Activity log lines (one per action, each with its actor); `events` are the
    raw practice events (the four numbers count event types, so a line merged for display never
    hides a count). "Today" is the practice's calendar day: an event at 11:59 pm in Los Angeles
    belongs to that day although UTC has already moved on.
    """
    today = clock.local_date(now or clock._now(), zone)
    yesterday = today - timedelta(days=1)
    todays = [entry for entry in entries if entry["day"] == today.isoformat()]
    counts: dict[str, int] = {}
    order: list[str] = []
    outside = 0
    for entry in todays:
        if entry["actor_role"] in NOT_COUNTED_ROLES:
            outside += 1  # a fax, an email or the referring office: arrived, not "done" by the practice
            continue
        who = "you" if entry["actor_key"] == reader else entry["actor"]
        if who not in counts:
            order.append(who)
        counts[who] = counts.get(who, 0) + 1
    # Lamina first (it's the agent's log), then people by how much they did, "you" last.
    people = sorted((who for who in order if who not in {"Lamina", "you"}), key=lambda who: -counts[who])
    ranked = (["Lamina"] if "Lamina" in counts else []) + people + (["you"] if "you" in counts else [])
    # "Lamina took 28 actions, Front desk took 35 and you took 12": the noun once, numerals throughout.
    phrases = [f"{who} took {_actions(counts[who]) if index == 0 else counts[who]}" for index, who in enumerate(ranked)]
    if not phrases and not outside:
        sentence = "Nothing has been recorded yet today."
    else:
        joined = (phrases[0] if len(phrases) == 1 else ", ".join(phrases[:-1]) + " and " + phrases[-1]) if phrases else "nothing was done here yet"
        arrived = f" {_outside_line(outside)}" if outside else ""
        sentence = f"Today {joined}.{arrived}"
    numbers = []
    todays_events = [event for event in events if clock.local_date(event["created_at"], zone) == today]
    for key, event_type, one, many in DAY_NUMBERS:
        matching = [event for event in todays_events if event["event_type"] == event_type]
        if key == "triaged":  # a re-check of the same referral isn't a second triage
            value = len({event.get("referral_id") or event["id"] for event in matching})
        else:
            value = len(matching)
        numbers.append({"key": key, "value": value, "label": one if value == 1 else many})
    return {"today": today.isoformat(), "yesterday": yesterday.isoformat(), "sentence": sentence,
            "actors": [{"name": who, "count": counts[who]} for who in ranked], "outside": outside, "numbers": numbers}


class ActivityService:
    def __init__(self, store: PilotStore) -> None:
        self.store = store

    def log(self, context: PracticeContext, limit: int = 40, now: datetime | None = None) -> list[dict]:
        """The most recent `limit` lines -- and, however many that is, every line of the past
        week in the practice's day (so Today, Yesterday and Earlier this week are complete),
        up to MAX_ENTRIES. Each line carries its practice-local `day`."""
        zone = clock.practice_zone(context.practice)
        week_start = (clock.local_date(now or clock._now(), zone) - timedelta(days=WEEK - 1)).isoformat()
        directory = ActorDirectory(self.store, context.practice_id)
        names = {row["id"]: (json.loads(row["patient_json"] or "{}").get("name") or "a patient")
                 for row in self.store.referral_rows(context.practice_id)}
        from .visits import staff_words
        staff = staff_words(self.store, context.practice_id)
        entries: list[dict] = []
        for event in reversed(self.store.events(practice_id=context.practice_id)):
            known = ACTIVITY_EVENTS.get(event["event_type"])
            if known is None:
                continue
            day = clock.local_date(event["created_at"], zone).isoformat()
            if len(entries) >= limit and day < week_start:
                break
            stage, what = known
            raw_actor = str(event.get("actor") or "")
            by_agent = raw_actor.startswith("agent:") or not raw_actor or (
                event["autonomy"] == "automatic" and not raw_actor.startswith(("user:", "sender:", "public:")))
            described = {"name": "Lamina", "role": "lamina"} if by_agent else directory.describe(raw_actor)
            actor, role = described["name"], described["role"]
            if event["event_type"] == "intake_document_received" and by_agent:
                # A fax or email arriving isn't something the agent did: name the channel.
                channel = (event.get("metadata") or {}).get("channel")
                actor = {"fax": "Fax line", "email": "Email inbox", "upload": "Upload"}.get(channel, "Intake")
                by_agent, role = False, "channel"
            referral_id = event.get("referral_id")
            patient = names.get(referral_id) if referral_id else None
            last = entries[-1] if entries else None
            if last and (last["event_type"], last["referral_id"], last["actor"], last["at"][:16]) == (
                    event["event_type"], event.get("referral_id"), actor, event["created_at"][:16]):
                continue  # the same thing recorded twice in the same minute is shown once
            if event["event_type"] == "visit_requested":
                what = f"Visit requested · sent to {staff}"
            entries.append({
                "id": event["id"], "at": event["created_at"], "day": day, "event_type": event["event_type"],
                "what": f"{what} · {patient}" if patient else what, "stage": stage, "actor": actor,
                "by_agent": by_agent, "actor_role": role, "actor_key": raw_actor,
                "referral_id": referral_id, "path": f"/me/referrals/{referral_id}" if referral_id else None,
            })
            if len(entries) >= MAX_ENTRIES:
                break
        return entries

    def page(self, context: PracticeContext, now: datetime | None = None) -> dict:
        """GET /activity: the log plus today's summary, counted from the same events."""
        zone = clock.practice_zone(context.practice)
        entries = self.log(context, now=now)
        summary = day_summary(entries, self.store.events(practice_id=context.practice_id), zone=zone,
                              reader=context.actor, now=now)
        for entry in entries:
            entry["by_reader"] = entry.pop("actor_key", None) == context.actor  # the raw id is never sent
        return {"entries": entries, "summary": summary}
