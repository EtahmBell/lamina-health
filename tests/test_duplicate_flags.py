"""Possible duplicate patients on the Patients list and Home (display only; existing matching rules).

- The flag on a referral summary is exactly what that patient's record page suggests (same rules,
  same inputs), for every patient in the practice.
- Home lists it once per group of matching records, for whoever resolves it: staff (or a physician
  with no staff). A physician with staff never gets it as a task -- only as a note on a row that is
  already their decision.
- Merging the records (the existing, reversible flow) clears the flag everywhere.
"""

from __future__ import annotations

from tests.test_pilot_foundation import RECENT, Pilot, pilot  # noqa: F401

BASE = "/api/me/practice"
SAME = {"name": "Morgan Rivera-Twin", "date_of_birth": "1980-04-12"}


def _referral(pilot: Pilot, patient: dict, user: str = "user-a") -> dict:
    return pilot.referral(user, patient=patient, submitted_items=[{"key": "recent_a1c", "value": "8%", "observed_date": RECENT}])["referral"]


def _summaries(pilot: Pilot, user: str) -> dict:
    return {item["id"]: item for item in pilot.get(f"{BASE}/referrals", user).json()}


def _home_rows(pilot: Pilot, user: str) -> list[dict]:
    home = pilot.get(f"{BASE}/home", user).json()
    return home["needs_you"] + home["waiting"] + home["prepared"]


def test_the_list_flags_exactly_what_the_patient_record_suggests(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    first, second = _referral(pilot, SAME), _referral(pilot, {**SAME, "name": "RIVERA-TWIN, MORGAN"})
    other = _referral(pilot, {"name": "Unrelated Person", "date_of_birth": "1955-01-01"})
    assert first["patient_id"] != second["patient_id"], "never matched automatically: two records"
    summaries = _summaries(pilot, "user-a")
    for referral in (first, second, other):
        flag = summaries[referral["id"]]["possible_duplicate"]
        record = pilot.get(f"{BASE}/patients/{referral['patient_id']}", "user-a").json()["possible_duplicates"]
        assert bool(flag) == bool(record), (referral["patient"]["name"], flag, record)
        if record:
            assert flag["strength"] == record[0]["strength"] and flag["count"] == len(record)
            assert set(flag["with"]) == {match["patient"]["id"] for match in record}
    assert summaries[first["id"]]["possible_duplicate"]["strength"] == "strong"
    assert {"same name", "same date of birth"} <= set(summaries[first["id"]]["possible_duplicate"]["reasons"])
    assert summaries[other["id"]]["possible_duplicate"] is None


def test_home_gives_the_duplicate_to_whoever_resolves_it_once(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    first, second = _referral(pilot, SAME), _referral(pilot, SAME)
    # Staff resolve duplicates: ONE item for the pair of records (its own row, or folded into the row
    # already listed for that referral), naming both records.
    mentions = [row for row in _home_rows(pilot, "user-c")
                if "same patient" in (row["title"] + (row.get("detail") or "")).lower()]
    assert len(mentions) == 1, mentions
    assert {first["id"], second["id"]} & {mentions[0].get("referral_id")}
    assert SAME["name"] in mentions[0]["title"] + (mentions[0].get("detail") or "")
    own = [row for row in pilot.get(f"{BASE}/home", "user-c").json()["needs_you"] if row["kind"] == "possible_duplicate"]
    if own:  # as its own row: the resolver's own status, not the referral's other owner
        assert own[0]["status"] == "Possible duplicate · to check" and own[0]["path"].startswith("/me/patients/")
        assert own[0]["title"].startswith("Check whether ") and own[0]["title"].endswith(" are the same patient")
    # The physician (with staff) is never given it as paperwork, and sees no marker on staff's rows...
    physician_needs = pilot.get(f"{BASE}/home", "user-a").json()["needs_you"]
    assert not [row for row in physician_needs if row["kind"] == "possible_duplicate"]
    assert _summaries(pilot, "user-a")[first["id"]]["possible_duplicate"] is None, "staff's row: no marker for the physician"
    assert _summaries(pilot, "user-c")[first["id"]]["possible_duplicate"], "staff see it"
    # ...but sees it, briefly, on a referral that is their decision.
    assert pilot.post(f"{BASE}/referrals/{first['id']}/mark-ready", "user-c", {"confirm_missing": ["Renal function"]}).status_code == 200
    decision = next(row for row in pilot.get(f"{BASE}/home", "user-a").json()["needs_you"] if row.get("referral_id") == first["id"])
    assert decision["kind"] == "ready_for_review" and decision["detail"].endswith("possible duplicate record, staff checking")
    assert _summaries(pilot, "user-a")[first["id"]]["possible_duplicate"], "their decision: the marker shows"


def test_a_physician_without_staff_resolves_it_and_a_merge_clears_it(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    first, second = _referral(pilot, SAME), _referral(pilot, SAME)
    # Said once on Home: as its own row, or -- one row per referral -- folded into the row already
    # listed for that referral ("· also: check whether ... are the same patient").
    rows = [row for row in pilot.get(f"{BASE}/home", "user-a").json()["needs_you"]
            if "same patient" in (row["title"] + (row.get("detail") or "")).lower()]
    assert len(rows) == 1 and rows[0]["place"] == "home", rows
    merged = pilot.post(f"{BASE}/patients/{second['patient_id']}/merge", "user-a",
                        {"into_patient_id": first["patient_id"], "reason": "Same name and date of birth"})
    assert merged.status_code == 200, merged.text
    summaries = _summaries(pilot, "user-a")
    assert summaries[first["id"]]["possible_duplicate"] is None and summaries[second["id"]]["possible_duplicate"] is None
    assert not [row for row in pilot.get(f"{BASE}/home", "user-a").json()["needs_you"]
                if "same patient" in (row["title"] + (row.get("detail") or "")).lower()]


def test_test_data_markers_are_not_name_parts(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    # Same birth date, different people: the shared "E2E" marker is not a shared name.
    a = _referral(pilot, {"name": "Vega Verify-E2E", "date_of_birth": "1970-01-02"})
    _referral(pilot, {"name": "Uma Unverified-E2E", "date_of_birth": "1970-01-02"})
    assert _summaries(pilot, "user-a")[a["id"]]["possible_duplicate"] is None


def test_closed_referrals_carry_no_marker(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    first, second = _referral(pilot, SAME), _referral(pilot, SAME)
    for referral in (first, second):
        assert pilot.post(f"{BASE}/referrals/{referral['id']}/disposition", "user-a", {"decision": "accept"}).status_code == 200
    summaries = _summaries(pilot, "user-a")
    assert summaries[first["id"]]["possible_duplicate"] is None and summaries[second["id"]]["possible_duplicate"] is None
    # The record page still suggests it (the match itself is unchanged).
    assert pilot.get(f"{BASE}/patients/{first['patient_id']}", "user-a").json()["possible_duplicates"]


def test_the_patient_record_uses_the_status_words_patients_shows(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    referral = _referral(pilot, SAME)
    for user in ("user-a", "user-c"):
        record = pilot.get(f"{BASE}/patients/{referral['patient_id']}", user).json()
        summary = _summaries(pilot, user)[referral["id"]]
        row = next(item for item in record["referrals"] if item["id"] == referral["id"])
        assert row["phase"]["label"] == summary["phase"]["label"], (user, row, summary["phase"])
        assert row["next_step_now"] == summary["standing"]["next_step_now"]
