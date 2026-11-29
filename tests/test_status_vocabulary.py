"""One status vocabulary everywhere, including the assistant; dates in the practice's time zone.

- Asked "where is <patient>'s referral?", the assistant states the SAME status label Patients shows
  that reader (standing.referral_phase), at every phase, for the physician and for staff.
- Information requests are described in the "What I did" stage words: a draft is "Prepared · not
  sent", never "Sent"; a reply is "Received" until verified.
- Dates are in the practice's time zone: around midnight UTC, "today" and "yesterday" are the
  practice's (America/Los_Angeles by default), in the assistant and on Home.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime

import pytest

from backend.pilot import api as pilot_api
from backend.pilot import clock
from backend.pilot.activity import REQUEST_STAGES
from tests.test_pilot_agent import _request_and_send
from tests.test_pilot_foundation import RECENT, Pilot, pilot  # noqa: F401
from tests.test_pilot_onboarding import _h

MSG = "/api/me/practice/assistant/messages"


class _Disabled:
    available = False


def _setup(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    pilot.client.app.dependency_overrides[pilot_api.get_pilot_services]().assistant._client = _Disabled()


def _say(pilot: Pilot, text: str, user: str) -> str:
    response = pilot.post(MSG, user, {"text": text})
    assert response.status_code == 201, response.text
    reply = response.json()["reply"]["reply"]  # the agent message; its structured reply
    return " ".join(reply.get("paragraphs", []) + reply.get("bullets", []))


def _label(pilot: Pilot, rid: str, user: str) -> str:
    return next(item for item in pilot.get("/api/me/practice/referrals", user).json() if item["id"] == rid)["phase"]["label"]


def _new(pilot: Pilot, name: str, **overrides) -> str:
    return pilot.referral(patient={"name": name, "date_of_birth": "1970-01-02"},
                          submitted_items=[{"key": "recent_a1c", "value": "8%", "observed_date": RECENT}], **overrides)["referral"]["id"]


def test_asked_where_a_referral_is_the_assistant_uses_the_status_patients_shows(pilot: Pilot) -> None:
    _setup(pilot)
    phases = {}
    # To check (staff paperwork) -- just received and triaged.
    phases["to_check"] = _new(pilot, "Avery Tocheck")
    # A drafted request: prepared, not sent.
    drafted = _new(pilot, "Blair Drafted")
    pilot.post(f"/api/me/practice/referrals/{drafted}/request-information", "user-c", {})
    phases["request_to_send"] = drafted
    # Sent: waiting on the referring office.
    sent = _new(pilot, "Casey Waiting")
    _request_and_send(pilot, sent, user="user-c")
    phases["waiting_office"] = sent
    # Marked ready by staff while an item is still missing.
    ready = _new(pilot, "Devon Ready")
    assert pilot.post(f"/api/me/practice/referrals/{ready}/mark-ready", "user-c", {"confirm_missing": ["Renal function"]}).status_code == 200
    phases["ready"] = ready
    # Flagged for the physician.
    flagged = _new(pilot, "Emery Flagged")
    pilot.post(f"/api/me/practice/referrals/{flagged}/escalate", "user-c", {"note": "Please look"})
    phases["flagged"] = flagged
    # Closed by the physician's decision.
    accepted = _new(pilot, "Finley Accepted")
    assert pilot.post(f"/api/me/practice/referrals/{accepted}/disposition", "user-a", {"decision": "accept"}).status_code == 200
    phases["accepted"] = accepted
    declined = _new(pilot, "Gray Declined")
    pilot.post(f"/api/me/practice/referrals/{declined}/disposition", "user-a", {"decision": "decline", "reason": "Outside scope"})
    phases["declined"] = declined

    names = {"to_check": "Avery Tocheck", "request_to_send": "Blair Drafted", "waiting_office": "Casey Waiting",
             "ready": "Devon Ready", "flagged": "Emery Flagged", "accepted": "Finley Accepted", "declined": "Gray Declined"}
    seen_labels = set()
    for phase, rid in phases.items():
        for user in ("user-a", "user-c"):
            label = _label(pilot, rid, user)
            seen_labels.add(label)
            answer = _say(pilot, f"Where is {names[phase]}'s referral?", user)
            assert f"Status: {label}." in answer, (phase, user, label, answer)
            # The assistant never uses the old raw words the app no longer shows.
            for raw in ("triaged — needs review", "waiting on information", "ready for the physician's decision"):
                assert raw not in answer, (phase, user, raw, answer)
    assert len(seen_labels) >= 8, "the phases above really are different statuses"

    # A drafted request is "Prepared · not sent" -- never "Sent".
    drafted_answer = _say(pilot, "Where is Blair Drafted's referral?", "user-c")
    assert REQUEST_STAGES["draft"] in drafted_answer and "Sent" not in drafted_answer.replace(REQUEST_STAGES["draft"], "")
    # The next step is the Patients "Next:" line, and staff read the agent in the third person.
    for user in ("user-a", "user-c"):
        summary = next(item for item in pilot.get("/api/me/practice/referrals", user).json() if item["id"] == phases["to_check"])
        answer = _say(pilot, "Where is Avery Tocheck's referral?", user)
        assert f"Next: {summary['standing']['next_step_now']}." in answer, (user, answer)
        assert "next step:" not in answer
    staff_answer = _say(pilot, "Where is Avery Tocheck's referral?", "user-c")
    assert re.search(r"Dr\. [^.]+’s agent triaged it", staff_answer) and "I triaged" not in staff_answer, staff_answer
    assert "I triaged it" in _say(pilot, "Where is Avery Tocheck's referral?", "user-a")
    # Missing items with no request yet: said plainly (not left to be read as "requested").
    assert "Information requests: none prepared yet" in _say(pilot, "Where is Avery Tocheck's referral?", "user-a")
    # A sent request is "Sent today", and the referral waits on the referring office.
    sent_answer = _say(pilot, "Where is Casey Waiting's referral?", "user-a")
    assert "Sent today (" in sent_answer and "Waiting on the referring office." in sent_answer


def test_the_assistants_dates_are_the_practices_day_around_midnight_utc(pilot: Pilot, monkeypatch: pytest.MonkeyPatch) -> None:
    _setup(pilot)
    # 05:00 UTC on Nov 29 is 9 pm on Nov 28 in Los Angeles (the default practice zone).
    _new(pilot, "Harper Lateevening", received_at="2026-11-29T05:00:00+00:00")
    # 07:30 UTC on Nov 28 is 11:30 pm on Nov 27 in Los Angeles: "yesterday" there, though it is Nov 28 in UTC.
    _new(pilot, "Indigo Yesterday", received_at="2026-11-28T07:30:00+00:00")
    # The timeline gives practice-local times (its events were just recorded: "today at ..."), never UTC
    # or raw timestamps.
    history = _say(pilot, "Summarize the history of Harper Lateevening's referral", "user-a")
    assert "today at" in history, history
    assert not re.search(r"\bUTC\b|\d{4}-\d{2}-\d{2}T?\s?\d{2}:\d{2}", history), history
    # Now: 06:30 UTC on Nov 29 = 10:30 pm on Nov 28 in Los Angeles.
    monkeypatch.setattr(clock, "_now", lambda: datetime(2026, 11, 29, 6, 30, tzinfo=UTC))
    assert "received today." in _say(pilot, "Where is Harper Lateevening's referral?", "user-a")
    assert "received yesterday." in _say(pilot, "Where is Indigo Yesterday's referral?", "user-a")
    # The same moments for a practice in New York (UTC-5): 07:30 UTC on Nov 28 is 2:30 am Nov 28 there,
    # and now (06:30 UTC Nov 29) is 1:30 am Nov 29 -- so that referral is "yesterday" there too, while
    # 05:00 UTC Nov 29 (midnight in New York) is "today".
    assert pilot.client.put("/api/me/practice/time-zone", json={"time_zone": "America/New_York"}, headers=_h("user-a")).status_code == 200
    assert "received today." in _say(pilot, "Where is Harper Lateevening's referral?", "user-a")
    # 03:00 UTC on Nov 29 is 10 pm on Nov 28 in New York: a referral received at 23:30 UTC on Nov 28
    # (6:30 pm there) is "today" -- in UTC it would already be "yesterday".
    monkeypatch.setattr(clock, "_now", lambda: datetime(2026, 11, 29, 3, 0, tzinfo=UTC))
    _new(pilot, "Jules Evening", received_at="2026-11-28T23:30:00+00:00")
    assert "received today." in _say(pilot, "Where is Jules Evening's referral?", "user-a")


def test_practice_time_zone_is_an_audited_admin_setting(pilot: Pilot) -> None:
    _setup(pilot)
    status = pilot.get("/api/me/practice/status", "user-a").json()
    assert status["practice"]["time_zone"] == "America/Los_Angeles", "the default for a practice"
    put = lambda user, body: pilot.client.put("/api/me/practice/time-zone", json=body, headers=_h(user))
    assert put("user-c", {"time_zone": "America/New_York"}).status_code == 403, "staff can't change it"
    assert put("user-a", {"time_zone": "Mars/Olympus"}).status_code == 422, "only real IANA zones"
    changed = put("user-a", {"time_zone": "America/New_York"})
    assert changed.status_code == 200 and changed.json()["time_zone"] == "America/New_York"
    events = [e for e in pilot.store.events(practice_id=status["practice"]["id"], event_type="practice_time_zone_changed")]
    assert events and events[-1]["metadata"] == {"from": "America/Los_Angeles", "to": "America/New_York"}


def test_day_labels_follow_the_practice_zone_not_utc() -> None:
    zone = clock.practice_zone({"time_zone": "America/Los_Angeles"})
    now = datetime(2026, 11, 29, 6, 30, tzinfo=UTC)  # 10:30 pm Nov 28 in Los Angeles
    assert clock.day_label("2026-11-29T05:00:00+00:00", zone, now) == "today"      # 9 pm Nov 28 LA
    assert clock.day_label("2026-11-28T08:01:00+00:00", zone, now) == "today"      # 0:01 am Nov 28 LA
    assert clock.day_label("2026-11-28T07:59:00+00:00", zone, now) == "yesterday"  # 11:59 pm Nov 27 LA
    assert clock.day_label("2026-11-20T12:00:00+00:00", zone, now) == "Nov 20"
    assert clock.day_label("2025-03-01T12:00:00+00:00", zone, now) == "Mar 1, 2025"
    assert clock.time_label("2026-11-29T05:00:00+00:00", zone, now) == "today at 9:00 PM"
    utc = clock.practice_zone({"time_zone": "UTC"})
    assert clock.day_label("2026-11-28T07:59:00+00:00", utc, now) == "yesterday"
    assert clock.day_label("2026-11-29T05:00:00+00:00", utc, now) == "today"
    assert clock.practice_zone({"time_zone": "Not/AZone"}).key == "America/Los_Angeles", "an unknown zone falls back"


def test_home_says_when_in_the_practices_day(pilot: Pilot, monkeypatch: pytest.MonkeyPatch) -> None:
    _setup(pilot)
    rid = _new(pilot, "Kai Requested")
    _request_and_send(pilot, rid, user="user-c")
    # Sent at 07:30 UTC on Nov 28 (11:30 pm on Nov 27 in Los Angeles); now 09:00 UTC on Nov 28 (1 am on
    # Nov 28 there). Only 1.5 hours apart -- but in the practice's day it was sent "yesterday".
    pilot.store.execute([("UPDATE missing_information_requests SET sent_at = ? WHERE referral_id = ?",
                          ("2026-11-28T07:30:00+00:00", rid))])
    monkeypatch.setattr(clock, "_now", lambda: datetime(2026, 11, 28, 9, 0, tzinfo=UTC))
    home = pilot.get("/api/me/practice/home", "user-c").json()
    row = next(item for item in home["needs_you"] + home["waiting"] if item.get("referral_id") == rid)
    assert "yesterday" in row["detail"], row
    # And the same moment, seen at 06:30 UTC on Nov 29 (10:30 pm on Nov 28 in Los Angeles): sent at 23:30
    # UTC on Nov 28 is 3:30 pm the same day there -- "today", although UTC's calendar says yesterday.
    pilot.store.execute([("UPDATE missing_information_requests SET sent_at = ? WHERE referral_id = ?",
                          ("2026-11-28T23:30:00+00:00", rid))])
    monkeypatch.setattr(clock, "_now", lambda: datetime(2026, 11, 29, 6, 30, tzinfo=UTC))
    home = pilot.get("/api/me/practice/home", "user-c").json()
    row = next(item for item in home["needs_you"] + home["waiting"] if item.get("referral_id") == rid)
    assert "today" in row["detail"] and "yesterday" not in row["detail"], row


def test_a_patient_named_in_full_is_answered_even_when_another_shares_part_of_the_name(pilot: Pilot) -> None:
    _setup(pilot)
    morgan = _new(pilot, "Morgan Leeward")
    _new(pilot, "Riley Leeward")
    answer = _say(pilot, "Where is Morgan Leeward's referral?", "user-a")
    assert answer.startswith("Morgan Leeward") and f"Status: {_label(pilot, morgan, 'user-a')}." in answer, answer
    assert "Riley" not in answer
