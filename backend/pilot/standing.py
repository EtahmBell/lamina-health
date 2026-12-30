"""Where a referral stands: ONE statement used by the referral page, Home, For you and the
patient list, so no surface can call a referral "complete" while anything is open.

Readiness is read from the recommendation's requirements (missing, received-but-unverified,
possibly-in-a-document) and the open information requests -- never from the workflow status
alone. A referral staff marked ready can still have items open; that is said, every time.
"""

from __future__ import annotations

from .voice import Voice

NEXT_STEP_LABELS = {
    "request_information": "Request missing information",
    "confirm_document_evidence": "Confirm what the documents show",
    "physician_review": "Physician review",
    "consider_redirect": "Consider redirecting",
    "review_sender_information": "Verify what the referring office sent",
    "confirm_referral_type": "Confirm the referral type",
}
_OPEN_REQUEST = {"draft", "approved", "sent", "partially_resolved"}
_CLOSED = {"accepted", "redirected", "declined"}

# ux-agent: the ONE phrase for a referral staff are still checking that the physician will decide
# (Home, Patients, the patient record, the referral page and the assistant all read this label).
STAFF_CHECKING = "Staff still checking"


def referral_standing(*, status: str, recommendation: dict | None, next_step: str | None,
                      requests: list[dict], voice: Voice) -> dict:
    """`recommendation` and `requests` are their JSON views (as the detail response carries them)."""
    requirements = (recommendation or {}).get("requirements") or []
    required = [item for item in requirements if item.get("required")]
    unverified = [item["label"] for item in requirements if item.get("state") == "sender_reported"]
    in_documents = [item["label"] for item in required if item.get("state") == "proposed_from_document"]
    missing = [item["label"] for item in required if item.get("state") not in {"satisfied", "sender_reported", "proposed_from_document"}]
    open_items = [item["label"] for item in required if item.get("state") != "satisfied"]
    open_requests = [request for request in requests if request.get("status") in _OPEN_REQUEST]
    has_draft = any(request["status"] == "draft" for request in open_requests)
    waiting_on_office = any(request["status"] in {"sent", "partially_resolved"} for request in open_requests)
    readiness = (recommendation or {}).get("readiness")
    no_requirements = recommendation is not None and readiness != "unknown" and not required
    complete = recommendation is not None and readiness != "unknown" and bool(required) and not open_items

    if recommendation is None:
        readiness_text = "Not triaged yet"
    elif readiness == "unknown":
        readiness_text = "Unknown — no rule for this type"
    elif no_requirements:
        readiness_text = "No requirements set — completeness not checked"
    elif complete:
        readiness_text = f"Complete per {voice.whose} rule"
    else:
        parts = []
        if missing:
            parts.append(f"Missing {', '.join(missing)}")
        if unverified:
            parts.append(f"Received, not yet verified: {', '.join(unverified)}")
        if in_documents:
            parts.append(f"Possibly in a document: {', '.join(in_documents)}")
        readiness_text = "; ".join(parts)

    listed = ", ".join(missing + in_documents)
    still_open = None
    if listed:
        still_open = (f"Still open: {listed} — requested from the referring office, not received yet" if waiting_on_office
                      else f"Still open: {listed} — request drafted, not sent" if has_draft
                      else f"Still open: {listed} — not requested yet")
    if unverified:
        heading = "Verify what the referring office sent"
    elif status == "ready_for_review":
        heading = "Ready for your decision" if voice.physician else f"Ready for {voice.doctor}’s decision"
    elif has_draft:
        heading, still_open = "Review and send the information request", None
    elif waiting_on_office:
        heading = "Waiting on the referring office"
    elif not voice.physician and next_step == "physician_review":
        # Staff don't do the physician's review: their step is the check before it.
        heading, still_open = f"Check, then mark ready for {voice.doctor}", None
    else:
        heading, still_open = (NEXT_STEP_LABELS.get(next_step or "", "Waiting for triage") if next_step else "Waiting for triage"), None
    # The step that is next NOW -- never the agent's original suggestion once things have moved
    # on (a request went out, the referral was decided or closed). None when nothing is next.
    if status in _CLOSED:
        next_step_now = None
    elif status == "ready_for_review":
        # Marked ready: the decision is next, even with a request still out (said in still_open).
        next_step_now = f"{voice.doctor}’s decision" if not voice.physician else "Your decision"
    elif unverified:
        next_step_now = "Verify what the referring office sent"
    elif has_draft:
        next_step_now = "Review and send the information request"
    elif waiting_on_office:
        next_step_now = "Wait for the referring office (request sent)"
    elif not voice.physician and next_step == "physician_review":
        next_step_now = f"Check, then mark ready for {voice.doctor}"
    elif voice.physician and next_step == "physician_review":
        next_step_now = "Your decision"
    else:
        next_step_now = NEXT_STEP_LABELS.get(next_step or "")
    # A drafted request doesn't change the status until staff send it; say what's waiting.
    status_label = "Triaged · draft request ready for staff" if status in {"triaged", "received"} and has_draft else None
    return {
        "heading": heading, "still_open": still_open, "readiness_text": readiness_text, "next_step_now": next_step_now,
        "status_label": status_label,
        "complete": complete, "no_requirements": no_requirements, "open_items": open_items,
        "unverified_items": unverified, "waiting_on_office": waiting_on_office, "has_draft": has_draft,
    }


def queue_detail(referral_type: str, standing: dict, voice: Voice, *, flagged: bool = False,
                 marked_ready_by: str | None = None) -> str:
    """The one-line subtitle a queue row shows for a referral awaiting the physician."""
    parts = [referral_type]
    if flagged:
        parts.append("flagged for your review" if voice.physician else f"flagged for {voice.doctor}")
    elif marked_ready_by:
        parts.append(f"marked ready by {marked_ready_by}")
    if standing["complete"]:
        parts.append(f"complete per {voice.whose} rules")
    elif standing["no_requirements"]:
        parts.append("no requirements set")
    elif standing["readiness_text"] and standing["readiness_text"] != "Not triaged yet":
        parts.append(standing["readiness_text"][:1].lower() + standing["readiness_text"][1:]
                     if not standing["readiness_text"].startswith("Unknown") else "no rule for this type")
    return " · ".join(parts)


# ---------------------------------------------------------------- one status vocabulary (UX rehaul)

def referral_phase(*, status: str, standing: dict, voice: Voice, staff_paperwork: bool,
                   handoff: str | None = None, escalated: bool = False, has_conflict: bool = False,
                   fit_question: bool = False, visit: str | None = None) -> dict:
    """Where a referral is and WHOSE MOVE it is, as ONE label every surface uses for the same
    viewer (Home, Patients, Activity). Exactly one phase per referral; the first that applies wins:

    closed > a correction conflict to resolve > ready for the physician's decision > a reply to verify > a request to send >
    waiting on the referring office > missing information not requested > to check.

    A referral staff marked ready belongs to the physician even while a request is still out:
    it is listed once, with one owner (the open request is said in its detail, not as a second row).

    `owner` is relative to the viewer: "you" (the viewer's move), "staff", "physician", "office",
    or "none" (nothing is next in Lamina). Paperwork belongs to staff when the practice has any;
    a physician practising without staff does it all.
    """
    paperwork_owner = "staff" if staff_paperwork else "physician"
    me = "physician" if voice.physician else "staff"

    def phase(key: str, owner: str, label_for_owner: str, label_for_others: str) -> dict:
        mine = owner == me
        return {"key": key, "owner": "you" if mine else owner, "label": label_for_owner if mine else label_for_others,
                "needs_you": mine}

    if status == "accepted":
        # Referral follow-ups: the latest scheduling hand-off's TRUE stage (requested is not confirmed).
        if visit == "requested":
            return {"key": "accepted", "owner": "none", "label": "Accepted · visit requested, not confirmed", "needs_you": False}
        if visit == "confirmed":
            return {"key": "accepted", "owner": "none", "label": "Accepted · visit booked", "needs_you": False}
        return {"key": "accepted", "owner": "none", "label": "Accepted · book in your scheduler", "needs_you": False}
    if status == "redirected":
        return {"key": "redirected", "owner": "none", "label": "Redirected", "needs_you": False}
    if status == "declined":
        return {"key": "declined", "owner": "none", "label": "Declined", "needs_you": False}
    if has_conflict:
        # A physician's correction a newer rule disagrees with: the physician answers it first.
        return phase("conflict", "physician", "Correction to resolve", f"Correction for {voice.doctor} to resolve")
    if status == "ready_for_review" or handoff == "ready":
        still = len(standing.get("open_items") or [])
        gaps = f" · {still} item{'s' if still != 1 else ''} still open" if still else ""
        return phase("ready", "physician", "Ready for your decision" + gaps, f"Ready for {voice.doctor}’s decision" + gaps)
    if escalated:
        return phase("flagged", "physician", "Flagged for your review", f"Flagged for {voice.doctor}")
    if fit_question and status in {"received", "triaged"}:
        # Fit or routing is clinical judgment: the physician's, before any paperwork. When a request
        # is also drafted, both steps are named and each reader sees their own move first.
        if standing.get("has_draft") and staff_paperwork:
            if voice.physician:
                return {"key": "fit_question", "owner": "you", "label": "Fit question for you · request drafted for staff", "needs_you": True}
            return {"key": "request_to_send", "owner": "you", "label": f"Request to send · fit question for {voice.doctor}", "needs_you": True}
        return phase("fit_question", "physician", "Fit question for you", f"Fit question for {voice.doctor}")
    with_staff = "With staff · "
    if standing.get("unverified_items"):
        return phase("verify_reply", paperwork_owner, "Reply to verify", with_staff + "reply to verify")
    if standing.get("has_draft"):
        return phase("request_to_send", paperwork_owner, "Request to send", with_staff + "request to send")
    if standing.get("waiting_on_office"):
        return {"key": "waiting_office", "owner": "office", "label": "Waiting on the referring office", "needs_you": False}
    if status == "needs_information":
        return phase("missing_info", paperwork_owner, "Missing information · not requested",
                     with_staff + "missing information")
    if standing.get("complete"):
        # Everything required is in hand; what's left is staff marking it ready.
        return phase("to_check", paperwork_owner, "Complete · mark ready" if not voice.physician else "Complete · your review",
                     STAFF_CHECKING)
    return phase("to_check", paperwork_owner, "To check" if not voice.physician else "Needs your review",
                 STAFF_CHECKING)


# ux-agent: the referral page's Checklist, computed ONCE here. The page and the assistant both read
# these rows, so the assistant's partial-reply answer can never disagree with the Checklist.
CHECKLIST_WORDS = {
    "satisfied": "Received",
    "sender_reported": "Partly received",
    "proposed_from_document": "Partly received",
    "optional_missing": "Not provided",
}


def checklist_rows(recommendation: dict | None) -> list[dict]:
    """One row per item the rule asks for: {key, label, state, word, required}. Words as the page
    shows them: Received / Partly received (sent by the office or seen in a document, not verified) /
    Missing / Not provided (a helpful item)."""
    rows = []
    for item in (recommendation or {}).get("requirements") or []:
        state = item.get("state") or "missing"
        rows.append({"key": item.get("key"), "label": item.get("label"), "state": state, "required": bool(item.get("required")),
                     "word": CHECKLIST_WORDS.get(state, "Missing")})
    return rows
