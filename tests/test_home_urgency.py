"""Home, quieter (boards 44-45): urgency on Needs-you items, and "Later" kept on the server.

URGENCY RULE (backend/pilot/urgency.py): an item is urgent ONLY when the physician's own confirmed
"Urgent if" rule matched, or the referring office marked the referral urgent. Never from Lamina's own
judgment, a model score, a suggested priority or a correction. Synthetic data only.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from backend.pilot.urgency import derive_urgency, rule_matches
from tests.test_pilot_foundation import DIABETES_RULE, RECENT, Pilot, pilot  # noqa: F401

ROOT = Path(__file__).resolve().parents[1]
MATCH = {"rule_id": "rule-1", "rule_version": 1, "phrase": "heart rate over 120"}


# ------------------------------------------------------------------------------ the rule, pure


def test_without_either_source_an_item_is_never_urgent() -> None:
    assert derive_urgency(matches=[], confirmed_rule_ids=set(), sender_priority=None, sender_label="Okafor Clinic") == \
        {"urgent": False, "urgent_source": None}
    for priority in ("routine", "soon", "", None):
        assert derive_urgency(matches=[], confirmed_rule_ids={"rule-1"}, sender_priority=priority, sender_label="X")["urgent"] is False


def test_a_confirmed_urgent_if_rule_makes_it_urgent_and_says_whose_rule() -> None:
    result = derive_urgency(matches=[MATCH], confirmed_rule_ids={"rule-1"}, sender_priority=None, sender_label=None)
    assert result == {"urgent": True, "urgent_source": {"kind": "physician_rule", "text": "Your rule: heart rate over 120"}}
    staff = derive_urgency(matches=[MATCH], confirmed_rule_ids={"rule-1"}, sender_priority=None, sender_label=None,
                           physician_view=False, doctor="Dr. Testwell")
    assert staff["urgent_source"]["text"] == "Dr. Testwell’s rule: heart rate over 120"


def test_an_unconfirmed_rule_never_makes_it_urgent() -> None:
    """An inferred rule (never confirmed by a physician) is not the physician's rule."""
    assert derive_urgency(matches=[MATCH], confirmed_rule_ids=set(), sender_priority=None, sender_label=None)["urgent"] is False


def test_the_referring_office_marking_it_urgent_makes_it_urgent() -> None:
    result = derive_urgency(matches=[], confirmed_rule_ids=set(), sender_priority="urgent", sender_label="Dr. Okafor’s office")
    assert result == {"urgent": True, "urgent_source": {"kind": "referring_office", "text": "Marked urgent by Dr. Okafor’s office"}}
    # The physician's own rule is the more specific reason when both apply.
    both = derive_urgency(matches=[MATCH], confirmed_rule_ids={"rule-1"}, sender_priority="urgent", sender_label="X")
    assert both["urgent_source"]["kind"] == "physician_rule"


def test_only_the_urgency_match_rationale_counts_never_a_priority() -> None:
    recommendation = {
        "suggested_priority": "urgent",  # a priority (which a correction or a model could set) is ignored
        "rationale": [
            {"code": "sender_priority", "source": {"kind": "submitted_item"}, "params": {"priority": "urgent"}},
            {"code": "urgency_match", "source": {"kind": "practice_rule", "rule_id": "rule-9", "rule_version": 2},
             "params": {"phrase": "diabetic ketoacidosis"}},
            {"code": "urgency_match", "source": {"kind": "document"}, "params": {"phrase": "not a rule"}},
        ],
    }
    assert rule_matches(recommendation) == [{"rule_id": "rule-9", "rule_version": 2, "phrase": "diabetic ketoacidosis"}]
    assert rule_matches({"suggested_priority": "urgent", "rationale": []}) == []
    assert rule_matches(None) == []


def test_home_derives_urgency_in_one_place_with_the_rule_written_down() -> None:
    home = (ROOT / "backend" / "pilot" / "home.py").read_text(encoding="utf-8")
    assert 'item["priority"]' not in home, "Home never ranks or tags by a suggested priority"
    assert "derive_urgency(" not in home, "Home reads the urgency the referral list derived (one place)"
    assert 'summary.get("urgent")' in home
    intake = (ROOT / "backend" / "pilot" / "intake.py").read_text(encoding="utf-8")
    assert "attach_urgency(self.store" in intake, "the referral list (Home and Patients) gets urgency in one place"
    urgency = (ROOT / "backend" / "pilot" / "urgency.py").read_text(encoding="utf-8")
    assert "URGENCY RULE" in urgency and "Never from Lamina's own judgment" in urgency
    assert "def attach_urgency(" in urgency and "derive_urgency(" in urgency.split("def attach_urgency(")[1]


# ---------------------------------------------------------------------------- Home (Postgres)


def _needs(pilot: Pilot, user: str = "user-a") -> list[dict]:
    response = pilot.get("/api/me/practice/home", user)
    assert response.status_code == 200, response.text
    return response.json()["needs_you"]


def _items(**extra) -> list[dict]:
    return [{"key": "recent_a1c", "value": "HbA1c 8.1 %", "observed_date": RECENT},
            {"key": "renal_function", "value": "eGFR 80", "observed_date": RECENT}]


def _row(pilot: Pilot, referral_id: str, user: str = "user-a") -> dict:
    return next(item for item in _needs(pilot, user) if item.get("referral_id") == referral_id)


def test_home_items_carry_urgency_only_from_the_two_sources(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    by_rule = pilot.referral(patient={"name": "Ruled Urgent (Synthetic)", "date_of_birth": "1970-01-01"}, submitted_items=_items(),
                             reason="Type 2 diabetes not at goal; recent diabetic ketoacidosis admission")["referral"]["id"]
    by_office = pilot.referral(patient={"name": "Office Urgent (Synthetic)", "date_of_birth": "1971-01-01"}, submitted_items=_items(),
                               sender_priority="urgent")["referral"]["id"]
    plain = pilot.referral(patient={"name": "Not Urgent (Synthetic)", "date_of_birth": "1972-01-01"}, submitted_items=_items(),
                           sender_priority="soon")["referral"]["id"]

    rule = _row(pilot, by_rule)
    assert rule["urgent"] is True
    assert rule["urgent_source"] == {"kind": "physician_rule", "text": "Your rule: diabetic ketoacidosis"}
    office = _row(pilot, by_office)
    assert office["urgent"] is True
    assert office["urgent_source"] == {"kind": "referring_office", "text": "Marked urgent by Rivera Family Medicine"}
    calm = _row(pilot, plain)
    assert calm["urgent"] is False and calm["urgent_source"] is None
    for row in (rule, office, calm):
        assert row["arrived_at"] and row["key"]
    # Patients reads the same urgency from the referral list (same sort, same "Most urgent first" label).
    listed = {item["id"]: item for item in pilot.get("/api/me/practice/referrals", "user-a").json()}
    assert (listed[by_rule]["urgent"], listed[by_rule]["urgent_source"]) == (True, rule["urgent_source"])
    assert (listed[by_office]["urgent"], listed[by_office]["urgent_source"]) == (True, office["urgent_source"])
    assert (listed[plain]["urgent"], listed[plain]["urgent_source"]) == (False, None)
    # The referral page and the patient record read the same urgency (board 46's Urgency chip, the patient's rows).
    for rid, row in ((by_rule, rule), (by_office, office), (plain, calm)):
        detail = pilot.get(f"/api/me/practice/referrals/{rid}", "user-a").json()
        assert (detail["urgent"], detail["urgent_source"]) == (row["urgent"], row["urgent_source"])
        patient_id = detail["referral"]["patient_id"]
        record = pilot.get(f"/api/me/practice/patients/{patient_id}", "user-a").json()
        listed_there = next(item for item in record["referrals"] if item["id"] == rid)
        assert (listed_there["urgent"], listed_there["urgent_source"]) == (row["urgent"], row["urgent_source"])

    # A physician correcting the priority to urgent is not one of the two sources: still no tag.
    corrected = pilot.post(f"/api/me/practice/referrals/{plain}/correct", "user-a", {"suggested_priority": "urgent"})
    assert corrected.status_code == 200, corrected.text
    assert _row(pilot, plain)["urgent"] is False


def test_staff_read_whose_rule_it_was(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    pilot.referral(patient={"name": "Ruled Urgent (Synthetic)", "date_of_birth": "1970-01-01"},
                   reason="Type 2 diabetes not at goal; diabetic ketoacidosis last month")
    home = pilot.get("/api/me/practice/home", "user-c").json()
    rows = [item for item in home["needs_you"] + home["waiting"] if item.get("urgent")]
    for row in rows:
        assert not row["urgent_source"]["text"].startswith("Your rule"), "staff never read the physician's rule as theirs"


def test_later_sets_an_item_aside_until_the_practices_next_day_and_undo_brings_it_back(pilot: Pilot, monkeypatch) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    rid = pilot.referral(submitted_items=_items())["referral"]["id"]
    key = _row(pilot, rid)["key"]

    # Opening the item does not remove it: only finishing the work (or Later) does.
    assert pilot.get(f"/api/me/practice/referrals/{rid}", "user-a").status_code == 200
    assert _row(pilot, rid)["key"] == key

    deferred = pilot.post("/api/me/practice/home/later", "user-a", {"key": key})
    assert deferred.status_code == 200, deferred.text
    home = pilot.get("/api/me/practice/home", "user-a").json()
    assert all(item.get("referral_id") != rid for item in home["needs_you"])
    assert [item["key"] for item in home["later"]] == [key]
    counts = pilot.get("/api/me/practice/home/counts", "user-a").json()
    assert counts["needs_you"] == len([item for item in home["needs_you"] if item.get("place") == "home"])
    events = [event["event_type"] for event in pilot.store.events(event_type="home_item_deferred")]
    assert events == ["home_item_deferred"]

    restored = pilot.post("/api/me/practice/home/later/undo", "user-a", {"key": key})
    assert restored.status_code == 200, restored.text
    assert _row(pilot, rid)["key"] == key
    assert pilot.get("/api/me/practice/home", "user-a").json()["later"] == []
    assert len(pilot.store.events(event_type="home_item_restored")) == 1

    # Later again; on the practice's next day it is back on Home by itself.
    assert pilot.post("/api/me/practice/home/later", "user-a", {"key": key}).status_code == 200
    assert all(item.get("referral_id") != rid for item in _needs(pilot))
    from backend.pilot import home as home_module

    tomorrow = datetime.now(UTC) + timedelta(days=1)
    monkeypatch.setattr(home_module, "_now", lambda: tomorrow)
    assert _row(pilot, rid)["key"] == key


def test_later_is_per_reader_and_only_for_what_home_lists(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    rid = pilot.referral(submitted_items=_items())["referral"]["id"]
    key = _row(pilot, rid)["key"]
    refused = pilot.post("/api/me/practice/home/later", "user-a", {"key": "ready_for_review-not-a-real-item"})
    assert refused.status_code == 404
    assert refused.json()["detail"]["code"] == "home_item_not_found"
    assert pilot.store.fetch_all("SELECT id FROM pilot_home_deferrals") == []
    assert pilot.post("/api/me/practice/home/later", "user-a", {"key": key}).status_code == 200
    # The row records who, what and which practice day -- and nothing can rewrite it but the restore.
    row = pilot.store.fetch_one("SELECT * FROM pilot_home_deferrals")
    assert row["actor"] == "user:user-a" and row["item_key"] == key and row["restored_at"] is None
    with pytest.raises(Exception):
        pilot.store.execute([("UPDATE pilot_home_deferrals SET deferred_day = '2099-01-01' WHERE id = ?", (row["id"],))])
