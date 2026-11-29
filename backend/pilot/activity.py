"""Activity: "What I did" -- recent practice events, each with WHO did it and a truthful stage.

Read-only. Stages follow the product rule "every agent action shows its stage": proposed,
prepared, approved, sent, received, confirmed -- and never more than the system recorded. A draft
is "Prepared", never "Sent"; something the referring office reported is "Received", and only a
person verifying it in Lamina makes it "Confirmed". Human decisions (accept, redirect, decline,
mark ready) are not agent stages: they carry the verb and the person's name instead.
"""

from __future__ import annotations

import json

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
    "intake_extracted": ("Received", "Read a received document"),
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
    "referral_marked_ready": (None, "Marked ready for the physician"),
    "referral_escalated": (None, "Flagged for the physician"),
    "referral_accepted": (None, "Accepted"),
    "referral_redirected": (None, "Redirected"),
    "referral_declined": (None, "Declined"),
    "referring_office_notified": (None, "Marked the referring office as told"),
}
STAGES = ("Proposed", "Prepared", "Approved", "Sent", "Received", "Confirmed")


class ActivityService:
    def __init__(self, store: PilotStore) -> None:
        self.store = store

    def log(self, context: PracticeContext, limit: int = 40) -> list[dict]:
        directory = ActorDirectory(self.store, context.practice_id)
        names = {row["id"]: (json.loads(row["patient_json"] or "{}").get("name") or "a patient")
                 for row in self.store.referral_rows(context.practice_id)}
        entries = []
        for event in reversed(self.store.events(practice_id=context.practice_id)):
            known = ACTIVITY_EVENTS.get(event["event_type"])
            if known is None:
                continue
            stage, what = known
            raw_actor = str(event.get("actor") or "")
            by_agent = raw_actor.startswith("agent:") or not raw_actor or (
                event["autonomy"] == "automatic" and not raw_actor.startswith(("user:", "sender:", "public:")))
            actor = "Lamina" if by_agent else directory.describe(raw_actor)["name"]
            if event["event_type"] == "intake_document_received" and by_agent:
                # A fax or email arriving isn't something the agent did: name the channel.
                channel = (event.get("metadata") or {}).get("channel")
                actor, by_agent = {"fax": "Fax line", "email": "Email inbox", "upload": "Upload"}.get(channel, "Intake"), False
            referral_id = event.get("referral_id")
            patient = names.get(referral_id) if referral_id else None
            last = entries[-1] if entries else None
            if last and (last["event_type"], last["referral_id"], last["actor"], last["at"][:16]) == (event["event_type"], event.get("referral_id"), actor, event["created_at"][:16]):
                continue  # the same thing recorded twice in the same minute is shown once
            entries.append({
                "id": event["id"], "at": event["created_at"], "event_type": event["event_type"],
                "what": f"{what} · {patient}" if patient else what, "stage": stage, "actor": actor, "by_agent": by_agent,
                "referral_id": referral_id, "path": f"/me/referrals/{referral_id}" if referral_id else None,
            })
            if len(entries) >= limit:
                break
        return entries
