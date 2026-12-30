"""Agent-first Home: what needs you, what Lamina is waiting on, what it prepared,
and what happened while you were away — computed only from real pilot state."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from .clock import _now, day_label, local_date, practice_zone
from .intake import IntakeService
from .learning import LearningService, question_display
from .missing_info import MissingInformationService
from .models import TERMINAL_STATUSES
from .practice import PracticeContext
from .rules import PracticeRules
from .standing import queue_detail
from .store import PilotStore
from .voice import Voice

AWAY_DEFAULT = timedelta(hours=24)
AWAY_MAX = timedelta(days=7)
HOME_VIEW_DEDUPE = timedelta(minutes=10)
# Communications live in the Activity inbox; decisions and judgment on Home. Each item is in one place.
INBOX_KINDS = {"intake_waiting", "verify_sender_information", "notify_office"}
DONE_EVENTS = {
    "referral_accepted": "Accepted", "referral_redirected": "Redirected", "referral_declined": "Declined",
    "missing_information_resolved": "Missing information resolved",
    "sender_document_received": "Referring office uploaded a document",
    "sender_response_received": "Referring office replied",
    "referral_became_ready": "Became ready for review",
    # A physician confirming a rule is not something the agent "learned" on its own: say what happened.
    "learning_confirmed": "Rule confirmed", "learning_edited": "Rule confirmed (edited)",
    "missing_information_request_sent": "Information request sent",
}


def _join(parts: list[str]) -> str:
    if not parts:
        return ""
    sentence = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + (", and " if len(parts) > 2 else " and ") + parts[-1]
    return sentence[:1].upper() + sentence[1:] + "."


def _plural(count: int, one: str, many: str) -> str:
    words = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"]
    number = words[count] if count < len(words) else str(count)
    return f"{number} {one if count == 1 else many}"


def item_key(item: dict) -> str:
    """A Home item's stable key: its kind and what it is about (the frontend's itemKey, same form)."""
    return f"{item['kind']}-{item.get('referral_id') or item.get('question_id') or item.get('proposal_id') or item['title']}"


class HomeService:
    def __init__(self, store: PilotStore, intake: IntakeService, missing: MissingInformationService,
                 rules: PracticeRules, learning: LearningService, representation: Any = None) -> None:
        self.store, self.intake, self.missing, self.rules, self.learning = store, intake, missing, rules, learning
        self.representation = representation
        self.activation: Any = None  # Step 18: readiness review / capability items

    def _since(self, context: PracticeContext, record_view: bool = True) -> str:
        views = [e for e in self.store.events(practice_id=context.practice_id, event_type="home_viewed", actor=context.actor)]
        now = datetime.now(UTC)
        last = datetime.fromisoformat(views[-1]["created_at"]) if views else now - AWAY_DEFAULT
        if record_view and (not views or now - last >= HOME_VIEW_DEDUPE):
            self.store.append_event("home_viewed", actor=context.actor, practice_id=context.practice_id)
        since = max(last, now - AWAY_MAX) if views else now - AWAY_DEFAULT
        # A just-refreshed page still shows the last day's activity.
        return min(since, now - timedelta(hours=1)).isoformat(timespec="seconds")

    def projection(self, context: PracticeContext, record_view: bool = True) -> dict:
        """record_view=False is the read-only variant (the agent's pending-work tool): it
        neither records a home view nor marks today's learning question as shown.

        Reads a fixed number of rows (tests/test_home_performance.py holds the query budget):
        member names are read once for the whole projection (reading.reference_scope); referral
        state is always read fresh."""
        from .reading import reference_scope

        with reference_scope():
            return self._projection(context, record_view)

    def _projection(self, context: PracticeContext, record_view: bool) -> dict:
        physician = context.role == "physician"
        since = self._since(context, record_view)
        needs, waiting, prepared, done = [], [], [], []
        summaries = {item["id"]: item for item in self.intake.list(context)}
        names = {rid: item["patient_name"] for rid, item in summaries.items()}

        voice = Voice.for_context(context, self.intake.physician_name(context.practice_id))
        doctor = voice.doctor
        zone = practice_zone(context.practice)
        # Who does the paperwork: staff when the practice has any; otherwise the physician does it all.
        staff_paperwork = any(member["role"] == "staff" for member in self.store.members(context.practice_id))
        paperwork_is_mine = not physician or not staff_paperwork
        closed = {status.value for status in TERMINAL_STATUSES}
        # Urgency comes ONLY from the physician's confirmed "Urgent if" rules or the referring office's
        # own urgent mark (backend/pilot/urgency.py) -- never from a suggested priority or a model.
        urgency = self._urgency(summaries)
        is_urgent = lambda item: urgency[item["id"]]["urgent"]  # noqa: E731

        for item in summaries.values():
            path = f"/me/referrals/{item['id']}"
            base = {"referral_id": item["id"], "patient_name": item["patient_name"], "referral_type": item["referral_type"], "path": path}
            name = item["patient_name"]
            if item["status"] in closed:
                # Declined / redirected: someone tells the referring office (outside Lamina).
                if item["status"] in {"declined", "redirected"} and not item.get("office_notified") and paperwork_is_mine:
                    needs.append({**base, "kind": "notify_office", "rank": 4,
                                  "title": f"Tell the referring office about {name}’s {'decline' if item['status'] == 'declined' else 'redirect'}",
                                  "detail": f"{item['referral_type']} · not sent — Lamina doesn’t send this; a draft is ready to copy",
                                  "action": "Open"})
                continue
            standing = item.get("standing") or {}
            conflict = self._conflict_for(context, item) if physician else None
            if conflict:
                # A correction a newer rule disagrees with: the physician's decision, ranked first.
                # Ranked just ahead of other decisions: it changes what deciding means.
                needs.append({**base, "kind": "correction_conflict", "rank": 0 if is_urgent(item) else 0.5,
                              "title": conflict, "detail": f"{item['referral_type']} · choose which applies before you decide",
                              "action": "Resolve"})
                continue
            if not physician and item.get("has_conflict"):
                waiting.append({**base, "kind": "waiting_physician", "title": f"{name} — correction for {doctor} to resolve",
                                "detail": f"{item['referral_type']} · an earlier correction differs from a newer rule"})
                continue
            if item["status"] == "ready_for_review":
                detail = queue_detail(item["referral_type"], standing, voice, flagged=item["escalated"],
                                      marked_ready_by=item.get("handoff_by_name") if item.get("handoff") == "ready" else None)
                if physician:
                    needs.append({**base, "kind": "ready_for_review", "rank": 0 if is_urgent(item) else 1,
                                  "title": f"{name} is ready for your decision", "detail": detail, "action": "Review"})
                else:
                    waiting.append({**base, "kind": "waiting_physician", "title": f"{name} — waiting on {doctor}", "detail": detail})
            elif item["status"] in {"received", "triaged"} and not item["decided"]:
                # A real fit/routing question is clinical judgment (the physician's). "Requires physician" on
                # its own just means the physician decides, which they do after staff check the paperwork.
                uncertain = item["fit"] in {"unknown", "possible", "outside_scope"}
                # No separate triage approval: physicians decide (accept / redirect / decline);
                # staff check the paperwork and mark it ready or flag it for the physician.
                if uncertain and not physician:
                    # Clinical judgment goes to the physician (principles: exceptions to the right person).
                    waiting.append({**base, "kind": "waiting_physician", "title": f"{name} — fit question for {doctor}",
                                    "detail": f"{item['referral_type']} · from {item['sender_name']}"})
                    continue
                if not paperwork_is_mine and not uncertain:
                    waiting.append({**base, "kind": "waiting_staff",
                                    "title": f"{name} — with staff for checking",
                                    "detail": f"{item['referral_type']} · "
                                              + ("draft request ready for staff" if standing.get("has_draft")
                                                 else "complete, not marked ready yet" if standing.get("complete")
                                                 else "not marked ready yet") + " · you can still open and decide"})
                    continue
                if standing.get("has_draft") and not physician:
                    continue  # the drafted request is already listed (prepared): one item per referral
                if physician:
                    title = (f"{name} has a routing question" if item["fit"] == "outside_scope" else
                             f"I’m not sure about {name}’s referral" if uncertain else
                             f"{name}’s referral is triaged and waiting for your decision")
                else:
                    title = f"Check {name}’s referral and mark it ready for {doctor}"
                needs.append({**base, "kind": "triage_uncertain" if uncertain and physician else "triage_review",
                              "rank": 0 if is_urgent(item) else (2 if uncertain else 3), "title": title,
                              "detail": f"{item['referral_type']} · from {item['sender_name']}",
                              "action": "Review"})
        for request in self.missing.open_requests(context.practice_id):
            name = names.get(request["referral_id"], "A referral")
            path = f"/me/referrals/{request['referral_id']}"
            labels = ", ".join(item["label"] for item in request["items"])
            if request["status"] == "draft":
                if not paperwork_is_mine:
                    # Staff send it (no added physician approval); the physician still sees where it is.
                    if not any(row.get("referral_id") == request["referral_id"] for row in needs + waiting):
                        summary = summaries.get(request["referral_id"]) or {}
                        waiting.append({"kind": "waiting_staff", "referral_id": request["referral_id"], "path": path,
                                        "patient_name": name, "referral_type": summary.get("referral_type"),
                                        "title": f"{name} — with staff, request to send",
                                        "detail": f"{summary.get('referral_type') or 'Referral'} · draft request ready for staff · asks for {labels}"})
                    continue
                prepared.append({"kind": "draft_request", "referral_id": request["referral_id"], "path": path,
                                 "title": f"Information request for {name}", "detail": f"Asks for {labels}. Needs your OK to send.",
                                 "action": "Review & send"})
            elif request["status"] in {"sent", "partially_resolved"}:
                listed = next((row for row in needs + waiting if row.get("referral_id") == request["referral_id"]), None)
                if listed is not None:
                    # e.g. marked ready while an item is still missing: ONE row, owned by the decision,
                    # saying the records were requested -- never a second "waiting on the office" row.
                    listed["detail"] = (listed.get("detail") or "") + (
                        (" · requested from the referring office" if any(label in (listed.get("detail") or "") for label in labels.split(", "))
                         else f" · {labels} requested from the referring office")
                        + (" · partial reply received, not yet verified" if request["status"] == "partially_resolved" else ", no reply yet"))
                    continue
                waiting.append({"kind": "waiting_sender", "referral_id": request["referral_id"], "path": path,
                                "title": f"{name} — waiting on the referring office",
                                # When, in the practice's day ("today", "yesterday", "Nov 20"), not UTC's.
                                "detail": f"Asked for {labels} {day_label(request['sent_at'], zone) or 'today'}"
                                          + (" · partial response received" if request["status"] == "partially_resolved" else "")})
        if paperwork_is_mine:
            needs.extend(self._document_confirmations(context, summaries))
        # A referral waiting on information that nobody has asked for yet must not vanish
        # between "needs you" and "waiting on others".
        requested = {request["referral_id"] for request in self.missing.open_requests(context.practice_id)}
        flagged = {item["referral_id"] for item in needs if item.get("referral_id")}
        for item in summaries.values():
            if not paperwork_is_mine:
                break
            if item["status"] == "needs_information" and item["id"] not in requested and item["id"] not in flagged:
                missing = ", ".join(item["missing_items"]) or "the missing information"
                needs.append({"kind": "request_missing", "rank": 3, "referral_id": item["id"], "patient_name": item["patient_name"],
                              "referral_type": item["referral_type"], "path": f"/me/referrals/{item['id']}",
                              "title": f"Ask for {item['patient_name']}’s missing information",
                              "detail": f"{item['referral_type']} · missing {missing} · nothing requested yet",
                              "action": "Prepare request"})
        if physician:
            owner, include_practice = self.learning.audience(context)
            question = self.learning.question_for_today(context.practice_id, mark_shown=record_view, actor="agent:learning",
                                                        owner_scope_id=owner, include_practice=include_practice)
            if question:
                needs.append({"kind": "learning_question", "rank": 4, "question_id": question["id"], "arrived_at": question.get("created_at"),
                              "proposal_id": question["proposal_id"], "title": question_display(question["question"]),
                              "detail": "Based on your recent corrections", "path": "/me/agent", "action": "Answer"})
            # Pending learnings come from the ONE summary every learning count uses.
            summary = self.representation.learning_summary(context) if self.representation else None
            for proposal in (summary or {}).get("pending_learnings", []):
                if proposal["source"] == "explicit_instruction":
                    suggested_by = proposal.get("suggested_by_name")
                    needs.append({"kind": "proposed_learning", "rank": 5, "proposal_id": proposal["id"], "arrived_at": proposal.get("created_at"),
                                  "title": f"{suggested_by} suggested something for your agent" if suggested_by else "Confirm what I learned",
                                  "detail": f"“{proposal['source_text'][:120]}”",
                                  "path": "/me/agent?tab=teach", "action": "Review"})
            lifecycle = (summary or {}).get("lifecycle") or {}
            if lifecycle.get("state") == "initializing":
                stage = next((s for s in lifecycle["stages"] if s["id"] == lifecycle.get("next_stage")), None)
                needs.append({"kind": "setup", "rank": -1, "path": f"/me/setup?stage={lifecycle.get('next_stage') or 'review'}",
                              "title": "Finish setting up your agent",
                              "detail": (f"Next: {stage['label']} · about {lifecycle['minutes_remaining']} min left. "
                                         "Until then it can record referrals but doesn’t represent you yet.") if stage else
                                        "Review and confirm how your agent represents you.",
                              "action": "Continue setup"})

        for event in self.store.events(practice_id=context.practice_id):
            if event["created_at"] < since or event["event_type"] not in DONE_EVENTS:
                continue
            if event.get("actor") == context.actor:
                continue  # the reader's own actions aren't news to them
            referral_id = event["referral_id"]
            label = DONE_EVENTS[event["event_type"]]
            title = f"{label}: {names.get(referral_id, 'a referral')}" if referral_id else (
                f"{label}: {event['metadata'].get('referral_type', 'a referral rule')}")
            if event.get("actor") and event["autonomy"] != "automatic":
                title += f" · by {self._actor_name(context, event['actor'])}"
            done.append({"kind": event["event_type"], "title": title, "at": event["created_at"],
                         "by_agent": event["autonomy"] == "automatic",
                         "path": f"/me/referrals/{referral_id}" if referral_id else "/me/rules"})
        # Boards 44-45: "Keeping watch · 2 new referrals checked today" and "While you were away I triaged 2
        # referrals": distinct referrals the triage agent checked (a re-check isn't a second referral).
        triaged = self.store.events(practice_id=context.practice_id, event_type="referral_triaged")
        today = local_date(_now(), zone)
        watch = {"checked_today": len({e.get("referral_id") or e["id"] for e in triaged if local_date(e["created_at"], zone) == today}),
                 "triaged_away": len({e.get("referral_id") or e["id"] for e in triaged if e["created_at"] >= since})}
        public_new = [e for e in self.store.events(practice_id=context.practice_id, event_type="referral_received")
                      if e["created_at"] >= since and e["metadata"].get("source") == "public_form"]
        for event in public_new:
            done.append({"kind": "public_referral", "title": f"New referral via your public page: {names.get(event['referral_id'], 'referral')}",
                         "at": event["created_at"], "by_agent": True, "path": f"/me/referrals/{event['referral_id']}"})
        # Possible duplicate patient records: staff resolve them (or a physician without staff). Listed
        # once per group of matching records, on an open referral; a physician with staff sees it only where it
        # bears on their own decision (a note on that row), never as paperwork to do.
        flagged_patients: set[str] = set()
        names_by_patient = {item.get("patient_id"): item["patient_name"] for item in summaries.values() if item.get("patient_id")}
        for item in summaries.values():
            duplicate, patient_id = item.get("possible_duplicate"), item.get("patient_id")
            if not duplicate or not patient_id or item["status"] in closed:
                continue
            if paperwork_is_mine:
                if patient_id in flagged_patients:
                    continue  # one row per group of matching records
                flagged_patients.update([patient_id, *duplicate.get("with", [])])
                others = [names_by_patient.get(other) for other in duplicate.get("with", [])]
                others = [name for name in others if name] or ["another record"]
                needs.append({"kind": "possible_duplicate", "rank": 4, "referral_id": item["id"], "patient_id": patient_id,
                              "patient_name": item["patient_name"], "referral_type": item["referral_type"],
                              "path": f"/me/patients/{patient_id}", "action": "Review",
                              "title": f"Check whether {item['patient_name']} and {' / '.join(others)} are the same patient",
                              "detail": f"{duplicate['strength'].capitalize()} match: {', '.join(duplicate['reasons'])} · nothing is merged until someone confirms",
                              "duplicate_status": "Possible duplicate · to check"})
            else:
                decision = next((row for row in needs if row.get("referral_id") == item["id"]), None)
                if decision is not None:
                    decision["detail"] = f"{decision.get('detail') or ''} · possible duplicate record, staff checking"
        if physician and self.activation is not None:
            needs.extend(self.activation.home_items(context))
        # Referral follow-ups: scheduling hand-offs. A request waiting on staff is the scheduler's task (staff, or
        # the physician when the practice has no staff); a request staff sent back is the physician's.
        visits = getattr(self, "visits", None)
        if visits is not None:
            from .visits import staff_words, when_words
            for visit in visits.open_and_returned(context.practice_id):
                summary = summaries.get(visit["referral_id"])
                if summary is None:
                    continue
                path = f"/me/referrals/{visit['referral_id']}"
                base = {"referral_id": visit["referral_id"], "patient_name": summary["patient_name"],
                        "referral_type": summary["referral_type"], "path": path,
                        "arrived_at": visit["outcome_at"] if visit["status"] == "returned" else visit["requested_at"]}
                asked = when_words(visit, zone)
                by = "you" if visit["requested_by"] == context.actor else doctor
                if visit["status"] == "requested" and paperwork_is_mine:
                    needs.append({**base, "kind": "schedule_visit", "rank": 2, "title": f"Schedule {summary['patient_name']}",
                                  "detail": f"{asked} requested by {by}", "action": "Schedule"})
                elif visit["status"] == "requested":
                    staff = staff_words(self.store, context.practice_id)
                    waiting.append({**base, "kind": "waiting_staff", "title": f"{summary['patient_name']} — visit request with {staff}",
                                    "detail": f"{asked} · sent to {staff}, not confirmed yet"})
                elif visit["status"] == "returned" and physician:
                    who = visit["outcome_by_name"] or "Staff"
                    needs.append({**base, "kind": "visit_returned", "rank": 2,
                                  "title": f"{who} sent back {summary['patient_name']}’s visit request",
                                  "detail": f"“{visit['outcome_note']}”" if visit.get("outcome_note") else "They couldn’t book it as asked",
                                  "action": "Review"})
        # Run 3: received documents waiting in Intake -- for whoever does the paperwork.
        inbox = getattr(self, "inbox", None)
        if inbox is not None and paperwork_is_mine:
            waiting_docs = inbox.open_count(context.practice_id)
            if waiting_docs:
                needs.append({"kind": "intake_waiting", "rank": 1, "referral_id": None, "patient_name": None,
                              "referral_type": None, "path": "/me/intake", "action": "Open Intake",
                              "title": f"{waiting_docs} received document{'s' if waiting_docs != 1 else ''} waiting in Intake",
                              "detail": "Faxes, emails and uploads to turn into referrals, attach, split or dismiss"})
        # One row per referral: a referral that needs someone (e.g. a reply to verify) isn't also
        # listed as waiting on the referring office -- its open request is said on the needs row.
        for row in prepared:
            twin = next((other for other in waiting if other.get("referral_id") == row.get("referral_id")), None)
            if twin is not None:
                waiting.remove(twin)
                row["detail"] = f"{row['detail']} · also: {twin['title'].split(' — ', 1)[-1]}"
        needed = {item.get("referral_id") for item in needs if item.get("referral_id")}
        for row in [row for row in waiting if row.get("referral_id") in needed]:
            waiting.remove(row)
            target = next(item for item in needs if item.get("referral_id") == row["referral_id"])
            target["detail"] = (target.get("detail") or "") + f" · {row['detail'][:1].lower()}{row['detail'][1:]}"
        needs.sort(key=lambda item: item.get("rank", 9))
        # No added work: the same thing is never listed twice (e.g. one notice from two sources).
        seen: set[tuple] = set()
        needs = [item for item in needs if not ((key := (item["kind"], item.get("referral_id"), item["title"])) in seen or seen.add(key))]
        by_referral: dict[str, dict] = {}
        merged = []
        for item in needs:
            rid = item.get("referral_id")
            if rid and rid in by_referral:
                first = by_referral[rid]  # higher-ranked row for the same referral keeps the action
                first["detail"] = f"{first.get('detail') or ''} · also: {item['title'][:1].lower()}{item['title'][1:]}"
                continue
            if rid:
                by_referral[rid] = item
            merged.append(item)
        needs = merged
        for item in needs:
            item["place"] = "inbox" if item["kind"] in INBOX_KINDS else "home"
        done.sort(key=lambda item: item["at"], reverse=True)
        learned = [{"referral_type": rule.referral_type, "version": rule.version, "confirmed_at": rule.confirmed_at}
                   for rule in sorted(self.rules.list(context.practice_id), key=lambda r: r.confirmed_at or "", reverse=True)[:3]]
        # One status vocabulary: every row about a referral carries the same phase label Patients
        # and Activity show for it (whose move it is, in the same words).
        for item in needs + waiting + prepared:
            summary = summaries.get(item.get("referral_id") or "")
            if summary and summary.get("phase"):
                item["status"] = summary["phase"]["label"]
        for item in prepared:
            item["status"] = "Request to send"  # the row's own action (the referral's other owner is in its detail)
        for item in needs:
            if item.get("duplicate_status"):
                item["status"] = item.pop("duplicate_status")  # the resolver's own task, not the referral's other owner
        # Boards 44-45: every item says when it arrived (the referral's arrival for referral work),
        # whether it is urgent and why, and carries a stable key (Later, Undo).
        for item in needs + prepared:
            summary = summaries.get(item.get("referral_id") or "")
            item.update(urgency[summary["id"]] if summary else {"urgent": False, "urgent_source": None})
            # A scheduling hand-off waits from when it was asked for (or sent back), not from the referral's arrival.
            if item["kind"] not in {"schedule_visit", "visit_returned"}:
                item["arrived_at"] = (summary or {}).get("received_at") or item.get("arrived_at")
            item["key"] = item_key(item)
        # "Later": set aside by this reader for the rest of the practice's day; back on Home tomorrow.
        deferred = self.deferred_keys(context)
        later = [item for item in needs + prepared if item["key"] in deferred]
        needs = [item for item in needs if item["key"] not in deferred]
        prepared = [item for item in prepared if item["key"] not in deferred]
        home_needs = [item for item in needs if item["place"] == "home"]
        return {"briefing": self._briefing(needs, waiting, prepared, done, physician, voice),
                "narrative": self._narrative(home_needs, waiting, prepared, voice), "needs_you": needs,
                "waiting": waiting, "prepared": prepared, "done": done[:12], "since": since, "learned": learned,
                "role": context.role, "later": later, "watch": watch}

    @staticmethod
    def _urgency(summaries: dict) -> dict[str, dict]:
        """Each referral's urgency, as the referral list derived it (urgency.attach_urgency): the
        physician's confirmed "Urgent if" rules or the referring office's own urgent mark."""
        return {rid: {"urgent": bool(summary.get("urgent")), "urgent_source": summary.get("urgent_source")} for rid, summary in summaries.items()}

    # ------------------------------------------------------------------ later

    def _today(self, context: PracticeContext) -> str:
        return local_date(_now(), practice_zone(context.practice)).isoformat()

    def deferred_keys(self, context: PracticeContext) -> set[str]:
        """Keys this reader moved to Later today (the practice's day). Tomorrow they are back on Home."""
        return {row["item_key"] for row in self.store.fetch_all(
            "SELECT item_key FROM pilot_home_deferrals WHERE practice_id = ? AND actor = ? AND deferred_day = ? "
            "AND restored_at IS NULL", (context.practice_id, context.actor, self._today(context)))}

    def defer(self, context: PracticeContext, key: str) -> dict:
        """Later: one of the reader's own Home items, set aside until the practice's next day. Only a key
        Home currently lists for this reader can be deferred (nothing else is stored)."""
        from .practice import PilotError
        from .store import new_id, now_iso

        projection = self.projection(context, record_view=False)
        item = next((row for row in projection["needs_you"] + projection["prepared"] if row["key"] == key), None)
        if item is None:
            if any(row["key"] == key for row in projection["later"]):
                return {"key": key, "later": True}
            raise PilotError("home_item_not_found", "That item isn’t on your Home any more", 404)
        self.store.execute([(
            "INSERT INTO pilot_home_deferrals (id, practice_id, actor, item_key, item_kind, referral_id, deferred_day, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (new_id("defer"), context.practice_id, context.actor, key, item["kind"], item.get("referral_id"),
             self._today(context), now_iso()))],
            [{"event_type": "home_item_deferred", "actor": context.actor, "practice_id": context.practice_id,
              "referral_id": item.get("referral_id"), "metadata": {"kind": item["kind"], "until": "next_practice_day"}}])
        return {"key": key, "later": True}

    def restore(self, context: PracticeContext, key: str) -> dict:
        """Undo Later: the item is back on Home now (the deferral row is kept, marked restored)."""
        from .store import now_iso

        rows = self.store.fetch_all(
            "SELECT id, item_kind, referral_id FROM pilot_home_deferrals WHERE practice_id = ? AND actor = ? AND item_key = ? "
            "AND deferred_day = ? AND restored_at IS NULL", (context.practice_id, context.actor, key, self._today(context)))
        if not rows:
            return {"key": key, "later": False}
        self.store.execute(
            [("UPDATE pilot_home_deferrals SET restored_at = ? WHERE id = ? AND restored_at IS NULL", (now_iso(), row["id"])) for row in rows],
            [{"event_type": "home_item_restored", "actor": context.actor, "practice_id": context.practice_id,
              "referral_id": rows[0]["referral_id"], "metadata": {"kind": rows[0]["item_kind"]}}])
        return {"key": key, "later": False}

    @staticmethod
    def _conflict_for(context: PracticeContext, item: dict) -> str | None:
        """The conflict this physician should see, worded for them: their own correction ("your
        correction"), or -- only when the rule is practice-wide -- another physician's ("Dr. X's
        correction"). Someone else's correction against their own rule isn't shown."""
        name = item["patient_name"]
        for conflict in item.get("conflicts") or []:
            mine = conflict["corrected_by"] == context.actor
            practice_wide = conflict["rule_layer"] == "practice"
            if not mine and not practice_wide:
                continue
            rule = (f"your newer {conflict['referral_type']} rule" if conflict["rule_by"] in {context.actor, None}
                    else f"the newer practice {conflict['referral_type']} rule")
            who = "your correction" if mine else f"{conflict['corrected_by_name'] or 'another physician'}’s correction"
            return f"{name}: {who} differs from {rule}"
        return None

    def _actor_name(self, context: PracticeContext, actor: str) -> str:
        from .attribution import ActorDirectory

        return ActorDirectory(self.store, context.practice_id).describe(actor)["name"]

    def _document_confirmations(self, context: PracticeContext, summaries: dict) -> list[dict]:
        items = []
        for referral_id, summary in summaries.items():
            if summary["status"] not in {"needs_information", "triaged", "ready_for_review"}:
                continue
            proposed = summary.get("evidence_to_confirm") or []
            if proposed:
                items.append({"kind": "confirm_evidence", "rank": 3, "referral_id": referral_id,
                              "path": f"/me/referrals/{referral_id}",
                              "title": f"Confirm what {summary['patient_name']}’s documents show",
                              "detail": f"Possibly found: {', '.join(proposed)}", "action": "Confirm"})
            # The referring office replied with values: received, not yet verified. Staff and
            # physicians both see this -- verifying is intake work, not a physician decision.
            reported = summary.get("reported_to_verify") or []
            if reported:
                items.append({"kind": "verify_sender_information", "rank": 3, "referral_id": referral_id,
                              "path": f"/me/referrals/{referral_id}",
                              "title": f"Verify what the referring office sent for {summary['patient_name']}",
                              "detail": f"Received, not yet verified: {', '.join(reported)}", "action": "Verify"})
        return items

    @staticmethod
    def _narrative(needs: list, waiting: list, prepared: list, voice: Voice) -> dict:
        """Home's one sentence, built only from the Home list (the same rows the page shows):
        how many things need the reader, and the most important one by rank with why. Nothing is
        invented; with nothing to do it says so plainly. Staff read the agent in the third person."""
        agent = "I" if voice.physician else f"{voice.doctor}’s agent"
        others = [item for item in waiting if item["kind"] in {"waiting_sender", "waiting_staff", "waiting_physician"}]
        if not needs:
            tail = (f"{_plural(len(others), 'referral is', 'referrals are')} with someone else; {agent} will say when one comes back to you."
                    if others else "")
            return {"lead": "Nothing needs you right now.", "focus": None, "tail": tail, "count": 0}
        lead = f"{_plural(len(needs), 'thing needs', 'things need')} you today."
        top = needs[0]
        focus = None
        if top.get("referral_id") and top.get("patient_name"):
            why = {
                "ready_for_review": "whose referral is ready for your decision",
                "correction_conflict": "where a correction differs from a newer rule",
                "triage_uncertain": "whose referral has a fit or routing question",
                "triage_review": "whose referral needs checking" if not voice.physician else "whose referral is waiting for your decision",
                "confirm_evidence": "whose documents need confirming",
                "request_missing": "who is missing information nobody has asked for yet",
            }.get(top["kind"], "who needs you")
            focus = {"referral_id": top["referral_id"], "patient_name": top["patient_name"], "path": top["path"],
                     "before": "The most important is ", "after": f", {why}."}
        elif len(needs) >= 1:
            focus = None
            lead += f" First: {top['title'][:1].lower()}{top['title'][1:]}." if not top["title"].endswith(".") else f" First: {top['title']}"
        tail = ""
        if prepared and voice.physician:
            tail = f"I prepared {_plural(len(prepared), 'request', 'requests').lower()} for you to review."
        elif others:
            tail = (f"{_plural(len(others), 'other referral is', 'other referrals are')} with staff or the referring office." if voice.physician
                    else f"{_plural(len(others), 'other referral is', 'other referrals are')} waiting on {voice.doctor} or the referring office.")
        return {"lead": lead, "focus": focus, "tail": tail, "count": len(needs)}

    @staticmethod
    def _briefing(needs: list, waiting: list, prepared: list, done: list, physician: bool, voice: Voice | None = None) -> dict:
        """The lead count and the sentence describing it come from the SAME list: every item in
        "Needs you" is counted in exactly one phrase, so the phrases always add up to the lead."""
        counts: dict[str, int] = {}
        for item in needs:
            counts[item["kind"]] = counts.get(item["kind"], 0) + 1

        def take(*kinds: str) -> int:
            return sum(counts.pop(kind, 0) for kind in kinds)

        parts: list[str] = []
        if take("setup"):
            parts.append("your agent’s setup isn’t finished")
        if n := take("capability_returned"):
            parts.append(f"{_plural(n, 'capability was', 'capabilities were').lower()} returned to shadow after a serious flag")
        if n := take("capability_notice"):
            parts.append(f"{_plural(n, 'change was', 'changes were').lower()} made to what your agent may do")
        if n := take("correction_conflict"):
            parts.append(f"{_plural(n, 'referral has', 'referrals have').lower()} a correction that differs from your newer rule")
        if n := take("ready_for_review"):
            parts.append(f"{_plural(n, 'referral is', 'referrals are').lower()} ready for review")
        if n := take("triage_uncertain"):
            parts.append(f"{_plural(n, 'referral has', 'referrals have').lower()} a routing or fit question")
        if n := take("triage_review"):
            parts.append(f"{_plural(n, 'triaged referral is', 'triaged referrals are').lower()} waiting for your decision"
                         if physician else
                         f"{_plural(n, 'triaged referral needs', 'triaged referrals need').lower()} checking before the physician sees {'it' if n == 1 else 'them'}")
        if n := take("confirm_evidence"):
            parts.append(f"{_plural(n, 'referral needs', 'referrals need').lower()} document evidence confirmed")
        if n := take("request_missing"):
            parts.append(f"{_plural(n, 'referral is', 'referrals are').lower()} missing information nobody has asked for yet")
        if n := take("verify_sender_information"):
            parts.append(f"{_plural(n, 'referral has', 'referrals have').lower()} a reply from the referring office to verify")
        if n := take("notify_office"):
            parts.append(f"{_plural(n, 'referring office needs', 'referring offices need').lower()} telling about a decision")
        if n := take("learning_question", "proposed_learning"):
            parts.append("I noticed something I’d like you to confirm" if n == 1
                         else f"I noticed {_plural(n, 'thing', 'things').lower()} I’d like you to confirm")
        if n := take("readiness_review"):
            parts.append("your agent’s readiness review is available")
        if n := sum(counts.values()):  # anything new is still counted, never dropped
            parts.append(f"{_plural(n, 'other item', 'other items').lower()} below")
        if needs:
            lead = f"{_plural(len(needs), 'thing needs', 'things need')} you today."
            detail = _join(parts)
        else:
            lead, detail = "Nothing needs you right now.", ""
        tail = []
        # Staff read the physician's agent in the third person, never as "I" acting for them.
        agent = "I" if physician or voice is None else f"{voice.doctor}’s agent"
        if prepared:
            tail.append(f"{agent} prepared {_plural(len(prepared), 'information request', 'information requests').lower()} "
                        + ("for your approval." if physician else "for you to review and send."))
        if waiting:
            office = sum(1 for item in waiting if item["kind"] == "waiting_sender")
            if office:
                tail.append(f"{'I’m' if agent == 'I' else agent + ' is'} waiting on missing records for {_plural(office, 'referral', 'referrals').lower()}.")
            with_staff = sum(1 for item in waiting if item["kind"] == "waiting_staff")
            if with_staff:
                tail.append(f"{_plural(with_staff, 'triaged referral is', 'triaged referrals are')} with staff for checking.")
        away = len(done)
        return {"lead": lead, "detail": detail, "tail": " ".join(tail),
                "away": f"{_plural(away, 'update', 'updates')} since you were last here." if away else ""}

