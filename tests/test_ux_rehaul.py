"""UX rehaul ("quiet agent"): the small read changes the new pages use, on Postgres.

- one status vocabulary (`phase`: whose move it is) shared by Home, Patients and Activity;
- one owner per referral (marked ready with an item missing and a request out: listed once);
- the narrative sentence (deterministic, from the same Home list; third person for staff);
- each needs item in exactly one place (Home or the Activity inbox);
- "What I did": truthful stages and named actors;
- the assistant records the page a question came from, and lists recent subjects;
- summaries carry age (only from a recorded date of birth), reason and the reader's last view.
"""

from __future__ import annotations

from datetime import date

from backend.pilot.activity import ACTIVITY_EVENTS, STAGES
from backend.pilot.intake import patient_age
from backend.pilot.standing import referral_phase
from backend.pilot.voice import Voice
from tests.test_pilot_agent import _request_and_send
from tests.test_pilot_foundation import RECENT, Pilot, pilot  # noqa: F401

PHYSICIAN, STAFF = Voice(physician=True, doctor="Dr. Avery Testwell"), Voice(physician=False, doctor="Dr. Avery Testwell")
OPEN = {"unverified_items": [], "has_draft": False, "waiting_on_office": False}


def _setup(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()


# ----------------------------------------------------------------- the vocabulary (pure)


def test_phase_is_one_label_per_referral_with_one_owner() -> None:
    # A referral marked ready while a request is still out belongs to the physician's decision.
    ready = referral_phase(status="ready_for_review", standing={**OPEN, "waiting_on_office": True}, voice=STAFF, staff_paperwork=True)
    assert ready == {"key": "ready", "owner": "physician", "label": "Ready for Dr. Avery Testwell’s decision", "needs_you": False}
    gaps = referral_phase(status="ready_for_review", standing={**OPEN, "open_items": ["Thyroid ultrasound"]}, voice=PHYSICIAN, staff_paperwork=True)
    assert gaps["label"] == "Ready for your decision · 1 item still open", "ready never hides what is still missing"
    assert referral_phase(status="ready_for_review", standing=OPEN, voice=PHYSICIAN, staff_paperwork=True)["label"] == "Ready for your decision"
    # Paperwork is staff's when the practice has staff, the physician's otherwise.
    draft = {**OPEN, "has_draft": True}
    assert referral_phase(status="triaged", standing=draft, voice=STAFF, staff_paperwork=True)["label"] == "Request to send"
    assert referral_phase(status="triaged", standing=draft, voice=PHYSICIAN, staff_paperwork=True)["label"] == "With staff · request to send"
    solo = referral_phase(status="triaged", standing=draft, voice=PHYSICIAN, staff_paperwork=False)
    assert solo["needs_you"] and solo["owner"] == "you"
    assert referral_phase(status="needs_information", standing={**OPEN, "waiting_on_office": True}, voice=PHYSICIAN,
                          staff_paperwork=True)["owner"] == "office"
    assert referral_phase(status="triaged", standing=OPEN, voice=STAFF, staff_paperwork=True, escalated=True)["label"] == "Flagged for Dr. Avery Testwell"
    # A correction a newer rule disagrees with is the physician's to resolve, before anything else.
    assert referral_phase(status="triaged", standing=OPEN, voice=PHYSICIAN, staff_paperwork=True, has_conflict=True)["label"] == "Correction to resolve"
    # Both a fit question and a drafted request: each reader sees their own move first.
    both = {**OPEN, "has_draft": True}
    assert referral_phase(status="triaged", standing=both, voice=STAFF, staff_paperwork=True, fit_question=True)["label"] == "Request to send · fit question for Dr. Avery Testwell"
    assert referral_phase(status="triaged", standing=both, voice=PHYSICIAN, staff_paperwork=True, fit_question=True)["label"] == "Fit question for you · request drafted for staff"
    # Accepted is never "booked": scheduling isn't connected.
    assert referral_phase(status="accepted", standing=OPEN, voice=PHYSICIAN, staff_paperwork=True)["label"] == "Accepted · book in your scheduler"


def test_age_only_from_a_recorded_date_of_birth() -> None:
    assert patient_age("1970-01-02", date(2026, 11, 28)) == 56
    assert patient_age("1970-12-31", date(2026, 11, 28)) == 55
    assert patient_age(None) is None and patient_age("not-a-date") is None


def test_activity_stages_are_the_six_or_a_named_human_decision() -> None:
    for stage, _ in ACTIVITY_EVENTS.values():
        assert stage is None or stage in STAGES
    assert ACTIVITY_EVENTS["missing_information_request_created"][0] == "Prepared"  # a draft is never "Sent"
    assert ACTIVITY_EVENTS["sender_response_received"][0] == "Received"  # reported is not confirmed
    assert ACTIVITY_EVENTS["referral_accepted"][0] is None  # a person's decision, not an agent stage


# ----------------------------------------------------------------- the API (Postgres)


def test_marked_ready_with_a_request_out_is_listed_once_with_one_owner(pilot: Pilot) -> None:
    _setup(pilot)
    pilot.add_staff()
    rid = pilot.referral(submitted_items=[{"key": "recent_a1c", "value": "8%", "observed_date": RECENT}])["referral"]["id"]
    _request_and_send(pilot, rid, user="user-c")
    marked = pilot.post(f"/api/me/practice/referrals/{rid}/mark-ready", "user-c", {"confirm_missing": ["Renal function"]})
    assert marked.status_code == 200, marked.text
    for user in ("user-c", "user-a"):
        home = pilot.get("/api/me/practice/home", user).json()
        rows = [item for item in home["needs_you"] + home["waiting"] + home["prepared"] if item.get("referral_id") == rid]
        assert len(rows) == 1, (user, rows)
        assert "requested from the referring office" in rows[0]["detail"]
    staff_row = next(item for item in pilot.get("/api/me/practice/home", "user-c").json()["waiting"] if item.get("referral_id") == rid)
    assert staff_row["status"].startswith("Ready for ") and staff_row["status"].endswith("1 item still open")
    physician_row = next(item for item in pilot.get("/api/me/practice/home", "user-a").json()["needs_you"] if item.get("referral_id") == rid)
    assert physician_row["kind"] == "ready_for_review" and physician_row["status"] == "Ready for your decision · 1 item still open"
    # The same words on Patients (the summaries) and Home, for the same reader.
    summary = next(item for item in pilot.get("/api/me/practice/referrals", "user-a").json() if item["id"] == rid)
    assert summary["phase"]["label"] == physician_row["status"]


def test_narrative_counts_the_home_list_and_names_the_most_important(pilot: Pilot) -> None:
    _setup(pilot)
    empty = pilot.get("/api/me/practice/home", "user-a").json()
    assert empty["narrative"]["count"] == len([item for item in empty["needs_you"] if item["place"] == "home"])
    rid = pilot.referral(reason="Please see")["referral"]["id"]  # fit question for a solo physician
    home = pilot.get("/api/me/practice/home", "user-a").json()
    home_items = [item for item in home["needs_you"] if item["place"] == "home"]
    narrative = home["narrative"]
    assert narrative["count"] == len(home_items) and narrative["lead"].endswith("you today.")
    assert narrative["focus"]["referral_id"] == home_items[0]["referral_id"] == rid
    assert narrative["focus"]["patient_name"] == "Alex Example"
    # Every item is in exactly one place.
    assert {item["place"] for item in home["needs_you"]} <= {"home", "inbox"}


def test_staff_read_the_agent_in_the_third_person(pilot: Pilot) -> None:
    _setup(pilot)
    pilot.add_staff()
    rid = pilot.referral()["referral"]["id"]
    pilot.post(f"/api/me/practice/referrals/{rid}/request-information", "user-c", {})
    staff = pilot.get("/api/me/practice/home", "user-c").json()
    text = " ".join([staff["briefing"]["lead"], staff["briefing"]["detail"], staff["briefing"]["tail"],
                     staff["narrative"]["lead"], staff["narrative"]["tail"]])
    assert " I " not in f" {text} " and "I’m" not in text and "I prepared" not in text
    assert "agent prepared" in staff["briefing"]["tail"]


def test_activity_log_names_who_decided_and_never_overstates(pilot: Pilot) -> None:
    _setup(pilot)
    rid = pilot.referral(submitted_items=[
        {"key": "recent_a1c", "value": "8%", "observed_date": RECENT},
        {"key": "renal_function", "value": "ok", "observed_date": RECENT}])["referral"]["id"]
    draft_only = pilot.referral()["referral"]["id"]
    pilot.post(f"/api/me/practice/referrals/{draft_only}/request-information", "user-a", {})
    decided = pilot.post(f"/api/me/practice/referrals/{rid}/disposition", "user-a", {"decision": "accept"})
    assert decided.status_code == 200, decided.text
    entries = pilot.get("/api/me/practice/activity", "user-a").json()["entries"]
    accepted = next(entry for entry in entries if entry["event_type"] == "referral_accepted")
    assert accepted["stage"] is None and not accepted["by_agent"] and accepted["actor"] != "Lamina"
    drafted = [entry for entry in entries if entry["referral_id"] == draft_only]
    assert drafted and all(entry["stage"] != "Sent" for entry in drafted)
    assert any(entry["stage"] == "Prepared" for entry in drafted)
    assert all(entry["stage"] in (*STAGES, None) for entry in entries)


def test_assistant_records_the_page_and_lists_recent_subjects(pilot: Pilot) -> None:
    _setup(pilot)
    rid = pilot.referral()["referral"]["id"]
    sent = pilot.post("/api/me/practice/assistant/messages", "user-a", {"text": "What needs attention today?", "page": "patients"})
    assert sent.status_code == 201, sent.text
    assert sent.json()["user_message"]["page"] == "patients"
    pilot.post("/api/me/practice/assistant/messages", "user-a", {"text": "Why this recommendation?", "referral_id": rid, "page": "referral"})
    bad = pilot.post("/api/me/practice/assistant/messages", "user-a", {"text": "hi", "page": "anything"})
    assert bad.status_code == 422  # a fixed set of pages; no free text
    recent = pilot.get("/api/me/practice/assistant/recent", "user-a").json()["recent"]
    assert recent[0]["referral_id"] == rid and recent[0]["patient_name"] == "Alex Example"
    assert recent[0]["question"] == "Why this recommendation?" and recent[0]["answer"]
    assert recent[1]["page"] == "patients" and recent[1]["referral_id"] is None


def test_summaries_carry_age_reason_and_the_readers_last_view(pilot: Pilot) -> None:
    _setup(pilot)
    rid = pilot.referral()["referral"]["id"]
    summary = next(item for item in pilot.get("/api/me/practice/referrals", "user-a").json() if item["id"] == rid)
    assert summary["patient_age"] is not None and summary["reason"].startswith("Type 2 diabetes")
    assert summary["viewed_at"] is None
    pilot.post(f"/api/me/practice/referrals/{rid}/seen", "user-a", {})
    viewed = next(item for item in pilot.get("/api/me/practice/referrals", "user-a").json() if item["id"] == rid)
    assert viewed["viewed_at"] is not None
    no_dob = pilot.referral(patient={"name": "No Birthdate"})["referral"]["id"]
    assert next(item for item in pilot.get("/api/me/practice/referrals", "user-a").json() if item["id"] == no_dob)["patient_age"] is None


def test_top_bar_counts_are_read_only_and_match_the_lists(pilot: Pilot) -> None:
    _setup(pilot)
    pilot.add_staff()
    rid = pilot.referral()["referral"]["id"]
    pilot.post(f"/api/me/practice/referrals/{rid}/request-information", "user-c", {})
    before = len(pilot.store.events(event_type="home_viewed"))
    counts = pilot.get("/api/me/practice/home/counts", "user-c").json()
    assert len(pilot.store.events(event_type="home_viewed")) == before  # no "you were here" side effect
    home = pilot.get("/api/me/practice/home", "user-c").json()
    assert counts["inbox"] == sum(1 for item in home["needs_you"] if item["place"] == "inbox") + len(home["prepared"]) >= 1
    assert counts["needs_you"] == sum(1 for item in home["needs_you"] if item["place"] == "home")


def test_activity_reads_the_home_lists_without_recording_a_visit(pilot: Pilot) -> None:
    _setup(pilot)
    pilot.referral()
    before = len(pilot.store.events(event_type="home_viewed"))
    read_only = pilot.get("/api/me/practice/home?record_view=false", "user-a")
    assert read_only.status_code == 200 and "needs_you" in read_only.json()
    assert len(pilot.store.events(event_type="home_viewed")) == before
    pilot.get("/api/me/practice/home", "user-a")
    assert len(pilot.store.events(event_type="home_viewed")) == before + 1


def test_referral_page_uses_the_same_status_words(pilot: Pilot) -> None:
    _setup(pilot)
    rid = pilot.referral()["referral"]["id"]
    detail = pilot.get(f"/api/me/practice/referrals/{rid}", "user-a").json()
    summary = next(item for item in pilot.get("/api/me/practice/referrals", "user-a").json() if item["id"] == rid)
    assert detail["phase"] == summary["phase"]


def test_home_never_lists_the_same_item_twice(pilot: Pilot) -> None:
    _setup(pilot)
    pilot.add_staff()
    pilot.referral()
    for user in ("user-a", "user-c"):
        home = pilot.get("/api/me/practice/home", user).json()
        keys = [(item["kind"], item.get("referral_id"), item["title"]) for item in home["needs_you"]]
        assert len(keys) == len(set(keys))
        referral_rows = [item.get("referral_id") for item in home["needs_you"] + home["waiting"] + home["prepared"] if item.get("referral_id")]
        assert len(referral_rows) == len(set(referral_rows)), "one row per referral"
