"""Calm pass, Activity: today's summary sentence and four numbers, counted from real events in the
practice's time zone, counting only completed actions (a drafted request is never "sent")."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from backend.pilot import clock
from backend.pilot.activity import day_summary
from tests.test_pilot_agent import _request_and_send
from tests.test_pilot_foundation import RECENT, Pilot, pilot  # noqa: F401

LA = clock.practice_zone({"time_zone": "America/Los_Angeles"})


def _entry(at: str, actor: str, role: str, key: str, event_type: str = "referral_triaged") -> dict:
    return {"at": at, "day": clock.local_date(at, LA).isoformat(), "actor": actor, "actor_role": role,
            "actor_key": key, "event_type": event_type}


def _event(at: str, event_type: str, referral_id: str = "r1", event_id: str = "e") -> dict:
    return {"id": event_id, "created_at": at, "event_type": event_type, "referral_id": referral_id}


# ----------------------------------------------------------------- pure: the day and the counts


def test_today_is_the_practices_day_around_midnight() -> None:
    # 9:30 am Nov 28 in Los Angeles (17:30 UTC).
    now = datetime(2026, 11, 28, 17, 30, tzinfo=UTC)
    events = [
        _event("2026-11-28T07:59:00+00:00", "missing_information_request_sent", event_id="a"),  # 11:59 pm Nov 27 LA
        _event("2026-11-28T08:01:00+00:00", "missing_information_request_sent", event_id="b"),  # 0:01 am Nov 28 LA
        _event("2026-11-29T05:00:00+00:00", "sender_response_received", event_id="c"),          # 9 pm Nov 28 LA (tomorrow in UTC)
    ]
    entries = [_entry(e["created_at"], "Front desk", "staff", "user:c", e["event_type"]) for e in events]
    summary = day_summary(entries, events, zone=LA, reader="user:a", now=now)
    numbers = {item["key"]: item["value"] for item in summary["numbers"]}
    assert summary["today"] == "2026-11-28" and summary["yesterday"] == "2026-11-27"
    assert numbers["requests_sent"] == 1, "11:59 pm the night before is yesterday in Los Angeles"
    assert numbers["replies_received"] == 1, "9 pm Los Angeles is still today, though UTC says Nov 29"
    assert summary["sentence"] == "Today Front desk took 2 actions."
    # The same moments read in UTC fall on different days.
    utc = clock.practice_zone({"time_zone": "UTC"})
    utc_entries = [{**entry, "day": clock.local_date(entry["at"], utc).isoformat()} for entry in entries]
    utc_numbers = {i["key"]: i["value"] for i in day_summary(utc_entries, events, zone=utc, reader="user:a", now=now)["numbers"]}
    assert utc_numbers["requests_sent"] == 2 and utc_numbers["replies_received"] == 0


def test_sentence_names_lamina_first_people_by_name_and_the_reader_as_you() -> None:
    now = datetime(2026, 11, 28, 20, 0, tzinfo=UTC)
    at = "2026-11-28T18:00:00+00:00"
    entries = ([_entry(at, "Lamina", "lamina", "agent:triage")] * 9 + [_entry(at, "Front desk", "staff", "user:c")] * 3
               + [_entry(at, "Dr. Avery Testwell", "physician", "user:a")] * 2
               + [_entry(at, "Fax line", "channel", "")] + [_entry(at, "Rivera Family Medicine", "referring_office", "sender:x")])
    summary = day_summary(entries, [], zone=LA, reader="user:a", now=now)
    assert summary["sentence"] == ("Today Lamina took 9 actions, Front desk took 3 and you took 2. "
                                   "Two documents and messages came in from outside.")
    assert summary["outside"] == 2, "the sentence accounts for every line of the day"
    assert [actor["name"] for actor in summary["actors"]] == ["Lamina", "Front desk", "you"], "channels and offices aren't counted"
    staff_view = day_summary(entries, [], zone=LA, reader="user:c", now=now)
    assert staff_view["sentence"].startswith("Today Lamina took 9 actions, Dr. Avery Testwell took 2 and you took 3.")
    assert day_summary([], [], zone=LA, reader="user:a", now=now)["sentence"] == "Nothing has been recorded yet today."
    # Singular forms: "1 action", "1 document or message".
    single = day_summary([_entry(at, "Lamina", "lamina", "agent:triage"), _entry(at, "Front desk", "staff", "user:c"),
                          _entry(at, "Fax line", "channel", "")], [], zone=LA, reader="user:a", now=now)
    assert single["sentence"] == "Today Lamina took 1 action and Front desk took 1. One document or message came in from outside."
    # ux-agent: the outside items are their own sentence (two numbers never meet), spelled out up to ten.
    ten = day_summary([_entry(at, "Dr. Avery Testwell", "physician", "user:a")] * 12 + [_entry(at, "Fax line", "channel", "")] * 10,
                      [], zone=LA, reader="user:a", now=now)
    assert ten["sentence"] == "Today you took 12 actions. Ten documents and messages came in from outside."
    eleven = day_summary([_entry(at, "Fax line", "channel", "")] * 11, [], zone=LA, reader="user:a", now=now)
    assert eleven["sentence"].endswith(". 11 documents and messages came in from outside.")


def test_numbers_count_only_completed_events_and_a_recheck_is_not_a_second_triage() -> None:
    now = datetime(2026, 11, 28, 20, 0, tzinfo=UTC)
    at = "2026-11-28T18:00:00+00:00"
    events = [
        _event(at, "referral_triaged", "r1", "1"), _event(at, "referral_triaged", "r1", "2"),  # triaged again
        _event(at, "referral_triaged", "r2", "3"),
        _event(at, "missing_information_request_created", "r3", "4"),  # a draft: prepared, not sent
        _event(at, "referral_accepted", "r4", "5"),
        _event(at, "learning_proposed", None, "6"),
    ]
    numbers = {item["key"]: (item["value"], item["label"]) for item in day_summary([], events, zone=LA, reader="u", now=now)["numbers"]}
    assert numbers == {"triaged": (2, "referrals triaged"), "requests_sent": (0, "requests sent"),
                       "replies_received": (0, "replies received"), "handed_to_scheduling": (1, "handed to scheduling")}


# ----------------------------------------------------------------- through the API (Postgres)


def test_activity_page_counts_todays_real_events_and_never_counts_a_draft_as_sent(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    drafted = pilot.referral()["referral"]["id"]
    pilot.post(f"/api/me/practice/referrals/{drafted}/request-information", "user-c", {})  # draft only
    sent = pilot.referral(patient={"name": "Robin Sample", "date_of_birth": "1981-03-04"})["referral"]["id"]
    _request_and_send(pilot, sent, user="user-c")
    accepted = pilot.referral(patient={"name": "Casey Demo", "date_of_birth": "1975-05-06"}, submitted_items=[
        {"key": "recent_a1c", "value": "8%", "observed_date": RECENT},
        {"key": "renal_function", "value": "ok", "observed_date": RECENT}])["referral"]["id"]
    assert pilot.post(f"/api/me/practice/referrals/{accepted}/disposition", "user-a", {"decision": "accept"}).status_code == 200

    page = pilot.get("/api/me/practice/activity", "user-a").json()
    summary = page["summary"]
    numbers = {item["key"]: item["value"] for item in summary["numbers"]}
    assert numbers["triaged"] == 3
    assert numbers["requests_sent"] == 1, "the drafted request is not counted as sent"
    assert numbers["handed_to_scheduling"] == 1
    assert numbers["replies_received"] == 0
    names = [actor["name"] for actor in summary["actors"]]
    assert names[0] == "Lamina" and names[-1] == "you"
    staff_name = next(name for name in names if name not in {"Lamina", "you"})
    assert staff_name == "Front desk", names  # staff named by their display name
    assert summary["sentence"].startswith("Today Lamina took ") and f"{staff_name} took " in summary["sentence"]
    assert all(entry["day"] == summary["today"] for entry in page["entries"])
    assert all("actor_key" not in entry for entry in page["entries"]), "the raw actor id is never sent"
    mine = [entry for entry in page["entries"] if entry["event_type"] == "referral_accepted"]
    assert mine and all(entry["by_reader"] for entry in mine), "the reader's own actions are shown as theirs"
    # Staff read the same counts, with themselves as "you" and the physician by name.
    staff = pilot.get("/api/me/practice/activity", "user-c").json()["summary"]
    assert staff["numbers"] == summary["numbers"]
    assert "you took" in staff["sentence"] and "Front desk took" not in staff["sentence"]


def test_activity_days_follow_the_practice_time_zone(pilot: Pilot, monkeypatch: pytest.MonkeyPatch) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.referral()
    events = pilot.get("/api/me/practice/activity", "user-a").json()["entries"]
    moment = datetime.fromisoformat(events[0]["at"])
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    # Hold the clock a day later: everything recorded now is "yesterday" in the practice's day.
    monkeypatch.setattr(clock, "_now", lambda: moment + timedelta(days=1))
    later = pilot.get("/api/me/practice/activity", "user-a").json()
    assert later["summary"]["sentence"] == "Nothing has been recorded yet today."
    assert all(entry["day"] == later["summary"]["yesterday"] for entry in later["entries"])
    assert {item["value"] for item in later["summary"]["numbers"]} == {0}
