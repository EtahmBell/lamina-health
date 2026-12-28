"""Build one synthetic demo practice through the pilot's own services (the same code the API runs), with
a believable 12-day history: every step runs at its moment in the story (timeshift.seed_clock), so
Activity, readiness and "changed since" read exactly as a real practice's would.

Returns the practice id and its two demo accounts (Lucy and Front desk). Postgres only.
"""

from __future__ import annotations

import secrets
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta

from backend.auth import AuthenticatedUser

from . import content, directory, timeshift

DEMO_USER_PREFIX = "demo-"


@dataclass(frozen=True)
class SeededPractice:
    practice_id: str
    physician_user_id: str
    staff_user_id: str
    npi: str
    slug: str
    referrals: dict[str, str]


def seed_practice(services, *, now: datetime | None = None, home_day: str = "normal") -> SeededPractice:
    """Create and fill a new demo practice. `services` is a PilotServices bound to the demo database.

    `home_day`: "normal" (the default: Lucy's Home lists three things) or "busy" (eleven, two of them urgent;
    see content.HOME_DAYS). Only the DEV launcher (scripts/dev_demo_server.py) ever asks for "busy"."""
    from backend.pilot.models import (
        DispositionInput,
        IntakeReferralInput,
        PracticeRuleInput,
        RequestInformationInput,
        TriageEditInput,
    )
    from backend.pilot.network import NetworkService

    timeshift.install()
    now = now or datetime.now(UTC)
    suffix = secrets.token_hex(6)
    lucy_id, staff_id = f"{DEMO_USER_PREFIX}{suffix}-lucy", f"{DEMO_USER_PREFIX}{suffix}-frontdesk"
    staff_email = f"front-desk-{suffix}@saruhashi-endo.example"
    npi = content.new_lucy_npi()
    slug = f"saruhashi-endocrinology-{suffix}"
    directory.register_lucy(npi)
    store, workflow = services.store, services.store.workflow
    today = (now.astimezone(_zone()) - timedelta(hours=0)).date()
    if home_day not in content.HOME_DAYS:
        raise ValueError(f"home_day must be one of {content.HOME_DAYS}")
    busy = home_day == "busy"
    cases = content.cases(today)
    if busy:
        # Two urgent items, each from an explicit source: the referring office marked Tonjit's referral
        # urgent; Elena's referral names one of Lucy's own "Urgent if" signals (recurrent hypoglycaemia).
        tonjit = cases["tonjit"]
        cases["tonjit"] = replace(tonjit, sender_priority="urgent", packet=content.Packet(
            tonjit.packet.filename, [tonjit.packet.pages[0].replace("Priority: Soon", "Priority: Urgent"), *tonjit.packet.pages[1:]]))
        cases["elena"] = replace(cases["elena"], reason=content.ELENA_BUSY_REASON)
        cases.update(content.busy_cases(today))
    ids: dict[str, str] = {}
    skipped: list[str] = []
    rules: dict[str, object] = {}
    steps: list[tuple[datetime, int, Callable[[], None]]] = []

    def at(days_ago: float, action: Callable[[], None]) -> None:
        steps.append((now - timedelta(days=days_ago), len(steps), action))

    lucy = lambda: services.practice.context(lucy_id)
    staff = lambda: services.practice.context(staff_id)

    # ------------------------------------------------------------------ the practice (12 days ago)
    def found_practice() -> None:
        identity = directory.resolver().lookup(npi)
        outcome, _, scope = workflow.confirm_physician_identity(
            lucy_id, identity.npi, nppes_snapshot=identity.model_dump(mode="json"),
            provider_identity=identity.provider_identity(), nppes_fetched_at=identity.fetched_at,
            verification_method="synthetic_demo_directory")
        if outcome != "confirmed" or not scope:
            raise RuntimeError("could not confirm the synthetic demo identity")
        workflow.decide_pilot_access(scope["id"], "approve", "system:demo", "Synthetic demo practice")
        services.practice.create_practice(lucy_id, dict(content.PRACTICE))
        invitation = services.practice.invite(lucy(), "staff", staff_email, content.STAFF_LABEL)
        services.practice.accept_invitation(staff_id, invitation["token"], staff_email)
        issued = int(datetime.now(UTC).timestamp())
        for user in (lucy_id, staff_id):
            services.accounts.note_mfa(AuthenticatedUser(id=user, aal="aal2", issued_at=issued))
        context = lucy()
        key = _physician_key(services, context)
        for spec in content.RULES:
            body = {k: v for k, v in spec.items() if k != "publish"}
            rule = services.rules.create(context.practice_id, key, PracticeRuleInput(**body), actor=context.actor,
                                         owner_scope_id=context.owner_scope_id)
            rules[spec["referral_type"]] = rule
            if spec.get("publish"):
                services.rules.set_publishable(context.practice_id, rule.id, True, actor=context.actor)
        services.representation.confirm_representation(context)  # the agent starts in shadow mode

    def publish_page() -> None:
        context = lucy()
        services.publication.update_settings(context, slug, {
            "intro": "Saruhashi Endocrinology is a fictional practice in Lamina's synthetic demo. Its agent answers "
                     "from what the practice has published.",
            "how_to_refer": "Fax a referral letter with recent labs to (555) 010-2401. This is a synthetic demo: "
                            "nothing sent here reaches anyone.",
            "hours": "Monday to Friday, 8 am to 5 pm",
            "insurance": "Lamina Demo PPO, Bay Demo HMO (fictional plans)",
            "accepts_public_referrals": True,
        })
        services.publication.publish(context)

    def add_colleagues() -> None:
        network = NetworkService(store, directory.resolver())
        for colleague in content.NETWORK_COLLEAGUES:
            network.add(lucy(), content.CLINICIANS[colleague].npi)

    at(content.SHADOW_DAYS + 0.1, found_practice)
    at(content.SHADOW_DAYS - 1.5, publish_page)
    at(content.SHADOW_DAYS - 1.6, add_colleagues)

    # -------------------------------------------------------------------------------- referrals
    def receive(key: str) -> None:
        case = cases[key]
        body = {"sender": content.sender(case.sender), "patient": {k: v for k, v in case.patient.items() if v},
                "referral_type": case.referral_type, "reason": case.reason,
                "clinical_context": case.clinical_context, "sender_priority": case.sender_priority,
                "submitted_items": [{"key": item, "value": value, "source": case.item_source,
                                     **({"observed_date": (today - timedelta(days=days)).isoformat()} if days is not None else {})}
                                    for item, value, days in case.items]}
        detail = services.intake.create(staff(), IntakeReferralInput(**{k: v for k, v in body.items() if v is not None}))
        ids[key] = detail["referral"]["id"]
        if case.packet:
            services.intake.add_document(staff(), ids[key], content=case.packet.text.encode(), content_type="text/plain",
                                         filename=case.packet.filename)

    def decide(key: str, decision: str, reason: str | None = None, redirect_to: str | None = None) -> Callable[[], None]:
        return lambda: services.intake.dispose(lucy(), ids[key], DispositionInput(
            decision=decision, reason=reason, redirect_to=redirect_to))

    def correct(key: str, **fields) -> Callable[[], None]:
        def run() -> None:
            from backend.pilot.practice import PilotError

            try:
                services.intake.correct(lucy(), ids[key], TriageEditInput(**fields))
            except PilotError as error:
                if error.code != "no_changes":  # the agent already agreed: nothing to correct
                    raise
                skipped.append(key)
        return run

    for key, case in cases.items():
        at(case.received_days_ago, lambda key=key: receive(key))

    # Closed history: what the agent watched in shadow mode (with some disagreements).
    at(10.4, decide("grace", "accept"))
    at(10.3, decide("lena", "accept"))
    at(9.62, correct("daniel", suggested_modality="econsult"))
    at(9.6, decide("daniel", "accept"))
    at(8.7, decide("aisha", "accept", "Graves disease is ours even though it isn't a listed type."))
    at(8.62, correct("walter", suggested_modality="econsult"))
    at(8.6, decide("walter", "accept"))
    at(7.7, decide("esteban", "decline", "Normal MRI; chronic migraine is better served by neurology."))
    at(7.6, lambda: services.intake.mark_office_notified(staff(), ids["esteban"]))
    at(7.4, decide("kim_nguyen", "accept"))
    at(6.52, correct("maya", suggested_modality="in_person"))
    at(6.5, decide("maya", "accept"))
    at(5.6, decide("victor", "accept"))
    at(4.62, correct("omar", suggested_priority="soon"))
    at(4.6, decide("omar", "accept"))
    at(3.7, decide("robert", "accept"))
    at(2.62, correct("ruth", suggested_priority="soon"))
    at(2.6, decide("ruth", "accept"))
    at(1.4, decide("samuel", "accept"))
    # Marcus Chen: declined (cardiology); Front desk hasn't told the referring office yet.
    at(1.3, decide("marcus", "decline", "Recurrent syncope needs a cardiology evaluation first "
                                         "(Dr. Elena Rossi, cardiac electrophysiology)."))

    # Peter Wallace (the first week): Lucy corrected the visit type, Front desk asked his office for the
    # prior DXA (no reply yet), then Lucy changed the rule -- the correction and the rule now disagree.
    # This happens early on purpose: a decision counts toward "where it differed" only when its referral
    # was triaged under the current rules, so the rest of the history comes after the change.
    at(11.5, correct("peter", suggested_modality="in_person"))

    def ask_peter() -> None:
        detail = services.intake.request_information(staff(), ids["peter"], RequestInformationInput(
            items=["Prior DXA report"], note="Could you send his previous DXA report, so we can compare the two scans?"))
        services.missing.approve_and_send(staff(), detail["information_requests"][-1]["id"], "mark_sent")

    at(11.45, ask_peter)

    def loosen_osteoporosis() -> None:
        context = lucy()
        spec = next(s for s in content.RULES if s["referral_type"] == "Osteoporosis")
        body = {k: v for k, v in spec.items() if k != "publish"} | {"modality": content.OSTEOPOROSIS_EITHER}
        services.rules.revise(context.practice_id, rules["Osteoporosis"].id, _physician_key(services, context),
                              PracticeRuleInput(**body), actor=context.actor)
        # Deliberately NOT re-triaged: Home ranks a correction conflict above every ready decision, and the
        # demo opens on Tonjit. The conflict ("Correct it") appears as soon as Peter's referral is
        # re-triaged -- "Re-run triage" on his page, or any new record or document (docs/DEMO_V2.md).

    at(11.25, loosen_osteoporosis)

    # Priya Shah: HbA1c too old; Front desk asked the office; the office replied with part of it.
    def ask_priya() -> None:
        detail = services.intake.request_information(staff(), ids["priya"], RequestInformationInput(
            items=["Recent HbA1c"], note="Her last HbA1c is from eight months ago. Could you send a current one?"))
        request = detail["information_requests"][-1]
        sent = services.missing.approve_and_send(staff(), request["id"], "mark_sent")
        ids["priya_token"] = sent["status_link"].rsplit("/r/", 1)[1]

    at(3.9, ask_priya)
    at(1.1, lambda: services.sender.respond(
        ids["priya_token"], "Updated kidney function attached. The HbA1c was drawn today; we'll send it when it's back.",
        [{"key": "renal_function", "value": "eGFR 72 mL/min/1.73m²", "observed_date": (today - timedelta(days=1)).isoformat()}]))

    # Elena Martinez and Tonjit Askarov: complete, marked ready for Lucy by Front desk. On a normal day Lucy
    # accepted Elena last night; on the busy day she is still waiting (urgent by Lucy's own rule).
    at(0.8, lambda: services.intake.mark_ready(staff(), ids["elena"], "Everything she needs is here.", None))
    if not busy:
        at(0.7, decide("elena", "accept"))
    else:
        for key, case in content.busy_cases(today).items():
            at(case.received_days_ago - 0.05, lambda key=key: services.intake.mark_ready(
                staff(), ids[key], "Complete packet; everything the rule asks for is here.", None))
    at(0.12, lambda: services.intake.mark_ready(staff(), ids["tonjit"], "Complete packet; HbA1c and kidney function are recent.", None))
    # Helen Okafor: the hormone workup is missing; a request is drafted for Front desk to approve.
    at(0.2, lambda: services.intake.request_information(staff(), ids["helen"], RequestInformationInput(
        items=["Hormone workup (metanephrines, 1 mg dexamethasone test)"],
        note="Could you send plasma metanephrines and a 1 mg overnight dexamethasone suppression test?")))
    # Lucy answered the agent's learning questions (one a day; nothing changes on "it depends"), and opened
    # her readiness review once, so neither waits on Home.
    def answer_questions() -> None:
        context = lucy()
        for row in store.fetch_all("SELECT id FROM learning_questions WHERE practice_id = ? AND status = 'pending'",
                                   (context.practice_id,)):
            services.learning.answer(context, row["id"], "depends", "It depends on the patient.", None)

    at(2.4, answer_questions)
    at(2.3, lambda: services.activation.note_review_seen(lucy()))
    # Busy day: a learning proposal waiting for Lucy to confirm (the rule to confirm).
    if busy:
        at(1.0, lambda: services.teaching.propose(lucy(), content.TEACHING))

    for moment, _, action in sorted(steps, key=lambda step: (step[0], step[1])):
        with timeshift.seed_clock(moment):
            action()
    practice_id = services.practice.context(lucy_id).practice_id
    seed_practice.last_skipped = skipped  # type: ignore[attr-defined]  # for the seed tests
    return SeededPractice(practice_id, lucy_id, staff_id, npi, slug, {k: v for k, v in ids.items() if not k.endswith("_token")})


def _physician_key(services, context) -> str:
    scope = services.store.workflow.physician_owner_scope(context.owner_scope_id or "")
    return (scope or {}).get("physician_id") or context.owner_scope_id or "practice"


def _zone():
    from zoneinfo import ZoneInfo

    return ZoneInfo(content.TIME_ZONE)
