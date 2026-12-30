"""Inbound referral intake: creation, documents, triage, review actions, disposition.

All state changes go through `_transition`, which validates against the explicit
status machine and applies the change with an optimistic status check in one
transaction together with its decision row and pilot events. Model output never
moves a referral by itself: triage only produces a recommendation. There is no separate
approval step: the physician's accept / redirect / decline IS the sign-off on the triage.
Before deciding, the physician may correct fit, priority or visit type (each correction is
recorded with actor and role). Staff do the paperwork: request information, verify what
arrives, and mark a referral ready for the physician or flag it.
"""

from __future__ import annotations

import json
import secrets
from datetime import UTC, date, datetime
from typing import Any

from .attribution import ActorDirectory
from .documents import (
    DocumentRejectedError,
    DocumentStorage,
    document_storage_from_environment,
    safe_filename,
    sha256_hex,
    validate_document,
)
from .extraction import packet_facts
from .models import (
    EDITABLE_TRIAGE_FIELDS,
    TERMINAL_STATUSES,
    DispositionInput,
    IntakeReferral,
    IntakeReferralInput,
    IntakeStatus,
    RecordItemInput,
    ReferralDocument,
    RequestInformationInput,
    SubmittedItem,
    TriageEditInput,
    TriageRecommendation,
    item_verified,
)
from .practice import PilotError, PracticeContext
from .rationale import RuleRef, rationale_view
from .rules import PracticeRules
from .standing import checklist_rows, referral_phase, referral_standing
from .store import PilotStore, hash_token, new_id, now_iso
from .triage import DocumentText, EvidenceExtractor, default_extractor, triage_referral
from .urgency import attach_urgency
from .urgency import rule_matches as urgency_rule_matches
from .voice import Voice

S = IntakeStatus
ALLOWED_TRANSITIONS: dict[IntakeStatus, frozenset[IntakeStatus]] = {
    S.RECEIVED: frozenset({S.TRIAGED, S.DECLINED, S.REDIRECTED}),
    S.TRIAGED: frozenset({S.NEEDS_INFORMATION, S.READY_FOR_REVIEW, S.ACCEPTED, S.REDIRECTED, S.DECLINED}),
    S.NEEDS_INFORMATION: frozenset({S.READY_FOR_REVIEW, S.ACCEPTED, S.REDIRECTED, S.DECLINED}),
    S.READY_FOR_REVIEW: frozenset({S.NEEDS_INFORMATION, S.ACCEPTED, S.REDIRECTED, S.DECLINED}),
    S.ACCEPTED: frozenset(),
    S.REDIRECTED: frozenset(),
    S.DECLINED: frozenset(),
}
DISPOSITION_STATUS = {"accept": S.ACCEPTED, "redirect": S.REDIRECTED, "decline": S.DECLINED}
# The clinical parts of a recommendation. A change to one of these is shown to the physician
# ("Changed since you last looked"). Readiness, missing items, evidence and next step are
# workflow progress, not a new clinical recommendation.
MATERIAL_TRIAGE_FIELDS = ("fit", "suggested_priority", "suggested_modality", "requires_physician")
# What a physician may correct before deciding. Staff never change these.
CORRECTABLE_FIELDS = ("fit", "suggested_priority", "suggested_modality")
# Events that change the clinical triage, for the "changed since you last looked" note.
CHANGE_EVENTS = {"recommendation_changed", "recommendation_changed_after_approval", "triage_corrected"}
APPROVAL_REMOVED = (
    "Triage no longer needs a separate approval. The physician's accept, redirect or decline is the "
    "sign-off; staff can mark the referral ready for the physician or flag it")


def material_changes(previous: TriageRecommendation, current: TriageRecommendation) -> dict[str, dict]:
    changes = {
        field: {"from": getattr(previous, field), "to": getattr(current, field)}
        for field in MATERIAL_TRIAGE_FIELDS
        if getattr(previous, field) != getattr(current, field)
    }
    # Recommendations made before Step 16 carry no type_match; only compare when both do.
    if previous.type_match is not None and current.type_match is not None:
        before, after = previous.type_match.get("rule_type"), current.type_match.get("rule_type")
        if before != after:
            changes["rule_type"] = {"from": before, "to": after}
    return changes


def nonmaterial_changes(previous: TriageRecommendation, current: TriageRecommendation) -> dict[str, dict]:
    fields = ("readiness", "next_step", "missing_items", "rules_snapshot_id")
    return {
        field: {"from": getattr(previous, field), "to": getattr(current, field)}
        for field in fields if getattr(previous, field) != getattr(current, field)
    }
DISPOSITION_EVENT = {
    "accept": "referral_accepted", "redirect": "referral_redirected", "decline": "referral_declined",
}


def can_transition(current: IntakeStatus, target: IntakeStatus) -> bool:
    return target in ALLOWED_TRANSITIONS[current]


def _parse_received_at(value: str | None) -> str:
    if not value:
        return now_iso()
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as error:
        raise PilotError("invalid_received_at", "Received date must be an ISO date or time", 422) from error
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    if parsed > datetime.now(UTC):
        raise PilotError("invalid_received_at", "Received date cannot be in the future", 422)
    return parsed.astimezone(UTC).isoformat(timespec="seconds")



def patient_age(date_of_birth: str | None, today: date | None = None) -> int | None:
    """Whole years from a recorded date of birth; None when none was recorded (never guessed)."""
    if not date_of_birth:
        return None
    try:
        born = date.fromisoformat(date_of_birth)
    except ValueError:
        return None
    today = today or datetime.now(UTC).date()
    years = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
    return years if 0 <= years < 130 else None

class IntakeService:
    def __init__(
        self,
        store: PilotStore,
        storage: DocumentStorage | None = None,
        extractor: EvidenceExtractor | None | bool = True,
        today: date | None = None,
    ) -> None:
        self.store = store
        self.rules = PracticeRules(store)
        self._storage = storage
        # `True` means "use the configured default" (off unless explicitly enabled).
        self._extractor = extractor
        self._today = today
        # Wired by PilotServices: missing-info reconciliation, correction learning, etc.
        self.after_triage: list[Any] = []
        self.after_decision: list[Any] = []
        self.request_projection: Any = None
        self.representation: Any = None  # RepresentationService, wired by PilotServices
        self.detail_extensions: list[Any] = []

    @property
    def storage(self) -> DocumentStorage:
        if self._storage is None:
            self._storage = document_storage_from_environment()
        return self._storage

    def _resolved_extractor(self) -> EvidenceExtractor | None:
        if self._extractor is True:
            return default_extractor()
        return self._extractor or None

    # -------------------------------------------------------------- projection

    def _document(self, row: dict) -> ReferralDocument:
        return ReferralDocument(
            id=row["id"], referral_id=row["referral_id"], filename=row["filename"],
            content_type=row["content_type"], size_bytes=row["size_bytes"], sha256=row["sha256"],
            uploaded_by=row["uploaded_by"], uploaded_at=row["uploaded_at"],
            extraction_status=row["extraction_status"], page_count=row["page_count"],
        )

    def _referral(self, row: dict, documents: list[dict] | None = None) -> IntakeReferral:
        return IntakeReferral(
            id=row["id"],
            practice_id=row["practice_id"],
            source=row["source"],
            status=row["status"],
            sender=json.loads(row["sender_json"]),
            receiver_practice_id=row["practice_id"],
            patient=json.loads(row["patient_json"]),
            referral_type=row["referral_type"],
            reason=row["reason"],
            clinical_context=row["clinical_context"],
            sender_priority=row["sender_priority"],
            submitted_items=json.loads(row["submitted_items_json"] or "[]"),
            received_at=row["received_at"],
            entered_at=row["entered_at"],
            entered_by=row["entered_by"],
            submitted_referral_type=row.get("submitted_referral_type"),
            patient_id=row.get("patient_id"),
            current_recommendation_id=row["current_recommendation_id"],
            review=json.loads(row["review_json"]) if row["review_json"] else None,
            escalated_at=row["escalated_at"],
            escalated_by=row["escalated_by"],
            escalation_note=row["escalation_note"],
            information_request=(
                json.loads(row["information_request_json"]) if row["information_request_json"] else None
            ),
            disposition=json.loads(row["disposition_json"]) if row["disposition_json"] else None,
            handoff=json.loads(row["handoff_json"]) if row.get("handoff_json") else None,
            documents=[
                self._document(document)
                for document in (documents if documents is not None else self.store.document_rows(row["practice_id"], row["id"]))
            ],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def _row(self, context: PracticeContext, referral_id: str) -> dict:
        row = self.store.referral_row(context.practice_id, referral_id)
        if not row:
            # Same response for "doesn't exist" and "belongs to another practice".
            raise PilotError("referral_not_found", "Referral not found", 404)
        return row

    def get(self, context: PracticeContext, referral_id: str) -> IntakeReferral:
        return self._referral(self._row(context, referral_id))

    def recommendation(self, practice_id: str, recommendation_id: str | None) -> TriageRecommendation | None:
        if not recommendation_id:
            return None
        row = self.store.recommendation_row(practice_id, recommendation_id)
        return TriageRecommendation.model_validate_json(row["recommendation_json"]) if row else None

    def _visit_statuses(self, practice_id: str, referral_id: str | None = None) -> dict[str, str]:
        """Each referral's latest scheduling hand-off status (migration 0010), read once for a list."""
        latest: dict[str, str] = {}
        for row in self.store.fetch_all(
                "SELECT referral_id, status FROM pilot_visit_requests WHERE practice_id = ?"
                + (" AND referral_id = ?" if referral_id else "") + " ORDER BY created_at, rowid",
                (practice_id, referral_id) if referral_id else (practice_id,)):
            latest[row["referral_id"]] = row["status"]
        return latest

    def detail(self, context: PracticeContext, referral_id: str) -> dict:
        referral = self.get(context, referral_id)
        recommendation = self.recommendation(context.practice_id, referral.current_recommendation_id)
        snapshot = None
        if recommendation:
            row = self.store.recommendation_row(context.practice_id, recommendation.id)
            snapshot = json.loads(row["rules_snapshot_json"]) if row else None
        directory = ActorDirectory(self.store, context.practice_id)
        sender = referral.sender.model_dump(mode="json")
        history = []
        drafted = {event["metadata"].get("request_id") for event in self.store.events(
            practice_id=context.practice_id, referral_id=referral_id, event_type="information_requested")}
        for event in self.store.events(practice_id=context.practice_id, referral_id=referral_id):
            # Chat audit rows are never part of a referral's clinical history.
            # Chat turns and the agent's own bookkeeping (what a capability prepared) are not part
            # of a referral's history; the draft it creates appears as the draft itself.
            if event["event_type"] in {"agent_conversation_turn", "agent_prepared_shadow", "agent_prepared_active"}:
                continue
            if event["event_type"] == "missing_information_request_created" and event["metadata"].get("request_id") in drafted:
                continue  # the same draft as its "information requested" event: one history row
            who = directory.describe(event["actor"], sender)
            history.append({
                "id": event["id"], "event_type": event["event_type"], "actor": event["actor"],
                "actor_name": who["name"], "actor_role": who["role"], "actor_is_you": event["actor"] == context.actor,
                "autonomy": event["autonomy"], "metadata": event["metadata"],
                "created_at": event["created_at"],
            })
        result = {
            "referral": referral.model_dump(mode="json"),
            "recommendation": recommendation.model_dump(mode="json") if recommendation else None,
            "rules_snapshot": snapshot,
            "physician_name": self.physician_name(context.practice_id, directory),
            # Reviews from the retired "approve triage" step, labelled honestly: a staff review is
            # never physician agreement. Only the physician's decision (signoff) is a sign-off.
            "legacy_review": self._legacy_review(referral, recommendation, directory),
            "corrections": [self._correction_view(row, directory) for row in
                            self.store.corrections(context.practice_id, referral_id)],
            "signoff": self._signoff_view(context.practice_id, referral_id, directory),
            "changes_since_seen": self._changes_since_seen(context, referral_id, history),
            # A physician's earlier correction that a NEWER rule version now disagrees with.
            "correction_conflicts": [
                {**item, "corrected_by_name": directory.describe(item["corrected_by"])["name"] if item["corrected_by"] else None,
                 "rule_by_name": directory.describe(item["rule_by"])["name"] if item["rule_by"] else None,
                 "corrected_by_you": item["corrected_by"] == context.actor, "rule_by_you": item["rule_by"] == context.actor,
                 "can_resolve": self._can_resolve_conflict(context, item)}
                for item in self._correction_conflicts(referral, recommendation)],
            "effective_triage": self._effective(recommendation, referral),
            "history": history,
            "allowed_actions": self.allowed_actions(context, referral, recommendation),
            # The Clinical summary: what the referral packet itself states, each fact with its
            # document and page (context for this referral, never a chart; never verified).
            "packet": self.packet(context.practice_id, referral_id),
        }
        for extend in self.detail_extensions:
            result.update(extend(context, referral_id))
        self._name_actors(result, referral, directory, sender)
        voice = Voice.for_context(context, result["physician_name"])
        if result["recommendation"]:
            # Display text rendered from structured rationale for THIS reader (never a rewrite).
            used = result["recommendation"].get("statements_used") or []
            refs = self.rule_refs(context, [*result["recommendation"]["rationale"],
                                            *({"source": {"rule_id": item.get("rule_id")}} for item in used)], directory)
            result["recommendation"]["rationale"] = [rationale_view(item, voice, refs) for item in result["recommendation"]["rationale"]]
            # Each relied-on statement names its rule for this reader (layer, author/confirmer, version).
            result["recommendation"]["statements_used"] = [
                {**item, "rule_phrase": refs[item["rule_id"]].phrase if item.get("rule_id") in refs else None} for item in used]
        requests = result.get("information_requests") or []
        # ux-agent: the Checklist rows (the page and the assistant read the same ones).
        result["checklist"] = checklist_rows(result["recommendation"])
        result["standing"] = referral_standing(
            status=referral.status, recommendation=result["recommendation"],
            next_step=(result["effective_triage"] or {}).get("next_step"), requests=requests, voice=voice)
        # UX rehaul: the same phase words Home, Patients and Activity show for this referral.
        # `has_staff`: whether paperwork (and booking) is staff's here -- the page's "Then:" line.
        result["has_staff"] = any(member["role"] == "staff" for member in self.store.members(context.practice_id))
        result["phase"] = referral_phase(
            status=referral.status, standing=result["standing"], voice=voice,
            staff_paperwork=result["has_staff"],
            handoff=(referral.handoff or {}).get("kind"), escalated=bool(referral.escalated_at),
            has_conflict=any(not voice.physician or c.get("corrected_by_you") or c.get("can_resolve") for c in result.get("correction_conflicts") or []),
            fit_question=(result["effective_triage"] or {}).get("fit") in {"unknown", "possible", "outside_scope"},
            visit=self._visit_statuses(context.practice_id, referral.id).get(referral.id))
        self._summarize_history(result, requests)
        result["office_notification"] = self._office_notification(context, referral, result, directory, voice)
        # Urgency on the referral page: the same two explicit sources as Home and Patients
        # (backend/pilot/urgency.py) -- a confirmed "Urgent if" rule, or the referring office.
        urgency = {"urgency_matches": urgency_rule_matches(recommendation), "sender_priority": referral.sender_priority,
                   "sender_practice": referral.sender.practice, "sender_name": referral.sender.name}
        attach_urgency(self.store, context.practice_id, [urgency], physician_view=voice.physician, doctor=voice.doctor)
        result["urgent"], result["urgent_source"] = urgency["urgent"], urgency["urgent_source"]
        return result

    def packet(self, practice_id: str, referral_id: str) -> dict:
        """Packet facts from this referral's documents, as extracted: {status, facts}.

        `status`: "extracted" (at least one document's text was read), "not_extracted" (documents
        exist but none could be read -- e.g. a scan), or "no_documents". Each fact carries its
        category, the text as extracted, the document and the 1-based page within that document."""
        rows = self.store.document_rows(practice_id, referral_id)
        texts = self._documents_text(practice_id, referral_id)
        facts = [{**fact, "document_id": document.document_id, "filename": document.filename}
                 for document in texts for fact in packet_facts(document.pages)]
        status = "extracted" if texts else "not_extracted" if rows else "no_documents"
        return {"status": status, "facts": facts}

    @staticmethod
    def _summarize_history(result: dict, requests: list[dict]) -> None:
        """Information-request and reply events say what was asked or sent, so the history
        names the items next to the named actor."""
        by_request = {request["id"]: request for request in requests}
        labels = {item["key"]: item["label"] for item in (result.get("recommendation") or {}).get("requirements", [])}
        for event in result["history"]:
            metadata = event.get("metadata") or {}
            if event["event_type"] in {"missing_information_request_created", "missing_information_request_sent", "information_requested"}:
                request = by_request.get(metadata.get("request_id") or "")
                if request:
                    asked = ", ".join(item["label"] for item in request.get("items", []))
                    sent_via = metadata.get("sent_via") or ""
                    via = ("sent outside Lamina by fax/email" if sent_via == "manual"
                           else f"emailed through {sent_via}" if sent_via else "")
                    event["summary"] = f"Asked for {asked}" + (f" · {via}" if via and event["event_type"].endswith("_sent") else "")
            elif event["event_type"] == "sender_response_received":
                keys = metadata.get("item_keys") or []
                sent = ", ".join(labels.get(key, key.replace("_", " ")) for key in keys)
                event["summary"] = (f"Sent {sent}" if sent else "Sent a message") + (" with a message" if sent and metadata.get("has_message") else "")
            elif event["event_type"] == "referral_marked_ready" and (metadata.get("missing_items") or metadata.get("unverified_items")):
                parts = (([f"still missing {', '.join(metadata['missing_items'])}"] if metadata.get("missing_items") else [])
                         + ([f"received, not verified: {', '.join(metadata['unverified_items'])}"] if metadata.get("unverified_items") else []))
                event["summary"] = "Marked ready while " + "; ".join(parts)
            elif event["event_type"] == "referring_office_notified":
                event["summary"] = "Marked as sent to the referring office (outside Lamina)"

    def _office_notification(self, context: PracticeContext, referral: IntakeReferral, result: dict,
                             directory: ActorDirectory, voice: Voice) -> dict | None:
        """Decline / redirect: has anyone told the referring office? Lamina never sends this; a
        person sends it outside Lamina and marks it sent. A draft is offered to copy."""
        disposition = referral.disposition or {}
        if referral.status not in {IntakeStatus.DECLINED.value, IntakeStatus.REDIRECTED.value} or not disposition:
            return None
        sent = [event for event in result["history"] if event["event_type"] == "referring_office_notified"]
        if sent:
            last = sent[-1]
            return {"state": "sent", "by_name": last["actor_name"], "at": last["created_at"], "draft": None}
        doctor = result["physician_name"] or "The physician"
        patient = referral.patient.name
        try:
            received = datetime.fromisoformat(referral.received_at).strftime("%b %d, %Y").replace(" 0", " ")
        except (TypeError, ValueError):
            received = (referral.received_at or "")[:10]
        reason = (disposition.get("reason") or "").strip().rstrip(".")
        if referral.status == IntakeStatus.REDIRECTED.value:
            body = (f"{doctor} has reviewed the {referral.referral_type} referral for {patient} (received {received}) "
                    f"and recommends redirecting it to {disposition.get('redirect_to') or 'another service'}."
                    + (f" Reason: {reason}." if reason else ""))
        else:
            body = (f"{doctor} has reviewed the {referral.referral_type} referral for {patient} (received {received}) "
                    "and is unable to accept it." + (f" Reason: {reason}." if reason else ""))
        practice = context.practice.get("name") or "the practice"
        draft = (f"To: {referral.sender.name}{', ' + referral.sender.practice if referral.sender.practice else ''}\n"
                 f"Re: Referral for {patient}\n\n{body}\n\nPlease contact {practice} with any questions.")
        return {"state": "not_sent", "by_name": None, "at": None, "draft": draft}

    def mark_office_notified(self, context: PracticeContext, referral_id: str) -> dict:
        """Records that a person told the referring office about the decline / redirect outside
        Lamina. Nothing is sent from here."""
        row = self._row(context, referral_id)
        if row["status"] not in {IntakeStatus.DECLINED.value, IntakeStatus.REDIRECTED.value}:
            raise PilotError("not_closed", "Only a declined or redirected referral has a notice to send", 409)
        if self.store.events(practice_id=context.practice_id, referral_id=referral_id, event_type="referring_office_notified"):
            raise PilotError("already_notified", "The referring office was already marked as notified", 409)
        self.store.append_event("referring_office_notified", actor=context.actor, practice_id=context.practice_id,
                                referral_id=referral_id, metadata={"role": context.role, "decision": row["status"],
                                                                   "sent_via": "outside_lamina"})
        return self.detail(context, referral_id)

    @staticmethod
    def _name_actors(result: dict, referral: IntakeReferral, directory: ActorDirectory, sender: dict) -> None:
        """Attribution names the person or office, never a generic "your team". Display only:
        stored recommendations keep their exact text."""
        office = directory.describe("sender:", sender)["name"]
        for request in result.get("information_requests") or []:
            for field in ("created_by", "approved_by"):
                if request.get(field):
                    request[f"{field}_name"] = directory.describe(request[field], sender)["name"]
        items = {item.key: item for item in referral.submitted_items}
        for requirement in (result.get("recommendation") or {}).get("requirements", []):
            item = items.get(requirement["key"])
            if item is None or not requirement.get("detail"):
                continue
            text = requirement["detail"]
            if item.verified_by:
                text = text.replace("verified by your team", f"verified by {directory.describe(item.verified_by, sender)['name']}")
            if item.recorded_by:
                recorder = directory.describe(item.recorded_by, sender)["name"]
                text = text.replace("entered by your team", f"entered by {recorder}").replace(
                    "recorded by your team", f"recorded by {recorder}")
            requirement["detail"] = text.replace("sent by the referring office", f"sent by {office}")

    @staticmethod
    def _effective(recommendation: TriageRecommendation | None, referral: IntakeReferral) -> dict | None:
        """The triage the team is working from: the agent's recommendation, plus the physician's
        corrections. A review from the retired approval step still applies as it did, except that
        a STAFF review never changes the clinical fields (fit, priority, visit type): staff can't
        set those any more, so an old staff edit is history, not the working triage."""
        if recommendation is None:
            return None
        effective = {field: getattr(recommendation, field) for field in EDITABLE_TRIAGE_FIELDS}
        review = referral.review or {}
        legacy = review.get("fields") or {}
        # Fields the physician handed back to the rule ("apply the rule") drop the old edit.
        cleared = set(review.get("cleared") or [])
        if legacy:
            if review.get("role") == "physician":
                # A physician's earlier edit of a clinical field is a correction: it persists.
                effective.update({key: value for key, value in legacy.items()
                                  if key in CORRECTABLE_FIELDS and key not in cleared})
            if review.get("recommendation_id") == recommendation.id:
                allowed = EDITABLE_TRIAGE_FIELDS if review.get("role") == "physician" else ("requires_physician",)
                effective.update({key: value for key, value in legacy.items()
                                  if key in allowed and key not in CORRECTABLE_FIELDS})
        effective.update(review.get("corrections") or {})
        return effective

    def physician_name(self, practice_id: str, directory: ActorDirectory | None = None) -> str | None:
        owner = self.representation.referral_physician(practice_id) if self.representation else None
        return (directory or ActorDirectory(self.store, practice_id)).physician_name(owner)

    def _legacy_review(
        self, referral: IntakeReferral, recommendation: TriageRecommendation | None, directory: ActorDirectory,
    ) -> dict | None:
        rows = self.store.decision_rows(referral.practice_id, referral.id)
        if not rows:
            return None
        row = rows[-1]
        who = directory.describe(row["actor"])
        return {
            "kind": "physician_review" if row["actor_role"] == "physician" else "staff_review",
            "decision": row["decision"], "changed_fields": row["changed_fields"], "reason": row["reason"],
            "actor_name": who["name"], "actor_role": row["actor_role"], "created_at": row["created_at"],
            "on_current_recommendation": bool(recommendation and self.store.effective_decision(recommendation.id)),
            "counts_as_physician_signoff": False,
        }

    @staticmethod
    def _correction_view(row: dict, directory: ActorDirectory) -> dict:
        return {"id": row["id"], "field": row["field"], "from": row["from_value"], "to": row["to_value"],
                "agent_value": row["agent_value"], "reason": row["reason"], "recommendation_id": row["recommendation_id"],
                "actor_name": directory.describe(row["actor"])["name"], "actor_role": row["actor_role"],
                "created_at": row["created_at"]}

    def _signoff_view(self, practice_id: str, referral_id: str, directory: ActorDirectory) -> dict | None:
        signoff = self.store.signoff(practice_id, referral_id)
        if not signoff:
            return None
        return {"id": signoff["id"], "decision": signoff["decision"], "recommendation_id": signoff["recommendation_id"],
                "representation_version_id": signoff["representation_version_id"],
                "corrections": signoff["corrections"], "actor_name": directory.describe(signoff["actor"])["name"],
                "actor_role": signoff["actor_role"], "created_at": signoff["created_at"]}

    def _changes_since_seen(self, context: PracticeContext, referral_id: str, history: list[dict]) -> list[dict]:
        """Clinical triage changes made by someone else (or Lamina) since this person last opened
        the referral. Nothing on a first visit: everything is new then."""
        seen = self.store.last_seen_event(referral_id, context.user_id)
        if seen is None:
            return []
        changes = []
        for event in history:
            if event["event_type"] not in CHANGE_EVENTS or event["id"] <= seen or event["actor"] == context.actor:
                continue
            metadata = event["metadata"]
            fields = metadata.get("changes") or metadata.get("changed_fields") or {}
            if not isinstance(fields, dict):
                continue
            cause = metadata.get("cause") or {}
            agent = event["actor_role"] == "lamina"
            trigger = metadata.get("requested_by_name") if agent else None
            for field, change in fields.items():
                changes.append({
                    "field": field, "from": change.get("from"), "to": change.get("to"),
                    # Who caused it (a rule's author), not merely who re-ran the check.
                    "by": cause.get("by_name") or event["actor_name"], "because": cause.get("text") if agent else None,
                    "triggered_by": trigger if (not cause or cause.get("trigger_differs")) else None,
                    "at": event["created_at"]})
        return changes

    # ------------------------------------------------- corrections vs newer rules

    def _correction_sources(self, referral: IntakeReferral, rows: list[dict] | None = None) -> dict[str, dict]:
        """Clinical fields the physician has overridden, with the recommendation each override
        was made against: a correction, or a physician edit from the retired approval step."""
        review = referral.review or {}
        cleared = set(review.get("cleared") or [])
        sources: dict[str, dict] = {}
        legacy = review.get("fields") or {}
        if review.get("role") == "physician":
            for field in CORRECTABLE_FIELDS:
                if field in legacy and field not in cleared:
                    sources[field] = {"value": legacy[field], "recommendation_id": review.get("recommendation_id"),
                                      "by": review.get("by")}
        if review.get("corrections") and rows is None:
            rows = self.store.corrections(referral.practice_id, referral.id)
        for field, value in (review.get("corrections") or {}).items():
            last = next((row for row in reversed(rows) if row["field"] == field), None)
            if last:
                sources[field] = {"value": value, "recommendation_id": last["recommendation_id"], "by": last["actor"]}
        return sources

    def _correction_conflicts(
        self, referral: IntakeReferral, recommendation: TriageRecommendation | None,
        current_row: dict | None = None, corrections: list[dict] | None = None,
        rows_by_id: dict[str, dict] | None = None,
    ) -> list[dict]:
        """An override conflicts with the rule when a NEWER version of the rule now gives a value
        that differs both from what the agent said when the override was made and from the
        override itself. Closed referrals and choices already recorded for that version don't."""
        if recommendation is None or referral.status in TERMINAL_STATUSES:
            return []
        sources = self._correction_sources(referral, corrections)
        if not sources:
            return []  # nothing corrected: nothing can conflict (and nothing more to read)
        row = current_row or self.store.recommendation_row(referral.practice_id, recommendation.id)
        now_rules = (json.loads((row or {}).get("rules_snapshot_json") or "{}") or {}).get("rules", [])
        conflicts = []
        for field, source in sources.items():
            then_id = source["recommendation_id"] or ""
            then_row = (rows_by_id[then_id] if rows_by_id is not None and then_id in rows_by_id
                        else self.store.recommendation_row(referral.practice_id, then_id))
            if not then_row:
                continue
            agent_then = json.loads(then_row["recommendation_json"]).get(field)
            agent_now = getattr(recommendation, field)
            if agent_now in {agent_then, source["value"]}:
                continue
            then_versions = {rule["referral_type"]: rule["version"]
                             for rule in (json.loads(then_row["rules_snapshot_json"] or "{}") or {}).get("rules", [])}
            newer = next((rule for rule in now_rules
                          if rule["version"] > then_versions.get(rule["referral_type"], 0)), None)
            if newer is None:
                continue  # the agent's value moved for another reason (new information), not a rule update
            done = self.store.fetch_one(
                "SELECT choice FROM correction_conflict_resolutions WHERE referral_id = ? AND field = ? "
                "AND rule_id = ? AND rule_version = ?", (referral.id, field, newer["rule_id"], newer["version"]))
            if done:
                continue
            conflicts.append({
                "field": field, "corrected_value": source["value"], "rule_value": agent_now,
                "referral_type": newer["referral_type"], "rule_id": newer["rule_id"], "rule_version": newer["version"],
                "corrected_by": source["by"], "rule_by": self._rule_author(referral.practice_id, newer["rule_id"]),
            })
        return conflicts

    @staticmethod
    def _can_resolve_conflict(context: PracticeContext, conflict: dict) -> bool:
        """Only the physician who made the correction, or an admin physician, decides it."""
        return context.role == "physician" and (context.is_admin or conflict.get("corrected_by") == context.actor)

    def resolve_conflict(self, context: PracticeContext, referral_id: str, field: str, choice: str) -> dict:
        """The physician keeps their earlier correction or applies the updated rule. Both choices
        are recorded; applying the rule is also recorded as a correction back to the rule's value."""
        context.require_physician("decide between your correction and your rule")
        if choice not in {"keep_correction", "apply_rule"}:
            raise PilotError("invalid_choice", "Choose keep_correction or apply_rule", 422)
        row = self._row(context, referral_id)
        referral = self._referral(row)
        recommendation = self.recommendation(context.practice_id, referral.current_recommendation_id)
        conflict = next((item for item in self._correction_conflicts(referral, recommendation) if item["field"] == field), None)
        if conflict is None:
            raise PilotError("no_conflict", "There is no open conflict for that field", 409)
        if not self._can_resolve_conflict(context, conflict):
            raise PilotError("not_your_correction",
                             "Only the physician who made this correction, or an admin physician, can decide it", 403)
        now = now_iso()
        inserts = [(
            ("INSERT INTO correction_conflict_resolutions (id, practice_id, referral_id, field, corrected_value, "
             "rule_value, rule_id, rule_version, choice, actor, actor_role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
            (new_id("ccr"), context.practice_id, referral_id, field, json.dumps(conflict["corrected_value"]),
             json.dumps(conflict["rule_value"]), conflict["rule_id"], conflict["rule_version"], choice,
             context.actor, context.role, now),
        )]
        changes: dict[str, Any] = {}
        if choice == "apply_rule":
            inserts.append((
                ("INSERT INTO triage_corrections (id, practice_id, referral_id, recommendation_id, field, from_value, "
                 "to_value, agent_value, reason, actor, actor_role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
                (new_id("cor"), context.practice_id, referral_id, recommendation.id, field,
                 json.dumps(conflict["corrected_value"]), json.dumps(conflict["rule_value"]),
                 json.dumps(conflict["rule_value"]),
                 f"Applied the updated {conflict['referral_type']} rule (v{conflict['rule_version']}) instead of the earlier correction",
                 context.actor, context.role, now),
            ))
            review = dict(referral.review or {})
            review["corrections"] = {k: v for k, v in (review.get("corrections") or {}).items() if k != field}
            review["cleared"] = sorted(set(review.get("cleared") or []) | {field})
            changes["review_json"] = json.dumps(review)
        self._transition(
            context, row, IntakeStatus(row["status"]), changes=changes, inserts=inserts,
            events=[{"event_type": "correction_conflict_resolved", "actor": context.actor, "metadata": {
                "field": field, "choice": choice, "rule_id": conflict["rule_id"], "rule_version": conflict["rule_version"],
                "corrected_value": conflict["corrected_value"], "rule_value": conflict["rule_value"], "role": context.role}}],
        )
        return self.detail(context, referral_id)

    def mark_seen(self, context: PracticeContext, referral_id: str) -> dict:
        self._row(context, referral_id)
        return {"seen_at": self.store.mark_seen(context.practice_id, referral_id, context.user_id)}

    def list(self, context: PracticeContext) -> list[dict]:
        items = []
        directory = ActorDirectory(self.store, context.practice_id)
        voice = Voice.for_context(context, self.physician_name(context.practice_id, directory))
        request_rows: dict[str, list[dict]] = {}
        for request in self.store.fetch_all(
                "SELECT referral_id, status FROM missing_information_requests WHERE practice_id = ?", (context.practice_id,)):
            request_rows.setdefault(request["referral_id"], []).append({"status": request["status"]})
        notified = {event["referral_id"] for event in self.store.events(
            practice_id=context.practice_id, event_type="referring_office_notified")}
        # UX rehaul: one status vocabulary (whose move it is), the reader's own last view, and the
        # patient's age when a date of birth was recorded -- read-only, nothing stored.
        staff_paperwork = any(member["role"] == "staff" for member in self.store.members(context.practice_id))
        visits = self._visit_statuses(context.practice_id)
        viewed = {row["referral_id"]: row["seen_at"] for row in self.store.fetch_all(
            "SELECT referral_id, seen_at FROM referral_views WHERE practice_id = ? AND user_id = ?",
            (context.practice_id, context.user_id))}
        # A fixed number of reads for the whole list (not several per referral): documents,
        # current recommendations and corrections are read practice-wide, once.
        rows = self.store.referral_rows(context.practice_id)
        documents = self.store.documents_by_referral(context.practice_id)
        current = self.store.recommendation_rows_by_id(context.practice_id, [row["current_recommendation_id"] for row in rows])
        corrections = self.store.corrections_by_referral(context.practice_id)
        # Possible duplicate patient records: the same suggestions the patient record shows, read once.
        from .patients import PatientService

        duplicates = PatientService(self.store).possible_duplicates(context.practice_id)
        referrals = {row["id"]: self._referral(row, documents.get(row["id"], [])) for row in rows}
        # The recommendations corrections were made against (for conflict checks), in one read.
        against = self.store.recommendation_rows_by_id(context.practice_id, [
            source["recommendation_id"] for referral in referrals.values() if referral.status not in TERMINAL_STATUSES
            for source in self._correction_sources(referral, corrections.get(referral.id, [])).values()])
        for row in rows:
            referral = referrals[row["id"]]
            current_row = current.get(referral.current_recommendation_id or "")
            recommendation = TriageRecommendation.model_validate_json(current_row["recommendation_json"]) if current_row else None
            effective = self._effective(recommendation, referral) or {}
            items.append({
                "id": referral.id,
                "status": referral.status,
                "patient_name": referral.patient.name,
                "referral_type": referral.referral_type,
                "sender_name": referral.sender.name,
                "sender_practice": referral.sender.practice,
                "received_at": referral.received_at,
                "fit": effective.get("fit"),
                "priority": effective.get("suggested_priority"),
                "next_step": effective.get("next_step"),
                "requires_physician": effective.get("requires_physician"),
                "missing_items": recommendation.missing_items if recommendation else [],
                "escalated": bool(referral.escalated_at),
                "handoff": (referral.handoff or {}).get("kind"),
                "handoff_by_name": directory.describe(referral.handoff["by"])["name"] if (referral.handoff or {}).get("by") else None,
                # Decided = the physician signed it off (accept / redirect / decline).
                "decided": bool(referral.disposition),
                # The same standing the referral page shows (never "complete" while anything is open).
                "standing": (standing := referral_standing(
                    status=referral.status, recommendation=recommendation.model_dump(mode="json") if recommendation else None,
                    next_step=effective.get("next_step"), requests=request_rows.get(referral.id, []), voice=voice)),

                "patient_id": referral.patient_id,
                "patient_age": patient_age(referral.patient.date_of_birth),
                "reason": referral.reason,
                "viewed_at": viewed.get(referral.id),
                # When the referral last changed (Patients: "Closed" shows the last two weeks).
                "updated_at": row.get("updated_at"),
                # Who made each conflicting correction, and whose rule disagrees, so Home can show each
                # physician their own (and name the physician for someone else's practice-wide one).
                "conflicts": (conflicts := [
                    {"corrected_by": conflict["corrected_by"], "corrected_by_name": directory.describe(conflict["corrected_by"])["name"]
                     if conflict["corrected_by"] else None, "rule_by": conflict["rule_by"],
                     "rule_layer": (self.store.fetch_one("SELECT layer FROM physician_referral_preferences WHERE id = ?",
                                                         (conflict["rule_id"],)) or {}).get("layer") or "practice",
                     "referral_type": conflict["referral_type"]}
                    for conflict in self._correction_conflicts(referral, recommendation, current_row,
                                                               corrections.get(referral.id, []), against)]),
                "has_conflict": bool(conflicts),
                "phase": referral_phase(status=referral.status, standing=standing, voice=voice, staff_paperwork=staff_paperwork,
                                        handoff=(referral.handoff or {}).get("kind"), escalated=bool(referral.escalated_at),
                                        # Same rule as Home: the reader's own correction, or a practice-wide rule.
                                        # Same rule as Home: the reader's own correction, or a practice-wide rule
                                        # (staff see any conflict as the physician's to resolve).
                                        has_conflict=any(not voice.physician or c["corrected_by"] == context.actor
                                                         or c["rule_layer"] == "practice" for c in conflicts),
                                        fit_question=effective.get("fit") in {"unknown", "possible", "outside_scope"},
                                        visit=visits.get(referral.id)),
                "office_notified": referral.id in notified,
                # A suggestion to confirm on the patient record (never merged automatically) -- shown on
                # open referrals only, and to a physician with staff only where the row is their move.
                "possible_duplicate": duplicates.get(referral.patient_id or "") if referral.status not in TERMINAL_STATUSES else None,
                # Document evidence a person still has to confirm, and values the referring office
                # reported that nobody has verified yet (labels only; Home lists them for whoever
                # does the paperwork).
                "evidence_to_confirm": [r.label for r in (recommendation.requirements if recommendation else [])
                                        if r.state == "proposed_from_document"],
                "reported_to_verify": [r.label for r in (recommendation.requirements if recommendation else [])
                                       if r.state == "sender_reported"],
                # Home urgency (backend/pilot/urgency.py): the two explicit sources only -- the rule
                # phrases this recommendation matched, and what the referring office submitted.
                "urgency_matches": urgency_rule_matches(recommendation),
                "sender_priority": referral.sender_priority,
            })
        # Urgency: the same two explicit sources Home uses (backend/pilot/urgency.py), so Patients sorts
        # and labels "Most urgent first" by the same rule.
        attach_urgency(self.store, context.practice_id, items, physician_view=voice.physician, doctor=voice.doctor)
        if voice.physician and staff_paperwork:
            # Records are staff's to reconcile: the physician sees the marker only on their own decisions.
            for item in items:
                if item["possible_duplicate"] and not (item.get("phase") or {}).get("needs_you"):
                    item["possible_duplicate"] = None
        return items

    def allowed_actions(
        self, context: PracticeContext, referral: IntakeReferral,
        recommendation: TriageRecommendation | None,
    ) -> list[str]:
        status = referral.status
        if status in TERMINAL_STATUSES:
            return []
        actions = ["upload_document", "record_item", "retriage"]
        # Clinical corrections before deciding: physician only. Staff do the paperwork.
        if context.role == "physician" and recommendation is not None:
            actions.append("correct")
        if context.role == "staff" and status != S.RECEIVED and (referral.handoff or {}).get("kind") != "ready":
            actions.append("mark_ready")
        if recommendation is not None and any(item.state == "sender_reported" for item in recommendation.requirements):
            actions.append("verify_item")
        actions.append("set_referral_type")
        if can_transition(status, S.NEEDS_INFORMATION) or status == S.NEEDS_INFORMATION:
            actions.append("request_information")
        if not referral.escalated_at:
            actions.append("escalate")
        if context.role == "physician" and status != S.RECEIVED:
            actions += ["accept", "redirect", "decline"]
        return actions

    # ---------------------------------------------------------------- creation

    def create(self, context: PracticeContext, update: IntakeReferralInput, source: str | None = None,
               patient_id: str | None = None) -> dict:
        """`patient_id`: an existing patient record staff chose (it must be this practice's, and is
        followed through merges). Otherwise a NEW record is created from the referral's patient
        fields -- never matched automatically; possible duplicates are suggested for staff."""
        now = now_iso()
        referral_id = new_id("ref")
        from .patients import PatientService

        patients = PatientService(self.store)
        if patient_id:
            patient_id = patients.resolve(context.practice_id, patient_id)
        else:
            patient_id = patients.create(
                context.practice_id, context.actor, name=update.patient.name, date_of_birth=update.patient.date_of_birth,
                phone=update.patient.phone, mrn=update.patient.external_id)
        team_member = context.role in {"physician", "staff"}
        items = [
            item.model_copy(update={
                "source": "sender_submitted",
                "recorded_by": context.actor,
                "recorded_at": now,
                # A practice member transcribed this from the referral they received; a value
                # typed by the sender on a public form stays unverified.
                "verified_by": context.actor if team_member else None,
                "verified_at": now if team_member else None,
            })
            for item in update.submitted_items
        ]
        sender_token = secrets.token_urlsafe(24)
        row = {
            "id": referral_id,
            "practice_id": context.practice_id,
            "source": source or update.source,
            "status": S.RECEIVED.value,
            "sender_json": update.sender.model_dump_json(),
            "patient_json": update.patient.model_dump_json(),
            "referral_type": " ".join(update.referral_type.split()),
            "submitted_referral_type": " ".join(update.referral_type.split()),
            "reason": update.reason.strip(),
            "clinical_context": (update.clinical_context or "").strip() or None,
            "sender_priority": update.sender_priority,
            "submitted_items_json": json.dumps([item.model_dump(mode="json") for item in items]),
            "received_at": _parse_received_at(update.received_at),
            "entered_at": now,
            "entered_by": context.actor,
            # Only the hash is stored; the token is reserved for the sender status link.
            "sender_status_token_hash": hash_token(sender_token),
            "patient_id": patient_id,
            "created_at": now,
            "updated_at": now,
        }
        self.store.insert_referral(
            row,
            {"source": row["source"], "referral_type": row["referral_type"], "entered_by_role": context.role},
            context.actor,
        )
        self.run_triage(context, referral_id)
        return self.detail(context, referral_id)

    # --------------------------------------------------------------- documents

    def add_document(
        self, context: PracticeContext, referral_id: str, *, content: bytes,
        content_type: str, filename: str | None, retriage: bool = True,
    ) -> dict:
        referral = self.get(context, referral_id)
        if referral.status in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        try:
            suffix = validate_document(content, content_type)
        except DocumentRejectedError as error:
            raise PilotError("document_rejected", str(error), 422) from error
        if content[:2] == b"MZ" or content[:4] == b"\x7fELF" or content.lstrip()[:2] == b"#!":
            raise PilotError("document_rejected", "Executable files are never accepted", 422)
        storage_key = self.storage.put(context.practice_id, content, suffix)
        # Run 3: the same text extraction as the intake pipeline (local in dev/e2e, Textract in
        # production -- a patient-data call; refused there unless approved).
        from .extraction import (
            Extraction,
            ExtractionNotApprovedError,
            extractor_from_environment,
            guarded_extract,
        )
        from .inbox import storage_location

        if getattr(self, "text_extractor", None) is None:
            self.text_extractor = extractor_from_environment()
        try:
            extraction = guarded_extract(self.text_extractor, content, content_type.split(";")[0].strip().casefold(),
                                         location=storage_location(self.storage, storage_key))
        except ExtractionNotApprovedError:
            extraction = Extraction("failed", [], self.text_extractor.name)
        status, pages = extraction.status, (extraction.page_texts() if extraction.status == "extracted" else [])
        document_id = new_id("doc")
        self.store.insert_document(
            {
                "id": document_id,
                "practice_id": context.practice_id,
                "referral_id": referral_id,
                "filename": safe_filename(filename),
                "content_type": content_type.split(";")[0].strip().casefold(),
                "size_bytes": len(content),
                "sha256": sha256_hex(content),
                "storage_key": storage_key,
                "uploaded_by": context.actor,
                "uploaded_at": now_iso(),
                "extraction_status": status,
                "extracted_pages_json": json.dumps(pages) if pages else None,
                "page_count": len(pages) or None,
            },
            context.actor,
        )
        if retriage:
            self.run_triage(context, referral_id)
        return self.detail(context, referral_id)

    def document_content(self, context: PracticeContext, document_id: str) -> tuple[dict, bytes]:
        row = self.store.document_row(context.practice_id, document_id)
        if not row:
            raise PilotError("document_not_found", "Document not found", 404)
        self.store.append_event(
            "document_viewed", actor=context.actor, practice_id=context.practice_id,
            referral_id=row["referral_id"], metadata={"document_id": document_id},
        )
        return row, self.storage.get(row["storage_key"])

    def document_pages(self, context: PracticeContext, document_id: str) -> dict:
        """The document's extracted page texts, for the in-Lamina packet viewer (v3): {document_id,
        filename, page_count, status, pages}. Only this practice's documents; recorded like a view
        (`document_viewed`, via "viewer"). The text is as extracted -- never verified evidence."""
        row = self.store.document_row(context.practice_id, document_id)
        if not row:
            raise PilotError("document_not_found", "Document not found", 404)
        pages = json.loads(row["extracted_pages_json"]) if row["extraction_status"] == "extracted" and row["extracted_pages_json"] else []
        self.store.append_event(
            "document_viewed", actor=context.actor, practice_id=context.practice_id,
            referral_id=row["referral_id"], metadata={"document_id": document_id, "via": "viewer"},
        )
        return {
            "document_id": document_id, "filename": row["filename"], "status": row["extraction_status"],
            "page_count": row.get("page_count") or len(pages), "pages": [str(page) for page in pages],
        }

    def document_link(self, context: PracticeContext, document_id: str, expires_seconds: int = 60) -> dict | None:
        """A short-lived signed download link (S3) for a member of THIS practice; None when the
        storage can't sign (local: use the streamed download). Recorded like a view."""
        row = self.store.document_row(context.practice_id, document_id)
        if not row:
            raise PilotError("document_not_found", "Document not found", 404)
        url = self.storage.signed_url(row["storage_key"], row["filename"], row["content_type"], expires_seconds)
        if url is None:
            return None
        self.store.append_event(
            "document_link_issued", actor=context.actor, practice_id=context.practice_id,
            referral_id=row["referral_id"], metadata={"document_id": document_id, "expires_seconds": expires_seconds},
        )
        return {"url": url, "expires_in": expires_seconds}

    def _documents_text(self, practice_id: str, referral_id: str) -> list[DocumentText]:
        return [
            DocumentText(row["id"], row["filename"], json.loads(row["extracted_pages_json"]))
            for row in self.store.document_rows(practice_id, referral_id)
            if row["extraction_status"] == "extracted" and row["extracted_pages_json"]
        ]

    # ------------------------------------------------------------------ triage

    def run_triage(self, context: PracticeContext, referral_id: str) -> dict:
        """Generate and persist a new recommendation. Only deterministic requirement
        logic may move status: received -> triaged, and needs_information ->
        ready_for_review once every required item is satisfied by human-provided
        evidence. A model never changes status."""
        row = self._row(context, referral_id)
        referral = self._referral(row)
        if referral.status in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        # Step 17: the practice layer plus this referral's physician's own layer, and the exact
        # representation version used (recorded if it changed since the last one).
        owner = self.representation.referral_physician(context.practice_id) if self.representation else None
        rules, type_match = self.rules.resolve_type(context.practice_id, referral.referral_type, owner)
        recommendation, snapshot = triage_referral(
            referral, rules, self._documents_text(context.practice_id, referral_id),
            today=self._today, extractor=self._resolved_extractor(), type_match=type_match,
            allow_loosening=bool(context.practice.get("allow_physician_loosening")),
        )
        version = self.representation.record_version(
            context.practice_id, owner, actor="agent:triage", reason="triage") if self.representation else None
        if version:
            recommendation = recommendation.model_copy(update={"representation_version_id": version["id"]})
        target = referral.status
        if referral.status == S.RECEIVED:
            target = S.TRIAGED
        elif referral.status == S.NEEDS_INFORMATION and recommendation.readiness == "ready":
            target = S.READY_FOR_REVIEW
        events = [
            {"event_type": "recommendation_generated", "actor": "agent:triage", "autonomy": "automatic",
             "metadata": {
                 "recommendation_id": recommendation.id, "fit": recommendation.fit,
                 "readiness": recommendation.readiness, "next_step": recommendation.next_step,
                 "generator": recommendation.generator, "rules_snapshot_id": recommendation.rules_snapshot_id,
                 "rule_count": len(rules),
             }},
            {"event_type": "referral_triaged", "actor": "agent:triage", "autonomy": "automatic",
             "metadata": {"recommendation_id": recommendation.id, "requested_by": context.actor}},
        ]
        if recommendation.missing_items:
            events.append({
                "event_type": "missing_information_detected", "actor": "agent:triage",
                "autonomy": "automatic",
                "metadata": {"recommendation_id": recommendation.id, "items": recommendation.missing_items},
            })
        if target == S.READY_FOR_REVIEW and referral.status != S.READY_FOR_REVIEW:
            events.append({
                "event_type": "referral_became_ready", "actor": "agent:triage", "autonomy": "automatic",
                "metadata": {"recommendation_id": recommendation.id, "basis": "deterministic_requirements"},
            })
        # No approval to carry or re-request: a clinical change is simply recorded (with what
        # prompted the re-triage) and shown to the physician as "changed since you last looked".
        # The CAUSE (e.g. a physician's rule update) is recorded separately from the TRIGGER
        # (whoever's action re-ran triage), so the note never credits the wrong person.
        prior_rows = self.store.recommendation_rows(context.practice_id, referral_id)
        if prior_rows:
            previous = TriageRecommendation.model_validate_json(prior_rows[-1]["recommendation_json"])
            changed = material_changes(previous, recommendation)
            if changed:
                directory = ActorDirectory(self.store, context.practice_id)
                sender = referral.sender.model_dump(mode="json")
                trigger = directory.describe(context.actor, sender)
                cause = self._change_cause(context, prior_rows[-1], snapshot, changed, trigger, directory)
                events.append({"event_type": "recommendation_changed", "actor": "agent:triage",
                               "autonomy": "automatic", "metadata": {
                                   "recommendation_id": recommendation.id, "from_recommendation_id": previous.id,
                                   "changed_fields": changed, "requested_by": context.actor,
                                   "requested_by_name": trigger["name"], "cause": cause}})
        self._transition(
            context, row, target, events=events,
            recommendation={
                "id": recommendation.id, "referral_id": referral_id, "practice_id": context.practice_id,
                "payload": recommendation.model_dump(mode="json"), "generator": recommendation.generator,
                "model_id": recommendation.model_id, "rules_snapshot_id": recommendation.rules_snapshot_id,
                "rules_snapshot": snapshot, "created_at": recommendation.created_at,
                "representation_version_id": recommendation.representation_version_id,
            },
        )
        for hook in self.after_triage:
            hook(context, referral_id, recommendation)
        return self.detail(context, referral_id)

    def rule_refs(self, context: PracticeContext, items: list[dict], directory: ActorDirectory) -> dict[str, RuleRef]:
        """How THIS reader names each rule a rationale cites (run 3): the practice's rule with who
        confirmed it, or a physician's own rule as "your" / "Dr. X's" -- always with its version."""
        ids = sorted({(item.get("source") or {}).get("rule_id") for item in items} - {None, ""})
        if not ids:
            return {}
        rows = self.store.fetch_all(
            "SELECT id, referral_type, version, COALESCE(layer, 'practice') AS layer, owner_scope_id, created_by, confirmed_by "
            f"FROM physician_referral_preferences WHERE practice_id = ? AND id IN ({','.join('?' * len(ids))})",
            (context.practice_id, *ids))
        mine_scope = context.member.get("physician_owner_scope_id") if context.role == "physician" else None
        refs: dict[str, RuleRef] = {}
        for row in rows:
            physician_layer = row["layer"] == "physician"
            confirmer = row.get("confirmed_by") or row.get("created_by")
            refs[row["id"]] = RuleRef.build(
                layer="physician" if physician_layer else "practice", referral_type=row["referral_type"],
                version=row["version"], mine=physician_layer and row["owner_scope_id"] == mine_scope,
                owner_name=directory.physician_name(row.get("owner_scope_id")) if physician_layer else None,
                confirmed_by_name=directory.describe(confirmer)["name"] if confirmer else None)
        return refs

    def _rule_author(self, practice_id: str, rule_id: str) -> str | None:
        """Who made this rule version active: its confirmer, else its author, as stored on the
        version itself. None when the record doesn't say (author_source = 'unknown')."""
        row = self.store.fetch_one(
            "SELECT created_by, confirmed_by FROM physician_referral_preferences WHERE practice_id = ? AND id = ?",
            (practice_id, rule_id))
        return (row or {}).get("confirmed_by") or (row or {}).get("created_by")

    def _change_cause(
        self, context: PracticeContext, previous_row: dict, snapshot: dict, changed: dict,
        trigger: dict, directory: ActorDirectory,
    ) -> dict:
        """Why the clinical recommendation changed: a rule version (and who made it), a changed
        referral type, or new information on the referral (and who supplied it)."""
        before = {(r["rule_id"], r["version"]): r for r in
                  (json.loads(previous_row.get("rules_snapshot_json") or "{}") or {}).get("rules", [])}
        after = {(r["rule_id"], r["version"]): r for r in (snapshot or {}).get("rules", [])}
        rules = []
        for key, rule in after.items():
            if key in before:
                continue
            author = self._rule_author(context.practice_id, rule["rule_id"])
            updated = any(old["referral_type"] == rule["referral_type"] for old in before.values())
            rules.append({"kind": "rule_updated" if updated else "rule_added", "referral_type": rule["referral_type"],
                          "version": rule["version"], "rule_id": rule["rule_id"], "by": author,
                          "by_name": directory.describe(author)["name"] if author else None})
        for key, rule in before.items():
            if key not in after and not any(new["referral_type"] == rule["referral_type"] for new in after.values()):
                author = self._rule_author(context.practice_id, rule["rule_id"])
                rules.append({"kind": "rule_removed", "referral_type": rule["referral_type"], "version": rule["version"],
                              "rule_id": rule["rule_id"], "by": author,
                              "by_name": directory.describe(author)["name"] if author else None})
        if rules:
            verbs = {"rule_updated": "updated", "rule_added": "added", "rule_removed": "retired"}

            def describe(item: dict) -> str:
                version = f" (v{item['version']})" if item["kind"] != "rule_removed" else ""
                if item["by_name"]:
                    return f"{item['by_name']} {verbs[item['kind']]} the {item['referral_type']} rule{version}"
                # Honest when the record doesn't say who: never credit the person who re-ran it.
                return (f"the {item['referral_type']} rule was {verbs[item['kind']]}"
                        + (f" (v{item['version']}; author not recorded)" if version else " (author not recorded)"))

            text = "; ".join(describe(item) for item in rules)
            by_names = {item["by_name"] for item in rules if item["by_name"]}
            return {"kind": "rules", "rules": rules, "text": text,
                    "by_name": rules[0]["by_name"] or "Author not recorded",
                    "trigger_differs": trigger["name"] not in by_names}
        if "rule_type" in changed:
            return {"kind": "referral_type", "text": f"{trigger['name']} changed the referral type",
                    "by_name": trigger["name"], "trigger_differs": False}
        text = ("the referring office sent new information" if trigger["role"] == "referring_office"
                else f"{trigger['name']} updated the referral’s information" if trigger["role"] in {"staff", "physician"}
                else "Lamina re-checked the referral")
        return {"kind": "new_information", "text": text, "by_name": trigger["name"], "trigger_differs": False}

    # ------------------------------------------------------------- transitions

    def _transition(
        self,
        context: PracticeContext,
        row: dict,
        target: IntakeStatus,
        *,
        changes: dict[str, Any] | None = None,
        events: list[dict] | None = None,
        decision: dict | None = None,
        recommendation: dict | None = None,
        inserts: list[tuple[str, tuple]] | None = None,
    ) -> None:
        current = IntakeStatus(row["status"])
        if target != current and not can_transition(current, target):
            raise PilotError(
                "invalid_transition",
                f"A referral that is {current.value.replace('_', ' ')} cannot become "
                f"{target.value.replace('_', ' ')}",
            )
        all_changes = {**(changes or {})}
        all_events = list(events or [])
        if target != current:
            all_changes["status"] = target.value
            all_events.append({
                "event_type": "referral_status_changed", "actor": context.actor
                if not recommendation else "agent:triage",
                "autonomy": "automatic" if recommendation else "human",
                "metadata": {"from": current.value, "to": target.value},
            })
        applied = self.store.update_referral(
            context.practice_id, row["id"], expected_status=current.value,
            changes=all_changes, events=all_events, decision=decision, recommendation=recommendation,
            inserts=inserts,
        )
        if not applied:
            raise PilotError(
                "stale_referral", "This referral changed while you were working. Refresh and try again"
            )

    def correct(self, context: PracticeContext, referral_id: str, update: TriageEditInput) -> dict:
        """A physician corrects fit, priority or visit type before deciding. Each changed field is
        an append-only correction (actor, role, the agent's value, from -> to). The physician's
        accept / redirect / decline is still the sign-off; a correction is not a decision."""
        context.require_physician("change fit, priority or visit type")
        extra = [field for field in ("next_step", "requires_physician") if getattr(update, field) is not None]
        if extra:
            raise PilotError("not_correctable",
                             "Only fit, priority and visit type can be corrected. Staff mark a referral "
                             "ready or flag it for the physician", 422)
        row = self._row(context, referral_id)
        if IntakeStatus(row["status"]) in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        referral = self._referral(row)
        recommendation = self.recommendation(context.practice_id, referral.current_recommendation_id)
        if recommendation is None:
            raise PilotError("no_recommendation", "This referral has not been triaged yet")
        effective = self._effective(recommendation, referral) or {}
        now = now_iso()
        reason = (update.reason or "").strip() or None
        changed = {
            field: {"from": effective[field], "to": getattr(update, field)}
            for field in CORRECTABLE_FIELDS
            if getattr(update, field) is not None and getattr(update, field) != effective[field]
        }
        if not changed:
            raise PilotError("no_changes", "Change fit, priority or visit type first", 422)
        inserts = [(
            ("INSERT INTO triage_corrections (id, practice_id, referral_id, recommendation_id, field, from_value, "
            "to_value, agent_value, reason, actor, actor_role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
            (new_id("cor"), context.practice_id, referral_id, recommendation.id, field,
             json.dumps(change["from"]), json.dumps(change["to"]), json.dumps(getattr(recommendation, field)),
             reason, context.actor, context.role, now),
        ) for field, change in changed.items()]
        review = dict(referral.review or {})
        review["corrections"] = {**(review.get("corrections") or {}),
                                 **{field: change["to"] for field, change in changed.items()}}
        review["corrected_by"], review["corrected_at"] = context.actor, now
        self._transition(
            context, row, IntakeStatus(row["status"]),
            changes={"review_json": json.dumps(review)}, inserts=inserts,
            events=[{"event_type": "triage_corrected", "actor": context.actor, "metadata": {
                "recommendation_id": recommendation.id, "changes": changed, "role": context.role,
                "has_reason": bool(reason)}}],
        )
        for hook in self.after_decision:
            hook(context, referral_id)
        return self.detail(context, referral_id)

    # Kept so older callers get a clear answer instead of a 404.
    def edit(self, context: PracticeContext, referral_id: str, update: TriageEditInput) -> dict:
        return self.correct(context, referral_id, update)

    def approve(self, context: PracticeContext, referral_id: str) -> dict:
        self._row(context, referral_id)
        raise PilotError("triage_approval_removed", APPROVAL_REMOVED, 410)

    def reject(self, context: PracticeContext, referral_id: str, reason: str | None) -> dict:
        self._row(context, referral_id)
        raise PilotError("triage_approval_removed", APPROVAL_REMOVED, 410)

    # Received (reported by the office, or possibly in a document) but not yet verified by staff.
    UNVERIFIED_STATES = frozenset({"sender_reported", "proposed_from_document"})

    def ready_check(self, practice_id: str, row: dict) -> tuple[list[str], list[str]]:
        """Required items that aren't satisfied, split into (still missing, received but not verified)."""
        recommendation = self.recommendation(practice_id, row["current_recommendation_id"])
        open_items = [item for item in (recommendation.requirements if recommendation else [])
                      if item.required and item.state != "satisfied"]
        unverified = [item.label for item in open_items if item.state in self.UNVERIFIED_STATES]
        return [item.label for item in open_items if item.state not in self.UNVERIFIED_STATES], unverified

    def missing_required(self, practice_id: str, row: dict) -> list[str]:
        """Every required item the current recommendation doesn't have as satisfied."""
        missing, unverified = self.ready_check(practice_id, row)
        return [*missing, *unverified]

    def mark_ready(self, context: PracticeContext, referral_id: str, note: str | None,
                   confirm_missing: list[str] | None = None) -> dict:
        """Staff: the paperwork is done; the referral is ready for the physician's decision.
        With required items still missing, only after a confirmation naming them; the missing
        items go into the history and the hand-off note the physician sees."""
        if context.role != "staff":
            raise PilotError("staff_only", "Marking a referral ready for the physician is a staff step", 403)
        row = self._row(context, referral_id)
        current = IntakeStatus(row["status"])
        if current in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        if current == S.RECEIVED:
            raise PilotError("invalid_transition", "Wait for triage before marking this referral ready")
        text = (note or "").strip() or None
        # The one confirmation must name every open required item: still missing AND received but
        # not yet verified (each listed separately for the physician).
        missing, unverified = self.ready_check(context.practice_id, row)
        named = {item.casefold() for item in confirm_missing or []}
        if {item.casefold() for item in [*missing, *unverified]} - named:
            parts = (([f"Still missing: {', '.join(missing)}"] if missing else [])
                     + ([f"Received, not verified: {', '.join(unverified)}"] if unverified else []))
            raise PilotError("missing_items_unconfirmed",
                             ". ".join(parts) + ". Confirm you want to mark it ready anyway", 409)
        self._transition(
            context, row, S.READY_FOR_REVIEW,
            changes={"handoff_json": json.dumps({"kind": "ready", "note": text, "by": context.actor,
                                                 "role": context.role, "at": now_iso(), "missing_items": missing,
                                                 "unverified_items": unverified})},
            events=[{"event_type": "referral_marked_ready", "actor": context.actor,
                     "metadata": {"role": context.role, "has_note": bool(text), "missing_items": missing,
                                  "unverified_items": unverified}}],
        )
        return self.detail(context, referral_id)

    def request_information(
        self, context: PracticeContext, referral_id: str, update: RequestInformationInput
    ) -> dict:
        """Creates a persistent DRAFT MissingInformationRequest and moves the referral to
        needs_information. Nothing is sent until a human approves the draft."""
        row = self._row(context, referral_id)
        current = IntakeStatus(row["status"])
        target = S.NEEDS_INFORMATION
        if current != S.NEEDS_INFORMATION and not can_transition(current, target):
            raise PilotError("invalid_transition", "Information cannot be requested for this referral now")
        if self.request_projection is None:
            raise PilotError("not_configured", "Information requests are not available", 500)
        items = [item.strip() for item in update.items if item.strip()]
        recommendation = self.recommendation(context.practice_id, row["current_recommendation_id"])
        flagged = {label.casefold() for label in (recommendation.missing_items if recommendation else [])}
        extra_items = [item for item in items if item.casefold() not in flagged]
        draft = self.request_projection.create_draft(context, referral_id, items, update.note)
        row = self._row(context, referral_id)
        # An agent-drafted request leaves the status alone ("Triaged · draft request ready for
        # staff"); the referral moves to needs_information only when staff send it.
        by_agent = context.role == "agent"
        self._transition(
            context, row, IntakeStatus(row["status"]) if by_agent else target,
            events=[{
                "event_type": "information_requested", "actor": context.actor,
                "metadata": {"items": [item["label"] for item in draft["items"]], "request_id": draft["id"],
                             "sent": False, "extra_items": extra_items, "by_agent": by_agent},
            }],
        )
        for hook in self.after_decision:
            hook(context, referral_id)
        return self.detail(context, referral_id)

    def escalate(self, context: PracticeContext, referral_id: str, note: str | None) -> dict:
        row = self._row(context, referral_id)
        current = IntakeStatus(row["status"])
        if current in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        if row["escalated_at"]:
            raise PilotError("already_escalated", "This referral is already flagged for physician review")
        target = S.READY_FOR_REVIEW if current == S.TRIAGED else current
        self._transition(
            context, row, target,
            changes={
                "escalated_at": now_iso(), "escalated_by": context.actor,
                "escalation_note": (note or "").strip() or None,
                "handoff_json": json.dumps({"kind": "flag", "note": (note or "").strip() or None,
                                            "by": context.actor, "role": context.role, "at": now_iso()}),
            },
            events=[{
                "event_type": "referral_escalated", "actor": context.actor,
                "metadata": {"role": context.role, "has_note": bool((note or "").strip())},
            }],
        )
        return self.detail(context, referral_id)

    def merge_items(self, context: PracticeContext, referral_id: str, new_items: list[SubmittedItem]) -> None:
        """Replace same-key submitted items (no re-triage; caller re-triages)."""
        row = self._row(context, referral_id)
        items = [SubmittedItem.model_validate(item) for item in json.loads(row["submitted_items_json"] or "[]")]
        keys = {item.key for item in new_items}
        items = [item for item in items if item.key not in keys] + list(new_items)
        self._transition(
            context, row, IntakeStatus(row["status"]),
            changes={"submitted_items_json": json.dumps([item.model_dump(mode="json") for item in items])},
            events=[{"event_type": "referral_item_recorded", "actor": context.actor,
                     "metadata": {"keys": sorted(keys), "source": new_items[0].source if new_items else None}}],
        )

    def record_item(self, context: PracticeContext, referral_id: str, update: RecordItemInput) -> dict:
        """A human supplies or confirms a requirement. Document confirmation must cite
        a document of this referral; then triage re-runs deterministically."""
        row = self._row(context, referral_id)
        if IntakeStatus(row["status"]) in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        if update.document_id:
            document = self.store.document_row(context.practice_id, update.document_id)
            if not document or document["referral_id"] != referral_id:
                raise PilotError("document_not_found", "Document not found on this referral", 404)
        items = [SubmittedItem.model_validate(item) for item in json.loads(row["submitted_items_json"] or "[]")]
        items = [item for item in items if item.key != update.key]
        items.append(SubmittedItem(
            key=update.key, value=update.value.strip(), observed_date=update.observed_date,
            source="document_confirmed" if update.document_id else "staff_entered",
            document_id=update.document_id, page=update.page,
            recorded_by=context.actor, recorded_at=now_iso(),
        ))
        self._transition(
            context, row, IntakeStatus(row["status"]),
            changes={"submitted_items_json": json.dumps([item.model_dump(mode="json") for item in items])},
            events=[{
                "event_type": "referral_item_recorded", "actor": context.actor,
                "metadata": {"key": update.key, "from_document": bool(update.document_id)},
            }],
        )
        return self.run_triage(context, referral_id)

    def verify_item(self, context: PracticeContext, referral_id: str, key: str, note: str | None = None) -> dict:
        """A practice member verifies a value the referring office supplied. The value, its
        source, and who sent it are kept; only the verification is added. Then triage
        re-runs, and only then can the requirement count as satisfied."""
        row = self._row(context, referral_id)
        if IntakeStatus(row["status"]) in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        items = [SubmittedItem.model_validate(item) for item in json.loads(row["submitted_items_json"] or "[]")]
        target = next((item for item in items if item.key == key), None)
        if target is None:
            raise PilotError("item_not_found", "Nothing was received for this item", 404)
        if item_verified(target):
            raise PilotError("already_verified", "This value is already verified")
        now = now_iso()
        items = [item.model_copy(update={"verified_by": context.actor, "verified_at": now}) if item.key == key else item
                 for item in items]
        self._transition(
            context, row, IntakeStatus(row["status"]),
            changes={"submitted_items_json": json.dumps([item.model_dump(mode="json") for item in items])},
            events=[{"event_type": "referral_item_verified", "actor": context.actor,
                     "metadata": {"key": key, "source": target.source, "recorded_by": target.recorded_by,
                                  "role": context.role, "has_note": bool((note or "").strip())}}],
        )
        return self.run_triage(context, referral_id)

    def set_referral_type(self, context: PracticeContext, referral_id: str, referral_type: str) -> dict:
        """The team confirms which practice referral type this is. The wording the sender
        submitted stays in `submitted_referral_type`; triage then re-runs."""
        row = self._row(context, referral_id)
        if IntakeStatus(row["status"]) in TERMINAL_STATUSES:
            raise PilotError("referral_closed", "This referral is closed")
        chosen = " ".join(referral_type.split())
        if not chosen:
            raise PilotError("referral_type_required", "Choose a referral type", 422)
        if chosen == row["referral_type"]:
            return self.run_triage(context, referral_id)
        self._transition(
            context, row, IntakeStatus(row["status"]),
            changes={"referral_type": chosen,
                     "submitted_referral_type": row.get("submitted_referral_type") or row["referral_type"]},
            events=[{"event_type": "referral_type_confirmed", "actor": context.actor,
                     "metadata": {"from": row["referral_type"], "to": chosen, "role": context.role,
                                  "known_type": chosen in self.rules.referral_types(context.practice_id)}}],
        )
        return self.run_triage(context, referral_id)

    def dispose(self, context: PracticeContext, referral_id: str, update: DispositionInput) -> dict:
        context.require_physician(f"{update.decision} a referral")
        if update.decision in {"redirect", "decline"} and not (update.reason or "").strip():
            raise PilotError("reason_required", f"Give a reason to {update.decision} this referral", 422)
        if update.decision == "redirect" and not (update.redirect_to or "").strip():
            raise PilotError("redirect_target_required", "Say where this referral should go instead", 422)
        row = self._row(context, referral_id)
        current = IntakeStatus(row["status"])
        if current == S.RECEIVED:
            raise PilotError("invalid_transition", "Triage this referral before deciding on it")
        target = DISPOSITION_STATUS[update.decision]
        disposition = {
            "decision": update.decision, "reason": (update.reason or "").strip() or None,
            "redirect_to": (update.redirect_to or "").strip() or None,
            "by": context.actor, "at": now_iso(),
        }
        received = datetime.fromisoformat(row["received_at"])
        # The decision IS the sign-off on the triage. Store what the agent recommended at this
        # moment, the representation version it used, the physician's corrections, and the
        # decision, in a physician-only record kept apart from anything staff did.
        referral = self._referral(row)
        recommendation = self.recommendation(context.practice_id, referral.current_recommendation_id)
        rec_row = self.store.recommendation_row(context.practice_id, recommendation.id) if recommendation else None
        corrections = [
            {key: item[key] for key in ("id", "field", "from_value", "to_value", "agent_value", "reason",
                                         "recommendation_id", "actor", "actor_role", "created_at")}
            for item in self.store.corrections(context.practice_id, referral_id)
        ]
        signoff_id = new_id("sgn")
        signoff = (
            ("INSERT INTO referral_signoffs (id, practice_id, referral_id, recommendation_id, recommendation_json, "
            "representation_version_id, rules_snapshot_id, corrections_json, effective_triage_json, decision, reason, "
            "redirect_to, actor, actor_role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"),
            (signoff_id, context.practice_id, referral_id, recommendation.id if recommendation else None,
             recommendation.model_dump_json() if recommendation else None,
             (rec_row or {}).get("representation_version_id"),
             recommendation.rules_snapshot_id if recommendation else None,
             json.dumps(corrections), json.dumps(self._effective(recommendation, referral)),
             update.decision, disposition["reason"], disposition["redirect_to"], context.actor, context.role,
             disposition["at"]),
        )
        self._transition(
            context, row, target,
            changes={"disposition_json": json.dumps(disposition)}, inserts=[signoff],
            events=[{
                "event_type": DISPOSITION_EVENT[update.decision], "actor": context.actor,
                "metadata": {
                    "from": current.value,
                    "hours_since_received": round((datetime.now(UTC) - received).total_seconds() / 3600, 1),
                    "escalated": bool(row["escalated_at"]),
                    "signoff_id": signoff_id, "recommendation_id": recommendation.id if recommendation else None,
                    "corrections": len(corrections), "role": context.role,
                },
            }],
        )
        # Final decisions are evidence for learning too (e.g. "accepted without X").
        for hook in self.after_decision:
            hook(context, referral_id)
        return self.detail(context, referral_id)
