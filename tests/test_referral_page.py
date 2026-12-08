"""Referral page (branch ux-referral): packet facts, the assistant's "not in the packet" answers,
and the additive detail fields the page needs. Synthetic data only.

- Packet facts are the referral packet's own lines (history, medications, recent results,
  allergies, the referrer's question), quoted as extracted, each with its document and page.
  A fact without a page cannot exist; nothing is paraphrased.
- When nothing has been extracted the referral says so ("no_documents" / "not_extracted").
- Asked for something the packet doesn't hold (a blood pressure), the assistant says so, points to
  the EHR, and offers what it can answer -- never a generic "I'm not sure how to help".
"""

from __future__ import annotations

import pytest

from backend.pilot import api as pilot_api
from backend.pilot.extraction import Page, _page, packet_facts, propose_fields
from tests.test_pilot_foundation import Pilot, pilot  # noqa: F401
from tests.test_pilot_onboarding import _h

MSG = "/api/me/practice/assistant/messages"

# A synthetic two-page referral packet (fictional patient, fictional values).
PACKET = (
    "Referral to Endocrinology (SYNTHETIC)\n"
    "Patient: Ruth Testpatient  DOB: 1952-09-09\n"
    "Reason for referral: Please evaluate for osteoporosis treatment. DXA hip T-score -2.8.\n"
    "Allergies: None listed\n"
    "\f"
    "Relevant history:\n"
    "- Right hip fracture after a fall, Aug 2026\n"
    "- Early menopause at 44\n"
    "\n"
    "Medications: Calcium 600 mg with vitamin D, daily; Lisinopril 10 mg, daily\n"
    "DXA 2026-10-02: hip T-score -2.8, spine -2.1\n"
    "Vitamin D 2026-09-14: 22 ng/mL\n"
    "Referring physician: Dr. Casey Placeholder\n"
)


class _Disabled:
    available = False


def _upload(pilot: Pilot, rid: str, content: bytes, name: str = "referral-packet.txt", user: str = "user-a"):
    response = pilot.client.post(f"/api/me/practice/referrals/{rid}/documents",
                                 headers={**_h(user), "Content-Type": "text/plain", "X-Filename": name}, content=content)
    assert response.status_code == 201, response.text
    return response.json()


def _assistant_offline(pilot: Pilot) -> None:
    pilot.client.app.dependency_overrides[pilot_api.get_pilot_services]().assistant._client = _Disabled()


def _say(pilot: Pilot, text: str, user: str = "user-a", referral_id: str | None = None) -> dict:
    body = {"text": text, **({"referral_id": referral_id, "page": "referral"} if referral_id else {})}
    response = pilot.post(MSG, user, body)
    assert response.status_code == 201, response.text
    return response.json()["reply"]["reply"]


# ------------------------------------------------------------------ extraction output


def _without_line(facts: list[dict]) -> list[dict]:
    return [{key: value for key, value in fact.items() if key != "line"} for fact in facts]


def test_packet_facts_quote_each_line_with_its_page_and_never_invent() -> None:
    pages = PACKET.split("\f")
    with_lines = packet_facts(pages)
    facts = _without_line(with_lines)
    assert {"category": "question", "text": "Please evaluate for osteoporosis treatment. DXA hip T-score -2.8.", "page": 1} in facts
    assert {"category": "allergies", "text": "None listed", "page": 1} in facts
    assert {"category": "history", "text": "Right hip fracture after a fall, Aug 2026", "page": 2} in facts
    assert {"category": "history", "text": "Early menopause at 44", "page": 2} in facts
    assert {"category": "medications", "text": "Calcium 600 mg with vitamin D, daily", "page": 2} in facts
    assert {"category": "medications", "text": "Lisinopril 10 mg, daily", "page": 2} in facts
    assert {"category": "results", "text": "DXA 2026-10-02: hip T-score -2.8, spine -2.1", "page": 2} in facts
    assert {"category": "results", "text": "Vitamin D 2026-09-14: 22 ng/mL", "page": 2} in facts
    # Every fact has a page, and every fact's text is on that page, exactly (whitespace aside).
    for fact in facts:
        assert isinstance(fact["page"], int) and fact["page"] >= 1
        assert fact["text"] in " ".join(pages[fact["page"] - 1].split())
    # v3 packet viewer: each fact's `line` is its source line on that page, so the viewer can highlight it.
    for fact in with_lines:
        source = pages[fact["page"] - 1].splitlines()[fact["line"]]
        assert fact["text"].split()[0] in source, (fact, source)
    # The referring physician, the patient line and the date of birth are not clinical facts.
    assert not any("Casey" in fact["text"] or "1952-09-09" in fact["text"] for fact in facts)


def test_packet_facts_skip_results_that_were_not_done_and_stop_at_other_labels() -> None:
    facts = packet_facts([("Medications: Metformin 500 mg\nRenal function: not done\nTSH pending, ordered 2026-10-01\n"
                           "Insurance: Synthetic PPO")])
    assert facts == [{"category": "medications", "text": "Metformin 500 mg", "page": 1, "line": 0}]


def test_packet_facts_are_part_of_the_intake_extraction_output() -> None:
    proposals = propose_fields([_page(text) for text in PACKET.split("\f")], ["Osteoporosis"])
    assert {"category": "allergies", "text": "None listed", "page": 1} in _without_line(proposals["packet_facts"])
    assert all("page" in fact and fact["text"] for fact in proposals["packet_facts"])
    assert propose_fields([Page("", [])], [])["packet_facts"] == []


# ------------------------------------------------------------------ the referral detail


def test_referral_detail_carries_packet_facts_with_document_and_page(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    rid = pilot.referral()["referral"]["id"]
    empty = pilot.get(f"/api/me/practice/referrals/{rid}", "user-a").json()
    assert empty["packet"] == {"status": "no_documents", "facts": []}, "nothing extracted yet: said, never invented"
    detail = _upload(pilot, rid, PACKET.encode())
    packet = detail["packet"]
    document = detail["referral"]["documents"][0]
    assert packet["status"] == "extracted"
    assert packet["facts"], "the packet's own lines are extracted"
    for fact in packet["facts"]:
        assert fact["document_id"] == document["id"] and fact["filename"] == document["filename"]
        assert 1 <= fact["page"] <= document["page_count"]
    assert {"category": "allergies", "text": "None listed", "page": 1, "line": 3, "document_id": document["id"],
            "filename": document["filename"]} in packet["facts"]


def test_the_packet_viewer_reads_a_documents_pages_inside_lamina_and_records_the_view(pilot: Pilot) -> None:
    """v3: "View packet" opens the extracted pages in a pop-up (no raw download); a fact's page and line
    point into those pages; only this practice's documents; each opening is recorded as a view."""
    pilot.ready_physician()
    pilot.add_rule()
    rid = pilot.referral()["referral"]["id"]
    detail = _upload(pilot, rid, PACKET.encode())
    document = detail["referral"]["documents"][0]
    viewed = pilot.get(f"/api/me/practice/documents/{document['id']}/pages", "user-a")
    assert viewed.status_code == 200, viewed.text
    body = viewed.json()
    assert body["filename"] == document["filename"] and body["status"] == "extracted"
    assert [page.strip() for page in body["pages"]] == [page.strip() for page in PACKET.split("\f")] and body["page_count"] == 2
    for fact in detail["packet"]["facts"]:
        assert fact["text"].split()[0] in body["pages"][fact["page"] - 1].splitlines()[fact["line"]]
    events = pilot.get("/api/me/practice/events?event_type=document_viewed", "user-a").json()
    assert [event["metadata"] for event in events] == [{"document_id": document["id"], "via": "viewer"}]
    assert pilot.get("/api/me/practice/documents/not-a-document/pages", "user-a").status_code == 404
    pilot.add_staff()
    assert pilot.get(f"/api/me/practice/documents/{document['id']}/pages", "user-c").status_code == 200, "staff review packets too"


def test_an_unreadable_document_is_not_extracted_not_empty(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    rid = pilot.referral()["referral"]["id"]
    scan = pilot.client.post(f"/api/me/practice/referrals/{rid}/documents",
                             headers={**_h("user-a"), "Content-Type": "image/png", "X-Filename": "scan.png"},
                             content=b"\x89PNG\r\n\x1a\n" + b"\x00" * 64)
    assert scan.status_code == 201, scan.text
    assert scan.json()["packet"] == {"status": "not_extracted", "facts": []}


def test_history_marks_the_readers_own_events(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    rid = pilot.referral("user-c")["referral"]["id"]
    physician = pilot.get(f"/api/me/practice/referrals/{rid}", "user-a").json()["history"]
    staff = pilot.get(f"/api/me/practice/referrals/{rid}", "user-c").json()["history"]
    entered = [event for event in staff if event["actor"] == "user:user-c"]
    assert entered and all(event["actor_is_you"] for event in entered)
    assert not any(event["actor_is_you"] for event in physician if event["actor"] == "user:user-c")


# ------------------------------------------------------------------ the assistant


def test_asked_for_something_not_in_the_packet_the_assistant_says_so_and_points_to_the_ehr(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    _assistant_offline(pilot)
    rid = pilot.referral(patient={"name": "Ruth Testpatient", "date_of_birth": "1952-09-09"})["referral"]["id"]
    _upload(pilot, rid, PACKET.encode())
    reply = _say(pilot, "What is Ruth's blood pressure?", referral_id=rid)
    text = " ".join(reply["paragraphs"])
    assert "Ruth’s referral packet doesn’t include a blood pressure." in text
    assert "chart in your EHR will have it" in text
    assert "From the packet I can tell you the relevant history, the medications listed, the recent results and the allergies noted." in text
    assert any(line.startswith("Searched: blood pressure, bp · no match") for line in reply["bullets"])
    assert "not sure how to help" not in text.casefold()


def test_a_value_the_packet_has_is_quoted_with_its_page(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    _assistant_offline(pilot)
    rid = pilot.referral(patient={"name": "Ruth Testpatient", "date_of_birth": "1952-09-09"})["referral"]["id"]
    _upload(pilot, rid, PACKET.encode())
    reply = _say(pilot, "What is her vitamin D?", referral_id=rid)
    assert reply["paragraphs"][0] == "From Ruth’s referral packet, as written:"
    assert "Vitamin D 2026-09-14: 22 ng/mL (p.2, referral-packet.txt)" in reply["bullets"]
    meds = _say(pilot, "What medications is she on?", referral_id=rid)
    assert "Lisinopril 10 mg, daily (p.2, referral-packet.txt)" in meds["bullets"]


def test_without_a_packet_it_still_says_where_to_look_and_what_it_can_answer(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    pilot.add_staff()
    _assistant_offline(pilot)
    rid = pilot.referral(patient={"name": "Ruth Testpatient", "date_of_birth": "1952-09-09"})["referral"]["id"]
    for user in ("user-a", "user-c"):
        reply = _say(pilot, "What's her heart rate?", user=user, referral_id=rid)
        text = " ".join(reply["paragraphs"])
        assert "No referral packet is attached for Ruth, so Lamina has no heart rate. Ruth’s chart in your EHR will have it." in text
        assert "From the referral I can tell you the reason for referral, who sent it, and what’s still missing." in text
        assert "Referral packet: no documents attached" in reply["bullets"]


def test_never_a_generic_not_sure(pilot: Pilot) -> None:
    pilot.ready_physician()
    pilot.add_rule()
    _assistant_offline(pilot)
    rid = pilot.referral(patient={"name": "Ruth Testpatient", "date_of_birth": "1952-09-09"})["referral"]["id"]
    for text, focus in (("Tell me something interesting", rid), ("Tell me something interesting", None),
                        ("Which referrals have a blood pressure?", None)):
        reply = _say(pilot, text, referral_id=focus)
        joined = " ".join(reply["paragraphs"]).casefold()
        assert "not sure how to help" not in joined, (text, joined)
    on_page = _say(pilot, "Tell me something interesting", referral_id=rid)
    assert "Ruth’s chart in your EHR has the rest." in " ".join(on_page["paragraphs"])


@pytest.mark.parametrize("question", ["What is Ruth's blood pressure?", "any allergies?", "What's her TSH?"])
def test_chart_value_questions_plan_as_packet_questions(question: str) -> None:
    from backend.pilot.assistant import deterministic_plan

    assert deterministic_plan(question, ["Ruth Testpatient"]).intent == "packet_question"


@pytest.mark.parametrize("question", ["Which referrals are waiting on labs?", "Which referrals have a blood pressure?", "What’s missing for this referral?",
                                      "Why this recommendation?"])
def test_list_and_status_questions_are_not_packet_questions(question: str) -> None:
    from backend.pilot.assistant import deterministic_plan

    assert deterministic_plan(question, ["Ruth Testpatient"]).intent != "packet_question"
