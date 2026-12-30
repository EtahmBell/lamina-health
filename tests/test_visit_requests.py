"""Referral follow-ups: scheduling hand-offs (pilot_visit_requests, migration 0010).

The physician asks staff to book an accepted referral's visit; staff (or the physician) record ONE outcome:
confirmed with the booked time, or sent back with a note. Lamina books nothing and sends nothing outside the
practice. Stages are true stages: "requested" is sent to staff and NOT confirmed. Synthetic data only.
"""

from __future__ import annotations

import pytest

from tests.test_home_urgency import _items
from tests.test_pilot_foundation import NPI_B, Pilot, pilot  # noqa: F401

SPECIFIC = {"when": "specific", "date": "2031-01-06", "time": "10:00", "visit_type": "in_person", "note": "Mornings suit her"}
WINDOW = {"when": "window", "window": "within_2_weeks", "visit_type": "telehealth"}


def _accepted(pilot: Pilot, staff: bool = True) -> str:
    pilot.ready_physician()
    pilot.add_rule()
    if staff:
        pilot.add_staff()
    rid = pilot.referral(patient={"name": "Visit Example (Synthetic)", "date_of_birth": "1970-01-01"}, submitted_items=_items())["referral"]["id"]
    accepted = pilot.post(f"/api/me/practice/referrals/{rid}/disposition", "user-a", {"decision": "accept"})
    assert accepted.status_code == 200, accepted.text
    return rid


def _visit(pilot: Pilot, rid: str, user: str = "user-a") -> dict | None:
    response = pilot.get(f"/api/me/practice/referrals/{rid}", user)
    assert response.status_code == 200, response.text
    return response.json()["visit"]


def _home(pilot: Pilot, user: str) -> dict:
    response = pilot.get("/api/me/practice/home", user)
    assert response.status_code == 200, response.text
    return response.json()


def test_no_visit_until_one_is_requested_and_only_after_accepting(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    rid = pilot.referral(submitted_items=_items())["referral"]["id"]
    assert _visit(pilot, rid) is None
    refused = pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", WINDOW)
    assert refused.status_code == 409 and refused.json()["detail"]["code"] == "visit_not_accepted"
    assert pilot.store.fetch_all("SELECT id FROM pilot_visit_requests") == []


def test_the_physician_requests_a_specific_time_and_staff_see_it_on_home(pilot: Pilot) -> None:
    rid = _accepted(pilot)
    response = pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", SPECIFIC)
    assert response.status_code == 200, response.text
    visit = response.json()["visit"]
    assert visit["status"] == "requested" and visit["when"] == "specific" and visit["requested_time"].startswith("2031-01-06T10:00")
    assert visit["visit_type"] == "in_person" and visit["note"] == "Mornings suit her" and visit["confirmed_time"] is None
    # True stage: requested, sent to staff, not confirmed.
    [event] = pilot.store.events(event_type="visit_requested")
    assert event["metadata"]["sent_to"] == "staff" and event["metadata"]["confirmed"] is False and event["referral_id"] == rid
    # Staff's queue: "Schedule <patient>" with what was asked and by whom.
    row = next(item for item in _home(pilot, "user-c")["needs_you"] if item["kind"] == "schedule_visit")
    assert row["title"] == "Schedule Visit Example (Synthetic)"
    assert row["detail"].startswith("Jan 6, 2031, 10:00 AM requested by ") and row["action"] == "Schedule"
    # The physician isn't asked to do it: it is waiting on staff.
    physician = _home(pilot, "user-a")
    assert not [item for item in physician["needs_you"] if item["kind"] == "schedule_visit"]
    waiting = next(item for item in physician["waiting"] if item.get("referral_id") == rid)
    assert "not confirmed yet" in waiting["detail"] and "Front desk" in waiting["title"]
    # Activity says so in the same words: sent to Front desk, not confirmed.
    entries = pilot.get("/api/me/practice/activity", "user-a").json()["entries"]
    requested = next(entry for entry in entries if entry["event_type"] == "visit_requested")
    assert requested["what"].startswith("Visit requested · sent to Front desk")
    # No external message of any kind.
    assert pilot.store.fetch_all("SELECT id FROM outbound_messages") == []


def test_a_window_request_reads_as_the_window(pilot: Pilot) -> None:
    rid = _accepted(pilot)
    assert pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", WINDOW).status_code == 200
    row = next(item for item in _home(pilot, "user-c")["needs_you"] if item["kind"] == "schedule_visit")
    assert row["detail"].startswith("within 2 weeks requested by ")
    ranged = {"when": "window", "window": "range", "window_start": "2031-01-06", "window_end": "2031-01-17", "visit_type": "in_person"}
    assert pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", ranged).status_code == 409  # one open request at a time
    bad = {"when": "window", "window": "range", "window_start": "2031-01-17", "window_end": "2031-01-06", "visit_type": "in_person"}
    assert pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", bad).status_code == 422


def test_only_the_physician_requests_a_visit(pilot: Pilot) -> None:
    rid = _accepted(pilot)
    refused = pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-c", WINDOW)
    assert refused.status_code == 403 and refused.json()["detail"]["code"] == "physician_required"


def test_staff_confirm_with_the_final_time_and_it_is_recorded_once(pilot: Pilot) -> None:
    rid = _accepted(pilot)
    pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", SPECIFIC)
    confirmed = pilot.post(f"/api/me/practice/referrals/{rid}/visit/confirm", "user-c", {"date": "2031-01-07", "time": "14:30"})
    assert confirmed.status_code == 200, confirmed.text
    visit = confirmed.json()["visit"]
    assert visit["status"] == "confirmed" and visit["confirmed_time"].startswith("2031-01-07T14:30")
    assert visit["outcome_by_name"] == "Front desk"
    [event] = pilot.store.events(event_type="visit_confirmed")
    assert event["metadata"]["differs"] is True and event["metadata"]["role"] == "staff" and "demo_simulated" not in event["metadata"]
    # Off staff's queue; nothing waits on anyone.
    assert not [item for item in _home(pilot, "user-c")["needs_you"] if item["kind"] == "schedule_visit"]
    assert not [item for item in _home(pilot, "user-a")["waiting"] if item.get("referral_id") == rid]
    again = pilot.post(f"/api/me/practice/referrals/{rid}/visit/confirm", "user-c", {"date": "2031-01-08", "time": "09:00"})
    assert again.status_code == 409
    assert pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", WINDOW).json()["detail"]["code"] == "visit_already_confirmed"
    # Postgres triggers: what was asked is fixed, and the outcome is recorded once.
    row = pilot.store.fetch_one("SELECT * FROM pilot_visit_requests WHERE referral_id = ?", (rid,))
    with pytest.raises(Exception):
        pilot.store.execute([("UPDATE pilot_visit_requests SET confirmed_time = '2031-02-01T09:00+00:00' WHERE id = ?", (row["id"],))])
    with pytest.raises(Exception):
        pilot.store.execute([("UPDATE pilot_visit_requests SET note = 'rewritten' WHERE id = ?", (row["id"],))])


def test_a_request_sent_back_becomes_the_physicians_needs_you_item_and_can_be_asked_again(pilot: Pilot) -> None:
    rid = _accepted(pilot)
    pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", SPECIFIC)
    assert pilot.post(f"/api/me/practice/referrals/{rid}/visit/return", "user-c", {"note": "  "}).status_code == 422
    returned = pilot.post(f"/api/me/practice/referrals/{rid}/visit/return", "user-c", {"note": "No clinic on Jan 6"})
    assert returned.status_code == 200, returned.text
    assert returned.json()["visit"]["status"] == "returned"
    row = next(item for item in _home(pilot, "user-a")["needs_you"] if item["kind"] == "visit_returned")
    assert row["title"] == "Front desk sent back Visit Example (Synthetic)’s visit request" and "No clinic on Jan 6" in row["detail"]
    assert len(pilot.store.events(event_type="visit_returned")) == 1
    # A new request is a new row (the sent-back one is kept).
    assert pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", WINDOW).status_code == 200
    assert len(pilot.store.fetch_all("SELECT id FROM pilot_visit_requests WHERE referral_id = ?", (rid,))) == 2
    assert not [item for item in _home(pilot, "user-a")["needs_you"] if item["kind"] == "visit_returned"]


def test_without_staff_the_physician_does_the_scheduling_task(pilot: Pilot) -> None:
    rid = _accepted(pilot, staff=False)
    pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", WINDOW)
    row = next(item for item in _home(pilot, "user-a")["needs_you"] if item["kind"] == "schedule_visit")
    assert row["detail"] == "within 2 weeks requested by you"
    assert pilot.post(f"/api/me/practice/referrals/{rid}/visit/confirm", "user-a", {"date": "2031-01-07", "time": "09:00"}).status_code == 200


def test_another_practice_can_neither_see_nor_confirm_the_request(pilot: Pilot) -> None:
    rid = _accepted(pilot)
    pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", SPECIFIC)
    pilot.ready_physician("user-b", NPI_B)
    assert pilot.get(f"/api/me/practice/referrals/{rid}", "user-b").status_code == 404
    for path, body in (("visit/confirm", {"date": "2031-01-07", "time": "09:00"}), ("visit/return", {"note": "x"}), ("visit", WINDOW)):
        response = pilot.post(f"/api/me/practice/referrals/{rid}/{path}", "user-b", body)
        assert response.status_code == 404, (path, response.text)
    assert pilot.store.fetch_one("SELECT status FROM pilot_visit_requests WHERE referral_id = ?", (rid,))["status"] == "requested"
    assert not [item for item in _home(pilot, "user-b")["needs_you"] if item["kind"] == "schedule_visit"]


def test_the_shared_phase_words_follow_the_hand_off_and_staff_wait_from_the_request(pilot: Pilot) -> None:
    rid = _accepted(pilot)
    phase = lambda user: pilot.get(f"/api/me/practice/referrals/{rid}", user).json()["phase"]["label"]  # noqa: E731
    assert phase("user-a") == "Accepted · book in your scheduler"
    pilot.post(f"/api/me/practice/referrals/{rid}/visit", "user-a", WINDOW)
    assert phase("user-a") == "Accepted · visit requested, not confirmed"
    listed = next(item for item in pilot.get("/api/me/practice/referrals", "user-a").json() if item["id"] == rid)
    assert listed["phase"]["label"] == "Accepted · visit requested, not confirmed", "Patients reads the same words"
    row = next(item for item in _home(pilot, "user-c")["needs_you"] if item["kind"] == "schedule_visit")
    requested_at = pilot.store.fetch_one("SELECT created_at FROM pilot_visit_requests WHERE referral_id = ?", (rid,))["created_at"]
    assert row["arrived_at"] == requested_at, "the item waits from the request, not the referral's arrival"
    pilot.post(f"/api/me/practice/referrals/{rid}/visit/confirm", "user-c", {"date": "2031-01-07", "time": "09:00"})
    assert phase("user-a") == "Accepted · visit booked"
