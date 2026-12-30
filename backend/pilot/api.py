"""Authenticated pilot API: practice setup/membership, practice rules, and referral intake.

Every route derives the account from the verified Supabase bearer token, then
resolves the account's own practice membership server-side. No route accepts a
user id, practice id, owner-scope id, or role from the client.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.auth import AuthenticatedUser, require_authenticated_user

from .accounts import PROOF_HEADER, AccountService
from .activation import ActivationService
from .activity import ActivityService
from .assistant import AssistantService, history_days
from .documents import MAX_DOCUMENT_BYTES
from .home import HomeService
from .inbox import IntakeInboxService, ReceivedFile
from .intake import IntakeService
from .learning import LearningService
from .messaging import MailSender, mail_sender_from_environment
from .metrics import practice_metrics, weekly_summary
from .missing_info import MissingInformationService, SenderService
from .models import (
    DispositionInput,
    IntakeReferralInput,
    InvitationInput,
    PracticeInput,
    PracticeRuleInput,
    ReasonInput,
    RecordItemInput,
    ReferralTypeInput,
    RequestInformationInput,
    TriageEditInput,
    VerifyItemInput,
)
from .network import NetworkService
from .patients import PatientService
from .practice import PilotError, PracticeContext, PracticeService
from .public_agent import answer_question
from .publication import PublicationService
from .representation import RepresentationService
from .rules import PracticeRules, RuleConflictError, RuleNotFoundError
from .statements import StatementService
from .store import PilotStore, pilot_store_for
from .teaching import TeachingService, is_practice_admin, require_can_edit
from .visits import (
    VisitConfirmInput,
    VisitRequestInput,
    VisitReturnInput,
    VisitService,
    staff_words,
)

router = APIRouter(prefix="/api/me/practice", tags=["pilot-practice"])
internal_router = APIRouter(prefix="/api/internal/pilot-metrics", tags=["pilot-admin"])
# Lamina operators: invitations to set up a new practice, and lost-authenticator recovery.
internal_access_router = APIRouter(prefix="/api/internal/pilot-access", tags=["pilot-admin"])
RequiredUser = Annotated[AuthenticatedUser, Depends(require_authenticated_user)]


@dataclass
class PilotServices:
    store: PilotStore
    practice: PracticeService
    rules: PracticeRules
    intake: IntakeService
    missing: MissingInformationService
    sender: SenderService
    teaching: TeachingService
    learning: LearningService
    publication: PublicationService
    home: HomeService
    assistant: AssistantService
    representation: RepresentationService
    activation: ActivationService
    accounts: AccountService
    inbox: IntakeInboxService | None = None
    patients: PatientService | None = None
    network: NetworkService | None = None
    activity: ActivityService | None = None
    statements: StatementService | None = None
    visits: VisitService | None = None

    @classmethod
    def build(
        cls, store: PilotStore, intake: IntakeService | None = None, mailer: MailSender | None = None,
        teaching_client: object | None = None, assistant_client: object | None = None,
    ) -> PilotServices:
        intake = intake or IntakeService(store)
        rules = PracticeRules(store)
        missing = MissingInformationService(store, intake, mailer or mail_sender_from_environment(store))
        sender = SenderService(store, intake, missing)
        teaching = TeachingService(rules, teaching_client)
        learning = LearningService(store, rules, teaching)
        publication = PublicationService(store, rules)
        representation = RepresentationService(store, rules, teaching, learning)
        intake.representation = representation
        home = HomeService(store, intake, missing, rules, learning, representation)
        assistant = AssistantService(store, intake, missing, rules, teaching, home, assistant_client, representation)
        # Wire the workflow: drafts go through the persistent request entity; every
        # re-triage reconciles open requests; human corrections feed pattern detection.
        intake.request_projection = missing
        intake.after_triage.append(lambda context, referral_id, recommendation:
                                   missing.reconcile(context.practice_id, referral_id, recommendation))
        intake.after_decision.append(learning.on_decision)
        intake.detail_extensions.append(lambda context, referral_id: {
            "information_requests": missing.for_referral(context.practice_id, referral_id),
            "sender_responses": sender.responses(context.practice_id, referral_id),
        })
        # Step 18: capabilities are gated in the backend. The triage hook runs AFTER requests are
        # reconciled, so "nobody has asked yet" is current when auto-drafting decides.
        activation = ActivationService(store, intake, representation, learning)
        intake.after_triage.append(activation.on_triaged)
        intake.detail_extensions.append(activation.agent_items_for_referral)
        learning.capability_gate = activation.learning_enabled
        home.activation = activation
        representation.activation = activation
        # Run 3: the intake pipeline (every channel) and basic patient identity.
        inbox = IntakeInboxService(store, intake, missing)
        home.inbox = inbox
        patients = PatientService(store)
        # The referral page's staff task "Check the records": the same possible-duplicate
        # suggestion Patients and the patient record show (a suggestion; never merged automatically).
        intake.detail_extensions.append(lambda context, referral_id: {
            "possible_duplicate": _referral_duplicate(store, patients, context.practice_id, referral_id)})
        # Referral follow-ups: scheduling hand-offs (the visit request rides on the referral's detail and Home).
        visits = VisitService(store, intake)
        intake.detail_extensions.append(lambda context, referral_id: {
            "visit": visits.view(context, referral_id), "scheduler": staff_words(store, context.practice_id)})
        home.visits = visits
        return cls(store, PracticeService(store), rules, intake, missing, sender, teaching, learning,
                   publication, home, assistant, representation, activation, AccountService(store),
                   inbox, patients, NetworkService(store), ActivityService(store), StatementService(store, rules), visits)


def _referral_duplicate(store: PilotStore, patients: PatientService, practice_id: str, referral_id: str) -> dict | None:
    row = store.fetch_one("SELECT patient_id FROM intake_referrals WHERE id = ? AND practice_id = ?", (referral_id, practice_id))
    patient_id = (row or {}).get("patient_id")
    return patients.possible_duplicates(practice_id).get(patient_id) if patient_id else None


_default: dict[str, PilotServices] = {}


def get_pilot_services() -> PilotServices:
    """Bound to the same workflow database as physician onboarding, so owner scopes,
    claims, and pilot rows always live in one store."""
    from backend.api import physician_onboarding

    store = pilot_store_for(physician_onboarding.onboarding_service.store)
    key = store.key
    if key not in _default or _default[key].store is not store:
        _default[key] = PilotServices.build(store)
    return _default[key]


Services = Annotated[PilotServices, Depends(get_pilot_services)]


def _run(action):
    try:
        return action()
    except PilotError as error:
        raise HTTPException(error.status_code, {"code": error.code, "message": error.message}) from error
    except RuleNotFoundError as error:
        raise HTTPException(404, {"code": "rule_not_found", "message": "Rule not found"}) from error
    except RuleConflictError as error:
        raise HTTPException(409, {"code": "rule_conflict", "message": str(error)}) from error


def require_pilot_session(user: RequiredUser, services: Services) -> AuthenticatedUser:
    """A verified session that hasn't been revoked (sign out everywhere, deactivation, MFA
    reset). Two-step sign-in may still be pending: only status, accepting an invitation, the
    lost-authenticator request and "sign out everywhere" accept such a session."""
    _run(lambda: services.accounts.check_session(user))
    return user


PilotSession = Annotated[AuthenticatedUser, Depends(require_pilot_session)]


def browser_proof(request: Request) -> str | None:
    """A trusted browser's proof (see AccountService.trusted_browser); never trusted on its own."""
    return request.headers.get(PROOF_HEADER) or None


BrowserProof = Annotated[str | None, Depends(browser_proof)]


def require_pilot_user(user: PilotSession, services: Services, proof: BrowserProof) -> AuthenticatedUser:
    """Every other pilot route: the session must have passed MFA (Supabase `aal2`), or come from a
    browser the account trusted within the last 12 hours (with that browser's fresh proof)."""
    _run(lambda: services.accounts.require_mfa(user, proof))
    return user


PilotUser = Annotated[AuthenticatedUser, Depends(require_pilot_user)]


def require_onboarding_user(user: PilotUser, services: Services) -> AuthenticatedUser:
    """Physician onboarding in pilot mode: MFA done, and never a staff account -- a staff member
    can never claim a physician identity."""
    if services.store.has_staff_history(user.id):
        raise HTTPException(403, {"code": "staff_account",
                                  "message": "Staff accounts can't claim a physician identity"})
    return user


def require_practice(user: PilotUser, services: Services) -> PracticeContext:
    """The one guard for every practice-scoped pilot route."""
    return _run(lambda: services.practice.context(user.id))


Practice = Annotated[PracticeContext, Depends(require_practice)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TokenInput(_Strict):
    token: str = Field(min_length=10, max_length=200)


class NoteInput(_Strict):
    note: str | None = Field(default=None, max_length=2000)


# ---------------------------------------------------------------- practice


@router.get("/status")
def practice_status(user: PilotSession, services: Services, proof: BrowserProof) -> dict:
    from backend.api import physician_onboarding

    trusted = None if services.accounts.mfa_verified(user) else services.accounts.trust_view(user, proof)
    verified = services.accounts.mfa_verified(user) or trusted is not None
    if verified:
        services.accounts.note_mfa(user)
        # Before reading onboarding: joining by invitation / an invitation's approval may change it.
        services.practice.complete_pending_access(user.id)
    onboarding = physician_onboarding._run(
        lambda: physician_onboarding.onboarding_service.status(user.id)
    )
    status = _run(lambda: services.practice.status(
        user.id, onboarding, mfa_verified=verified, recovery=services.accounts.recovery_view(user.id)))
    # ux-agent: pilot metrics are operator data. Only a Lamina operator (allow-listed account) is told
    # the page exists; practice users never see it in the menu or anywhere else.
    return {**status, "account": {"email": user.email, "mfa_verified": verified, "trusted_browser": trusted},
            "is_operator": user.id in physician_onboarding.pilot_admin_user_ids()}


class SessionSettingsInput(_Strict):
    idle_timeout_minutes: int = Field(ge=1, le=1440)


@router.put("/security-settings")
def update_security_settings(update: SessionSettingsInput, context: Practice, services: Services) -> dict:
    """Admin: idle sign-out for everyone in the practice (15-60 minutes; audited)."""
    return _run(lambda: services.practice.set_idle_timeout(context, update.idle_timeout_minutes))


class TimeZoneInput(_Strict):
    time_zone: str = Field(min_length=3, max_length=64)


@router.put("/time-zone")
def update_time_zone(update: TimeZoneInput, context: Practice, services: Services) -> dict:
    """Admin: the practice's time zone (dates and "today" are shown in it; audited)."""
    return _run(lambda: services.practice.set_time_zone(context, update.time_zone))


class TrustBrowserInput(_Strict):
    public_key: dict
    proof: str = Field(min_length=20, max_length=2048)


@router.post("/trusted-browser", status_code=201)
def trust_this_browser(payload: TrustBrowserInput, user: PilotSession, services: Services) -> dict:
    """"Trust this computer for 12 hours" (ticked on the sign-in code screen): only right after a real
    TOTP check (`aal2`), never from a session that is itself trusted. Audited."""
    return _run(lambda: services.accounts.trust_browser(user, payload.public_key, payload.proof))


@router.delete("/trusted-browser")
def end_trust_in_this_browser(user: PilotSession, services: Services, proof: BrowserProof) -> dict:
    """Signing out on this browser ends its trust (audited). Without a valid proof nothing changes."""
    return _run(lambda: services.accounts.end_browser_trust(user, proof))


@router.post("/sessions/revoke-all")
def revoke_all_sessions(user: PilotSession, services: Services) -> dict:
    """Sign out everywhere: every session issued up to now is refused from now on."""
    return services.accounts.revoke_all_sessions(user)


class RecoveryInput(_Strict):
    reason: str | None = Field(default=None, max_length=500)


@router.post("/mfa/recovery-request")
def request_mfa_recovery(update: RecoveryInput, user: PilotSession, services: Services) -> dict:
    """Lost authenticator: the member asks the Lamina team (never a practice admin) for a reset."""
    return services.accounts.request_recovery(user, update.reason)


@router.post("", status_code=201)
def create_practice(update: PracticeInput, user: PilotUser, services: Services) -> dict:
    return _run(lambda: services.practice._practice_view(
        services.practice.create_practice(user.id, update.model_dump())
    ))


@router.put("")
def update_practice(update: PracticeInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.practice.update_practice(context, update.model_dump()))


@router.get("/members")
def members(context: Practice, services: Services) -> dict:
    return services.practice.members_view(context)


@router.post("/invitations", status_code=201)
def invite(update: InvitationInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.practice.invite(context, update.role, update.email, update.label))


@router.delete("/invitations/{invitation_id}", status_code=204)
def revoke_invitation(invitation_id: str, context: Practice, services: Services) -> Response:
    _run(lambda: services.practice.revoke_invitation(context, invitation_id))
    return Response(status_code=204)


class AdminInput(_Strict):
    is_admin: bool


@router.put("/members/{member_id}/admin")
def set_member_admin(member_id: str, update: AdminInput, context: Practice, services: Services) -> dict:
    """Grant / revoke practice admin (transfer = grant to someone, then revoke yourself)."""
    return _run(lambda: services.practice.set_admin(context, member_id, update.is_admin))


@router.post("/members/{member_id}/deactivate")
def deactivate_member(member_id: str, context: Practice, services: Services) -> dict:
    """Admin: end a member's access now (their sessions stop working; their history keeps their name)."""
    return _run(lambda: services.practice.deactivate_member(context, member_id))


@router.delete("/members/{member_id}", status_code=204)
def remove_member(member_id: str, context: Practice, services: Services) -> Response:
    _run(lambda: services.practice.deactivate_member(context, member_id))
    return Response(status_code=204)


@router.post("/invitations/preview")
def preview_invitation(update: TokenInput, user: PilotSession, services: Services) -> dict:
    # Signed-in only, so practice names are not enumerable anonymously.
    return _run(lambda: services.practice.preview_invitation(update.token, user.email))


@router.post("/invitations/accept")
def accept_invitation(update: TokenInput, user: PilotSession, services: Services, proof: BrowserProof) -> dict:
    """Accepting comes before two-step sign-in is set up (invite -> accept -> MFA -> first
    sign-in); nothing in the practice opens until MFA is done."""
    _run(lambda: services.practice.accept_invitation(user.id, update.token, user.email))
    return practice_status(user, services, proof)


# ------------------------------------------------------------------- rules


@router.get("/rules")
def list_rules(context: Practice, services: Services, include_history: bool = False) -> list[dict]:
    """Physicians see the practice layer plus their own physician-level statements; staff see
    the practice-level rules relevant to their work (never a physician's private layer)."""
    owner = context.owner_scope_id if context.role == "physician" else None
    return [
        rule.model_dump(mode="json")
        for rule in services.rules.list(context.practice_id, include_history=include_history, owner_scope_id=owner)
    ]


def _physician_key(context: PracticeContext, services: PilotServices) -> str:
    scope = services.store.workflow.physician_owner_scope(context.owner_scope_id or "")
    return (scope or {}).get("physician_id") or context.owner_scope_id or "practice"


def _require_layer_editor(context: PracticeContext, layer: str) -> None:
    # Clinical statements always need a physician; practice-wide ones need an admin physician.
    context.require_physician("change practice rules")
    if layer == "practice" and not context.is_admin:
        raise PilotError("practice_admin_required",
                         "Only an admin physician can change practice-wide rules. "
                         "You can add this as your own statement instead", 403)


def _editable_rule(context: PracticeContext, services: PilotServices, rule_id: str):
    rule = services.rules.get(context.practice_id, rule_id)
    require_can_edit(context, rule)
    return rule


@router.post("/rules", status_code=201)
def create_rule(update: PracticeRuleInput, context: Practice, services: Services) -> dict:
    _run(lambda: _require_layer_editor(context, update.layer))
    return _run(lambda: services.rules.create(
        context.practice_id, _physician_key(context, services), update, actor=context.actor,
        owner_scope_id=context.owner_scope_id,
    ).model_dump(mode="json"))


@router.put("/rules/{rule_id}")
def revise_rule(rule_id: str, update: PracticeRuleInput, context: Practice, services: Services) -> dict:
    _run(lambda: context.require_physician("change practice rules"))
    _run(lambda: _editable_rule(context, services, rule_id))
    return _run(lambda: services.rules.revise(
        context.practice_id, rule_id, _physician_key(context, services), update, actor=context.actor
    ).model_dump(mode="json"))


@router.post("/rules/{rule_id}/retire")
def retire_rule(rule_id: str, context: Practice, services: Services) -> dict:
    _run(lambda: context.require_physician("change practice rules"))
    _run(lambda: _editable_rule(context, services, rule_id))
    return _run(lambda: services.rules.retire(
        context.practice_id, rule_id, actor=context.actor
    ).model_dump(mode="json"))


# ux-agent: Your agent → Rules. Statements grouped by referral type and section; one statement is
# edited or retired at a time, each change a new version of its rule (audited; new triage only).


class StatementRef(_Strict):
    field: str = Field(min_length=1, max_length=40)
    index: int | None = Field(default=None, ge=0, le=100)


class StatementRefines(_Strict):
    field: str = Field(min_length=1, max_length=40)
    text: str = Field(min_length=1, max_length=600)


class StatementEditInput(StatementRef):
    text: str | None = Field(default=None, max_length=600)
    value: str | None = Field(default=None, max_length=40)
    freshness_days: int | None = None
    # None: leave "More specific" as it is; {} clears it; {field, text}: it narrows that statement.
    refines: StatementRefines | dict | None = None


def _can_edit(context: PracticeContext):
    def check(rule) -> bool:
        try:
            require_can_edit(context, rule)
            return True
        except PilotError:
            return False
    return check


@router.get("/agent/rules")
def agent_rules(context: Practice, services: Services) -> dict:
    return _run(lambda: services.statements.view(context, _can_edit(context), services.intake.physician_name(context.practice_id)))


@router.get("/rules/{rule_id}/usage")
def rule_usage(rule_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.statements.usage(context, rule_id))


@router.post("/rules/{rule_id}/statements/edit")
def edit_statement(rule_id: str, update: StatementEditInput, context: Practice, services: Services) -> dict:
    _run(lambda: context.require_physician("change practice rules"))
    rule = _run(lambda: _editable_rule(context, services, rule_id))
    refines = update.refines.model_dump() if isinstance(update.refines, StatementRefines) else update.refines
    return _run(lambda: services.statements.edit(
        context, rule, field=update.field, index=update.index, text=update.text, value=update.value,
        freshness_days=update.freshness_days, refines=refines, physician_key=_physician_key(context, services),
    ).model_dump(mode="json"))


@router.post("/rules/{rule_id}/statements/retire")
def retire_statement(rule_id: str, update: StatementRef, context: Practice, services: Services) -> dict:
    _run(lambda: context.require_physician("change practice rules"))
    rule = _run(lambda: _editable_rule(context, services, rule_id))
    return _run(lambda: services.statements.retire(
        context, rule, field=update.field, index=update.index, physician_key=_physician_key(context, services),
    ).model_dump(mode="json"))


@router.get("/rules/{rule_id}/history")
def rule_history(rule_id: str, context: Practice, services: Services) -> list[dict]:
    def lineage() -> list[dict]:
        rules = services.rules.history(context.practice_id, rule_id)
        # Another physician's private layer is indistinguishable from "not found".
        if any(rule.layer == "physician" and rule.owner_scope_id != context.owner_scope_id for rule in rules):
            raise RuleNotFoundError(rule_id)
        return [rule.model_dump(mode="json") for rule in rules]
    return _run(lineage)


# --------------------------------------------------------------- referrals


@router.get("/referrals")
def list_referrals(context: Practice, services: Services) -> list[dict]:
    return services.intake.list(context)


@router.post("/referrals", status_code=201)
def create_referral(update: IntakeReferralInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.create(context, update))


@router.get("/referrals/{referral_id}")
def referral_detail(referral_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.detail(context, referral_id))


@router.post("/referrals/{referral_id}/documents", status_code=201)
async def upload_document(
    referral_id: str,
    request: Request,
    context: Practice,
    services: Services,
    content_type: Annotated[str, Header()] = "application/octet-stream",
    x_filename: Annotated[str | None, Header()] = None,
) -> dict:
    """Raw-body upload (no multipart dependency). The body is size-capped while read."""
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_DOCUMENT_BYTES:
        raise HTTPException(413, {"code": "document_too_large", "message": "Files must be 15 MB or smaller"})
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_DOCUMENT_BYTES:
            raise HTTPException(413, {"code": "document_too_large", "message": "Files must be 15 MB or smaller"})
        chunks.append(chunk)
    filename = None
    if x_filename:
        from urllib.parse import unquote

        filename = unquote(x_filename)
    return _run(lambda: services.intake.add_document(
        context, referral_id, content=b"".join(chunks), content_type=content_type, filename=filename,
    ))


@router.get("/documents/{document_id}/pages")
def document_pages(document_id: str, context: Practice, services: Services) -> dict:
    """The document's extracted text, page by page, for the in-Lamina packet viewer."""
    return _run(lambda: services.intake.document_pages(context, document_id))


@router.get("/documents/{document_id}/link")
def document_link(document_id: str, context: Practice, services: Services) -> dict:
    """S3: a signed download link that expires in 60 seconds, for a member of this practice only.
    Local storage can't sign: 409 `signed_links_unavailable` (the client streams it instead)."""
    link = _run(lambda: services.intake.document_link(context, document_id))
    if link is None:
        raise HTTPException(409, {"code": "signed_links_unavailable", "message": "Download the document directly"})
    return link


@router.get("/documents/{document_id}")
def download_document(document_id: str, context: Practice, services: Services) -> Response:
    row, content = _run(lambda: services.intake.document_content(context, document_id))
    return Response(
        content=content,
        media_type=row["content_type"],
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(row['filename'])}",
            "Cache-Control": "no-store, private",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


@router.post("/referrals/{referral_id}/triage")
def retriage(referral_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.run_triage(context, referral_id))


@router.post("/referrals/{referral_id}/approve")
def approve(referral_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.approve(context, referral_id))


@router.post("/referrals/{referral_id}/correct")
def correct(referral_id: str, update: TriageEditInput, context: Practice, services: Services) -> dict:
    """Physician corrects fit, priority or visit type before deciding (not a sign-off)."""
    return _run(lambda: services.intake.correct(context, referral_id, update))


@router.post("/referrals/{referral_id}/edit")
def edit(referral_id: str, update: TriageEditInput, context: Practice, services: Services) -> dict:
    """Older name for /correct."""
    return _run(lambda: services.intake.correct(context, referral_id, update))


class ConflictChoiceInput(_Strict):
    field: Literal["fit", "suggested_priority", "suggested_modality"]
    choice: Literal["keep_correction", "apply_rule"]


@router.post("/referrals/{referral_id}/correction-conflicts")
def resolve_correction_conflict(referral_id: str, update: ConflictChoiceInput, context: Practice, services: Services) -> dict:
    """Physician: keep an earlier correction, or apply the newer rule it conflicts with."""
    return _run(lambda: services.intake.resolve_conflict(context, referral_id, update.field, update.choice))


class MarkReadyInput(_Strict):
    note: str | None = Field(default=None, max_length=2000)
    # Required items still missing: staff confirm by naming them back (they're recorded).
    confirm_missing: list[str] | None = Field(default=None, max_length=50)


@router.post("/referrals/{referral_id}/mark-ready")
def mark_ready(referral_id: str, update: MarkReadyInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.mark_ready(context, referral_id, update.note, update.confirm_missing))


@router.post("/referrals/{referral_id}/seen")
def mark_seen(referral_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.mark_seen(context, referral_id))


@router.post("/referrals/{referral_id}/reject")
def reject(referral_id: str, update: ReasonInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.reject(context, referral_id, update.reason))


@router.post("/referrals/{referral_id}/request-information")
def request_information(
    referral_id: str, update: RequestInformationInput, context: Practice, services: Services
) -> dict:
    return _run(lambda: services.intake.request_information(context, referral_id, update))


@router.post("/referrals/{referral_id}/escalate")
def escalate(referral_id: str, update: NoteInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.escalate(context, referral_id, update.note))


@router.post("/referrals/{referral_id}/office-notified")
def office_notified(referral_id: str, context: Practice, services: Services) -> dict:
    """A person told the referring office about the decline / redirect outside Lamina. Records
    who and when; Lamina sends nothing."""
    return _run(lambda: services.intake.mark_office_notified(context, referral_id))


@router.post("/referrals/{referral_id}/items")
def record_item(referral_id: str, update: RecordItemInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.intake.record_item(context, referral_id, update))


@router.post("/referrals/{referral_id}/items/{item_key}/verify")
def verify_item(
    referral_id: str, item_key: str, update: VerifyItemInput, context: Practice, services: Services
) -> dict:
    """A practice member confirms a value the referring office supplied (staff or physician)."""
    return _run(lambda: services.intake.verify_item(context, referral_id, item_key, update.note))


@router.post("/referrals/{referral_id}/referral-type")
def set_referral_type(
    referral_id: str, update: ReferralTypeInput, context: Practice, services: Services
) -> dict:
    """Confirm which of the practice's referral types this is; the submitted wording is kept."""
    return _run(lambda: services.intake.set_referral_type(context, referral_id, update.referral_type))


@router.post("/referrals/{referral_id}/visit")
def request_visit(referral_id: str, update: VisitRequestInput, context: Practice, services: Services) -> dict:
    """The physician asks staff to schedule an accepted referral's visit (a hand-off inside the practice)."""
    _run(lambda: services.visits.request(context, referral_id, update))
    return _run(lambda: services.intake.detail(context, referral_id))


@router.post("/referrals/{referral_id}/visit/confirm")
def confirm_visit(referral_id: str, update: VisitConfirmInput, context: Practice, services: Services) -> dict:
    """Staff (or the physician) record the visit as booked in the practice's EHR, with the final time."""
    _run(lambda: services.visits.confirm(context, referral_id, update))
    return _run(lambda: services.intake.detail(context, referral_id))


@router.post("/referrals/{referral_id}/visit/return")
def return_visit(referral_id: str, update: VisitReturnInput, context: Practice, services: Services) -> dict:
    """Staff send a visit request back to the physician with a note (it can't be booked as asked)."""
    _run(lambda: services.visits.send_back(context, referral_id, update))
    return _run(lambda: services.intake.detail(context, referral_id))


@router.post("/referrals/{referral_id}/disposition")
def disposition(
    referral_id: str, update: DispositionInput, context: Practice, services: Services
) -> dict:
    return _run(lambda: services.intake.dispose(context, referral_id, update))


# ------------------------------------------------------------------ events


@router.get("/events")
def practice_events(
    context: Practice, services: Services, event_type: str | None = None,
    referral_id: str | None = None,
) -> list[dict]:
    """Queryable append-only pilot log for this practice (physician only)."""
    _run(lambda: context.require_physician("view the practice activity log"))
    return [
        {key: event[key] for key in (
            "id", "event_type", "referral_id", "actor", "autonomy", "metadata", "created_at"
        )}
        for event in services.store.events(
            practice_id=context.practice_id, event_type=event_type, referral_id=referral_id
        )
    ]


# ----------------------------------------------------- missing information


class RequestEditInput(_Strict):
    message: str | None = Field(default=None, max_length=6000)
    recipient: str | None = Field(default=None, max_length=200)
    subject: str | None = Field(default=None, max_length=200)


class SendInput(_Strict):
    mode: str = Field(pattern=r"^(send|mark_sent)$")


@router.put("/information-requests/{request_id}")
def edit_information_request(
    request_id: str, update: RequestEditInput, context: Practice, services: Services
) -> dict:
    return _run(lambda: services.missing.edit_draft(
        context, request_id, message=update.message, recipient=update.recipient, subject=update.subject))


@router.post("/information-requests/{request_id}/send")
def send_information_request(
    request_id: str, update: SendInput, context: Practice, services: Services
) -> dict:
    return _run(lambda: services.missing.approve_and_send(context, request_id, update.mode))


@router.post("/information-requests/{request_id}/reissue-link")
def reissue_information_request_link(
    request_id: str, update: SendInput, context: Practice, services: Services
) -> dict:
    return _run(lambda: services.missing.reissue_link(context, request_id, update.mode))


@router.post("/information-requests/{request_id}/cancel")
def cancel_information_request(request_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.missing.cancel(context, request_id))


@router.post("/information-requests/{request_id}/resolve")
def resolve_information_request(request_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.missing.mark_resolved(context, request_id))


# -------------------------------------------------------------------- home


@router.get("/home")
def home(context: Practice, services: Services, record_view: bool = True) -> dict:
    """record_view=false: the same lists for Activity, without recording a Home visit (which moves
    "while you were away") or marking today's learning question as shown."""
    return services.home.projection(context, record_view=record_view)


class HomeItemKey(_Strict):
    # A key Home itself returned (HomeService.item_key); anything Home doesn't list is refused.
    key: str = Field(min_length=1, max_length=600)


@router.post("/home/later")
def home_later(body: HomeItemKey, context: Practice, services: Services) -> dict:
    """Later: one of the reader's own Home items is set aside until the practice's next day."""
    return _run(lambda: services.home.defer(context, body.key))


@router.post("/home/later/undo")
def home_later_undo(body: HomeItemKey, context: Practice, services: Services) -> dict:
    """Undo Later: the item is back on Home now."""
    return _run(lambda: services.home.restore(context, body.key))


@router.get("/home/counts")
def home_counts(context: Practice, services: Services) -> dict:
    """The top bar's numbers, read-only: it neither records a Home view nor marks today's learning
    question as shown. `inbox` = items waiting on the reader in the Activity inbox (communications
    and drafts); `needs_you` = the Home list."""
    projection = services.home.projection(context, record_view=False)
    needs = projection["needs_you"]
    return {"inbox": sum(1 for item in needs if item.get("place") == "inbox") + len(projection["prepared"]),
            "needs_you": sum(1 for item in needs if item.get("place") == "home")}


# --------------------------------------------------------------- assistant


class AssistantInput(_Strict):
    text: str = Field(min_length=1, max_length=2000)
    # Optional page context ("this patient"). Resolved only against the caller's own
    # practice; an id from another practice is simply ignored.
    referral_id: str | None = Field(default=None, max_length=80)
    # UX rehaul: which page the question was asked from ("Looking at: Patients"). A fixed set,
    # validated here; no free text. The patient is never stored -- it comes from the referral.
    page: Literal["home", "patients", "activity", "agent", "network", "patient", "referral", "conversation"] | None = None


@router.get("/assistant")
def assistant_history(context: Practice, services: Services) -> dict:
    """The signed-in user's own conversation in this practice (never another member's)."""
    return {"messages": services.assistant.history(context), "retention_days": history_days(),
            "model_available": services.assistant.model() is not None}


@router.post("/assistant/messages", status_code=201)
def assistant_message(update: AssistantInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.assistant.respond(context, update.text, update.referral_id, page=update.page))


@router.get("/assistant/recent")
def assistant_recent(context: Practice, services: Services) -> dict:
    """Recent conversation subjects for the Home "Continue" rail: the signed-in user's own thread only."""
    return {"recent": services.assistant.recent_subjects(context)}


@router.get("/activity")
def activity_log(context: Practice, services: Services) -> dict:
    """"What I did": recent practice events with who did them and a truthful stage, plus today's
    summary (who did how much; four completed-action counts) in the practice's time zone."""
    return services.activity.page(context)


@router.delete("/assistant/history", status_code=204)
def clear_assistant_history(context: Practice, services: Services) -> Response:
    services.assistant.clear(context)
    return Response(status_code=204)


# ---------------------------------------------------------------- teaching


class TeachInput(_Strict):
    text: str = Field(min_length=3, max_length=2000)


class ClarifyInput(_Strict):
    answer: str = Field(min_length=1, max_length=200)


class ConfirmInput(_Strict):
    edits: PracticeRuleInput | None = None


class AnswerInput(_Strict):
    answer: str = Field(pattern=r"^(yes|edit|depends|ignore)$")
    note: str | None = Field(default=None, max_length=1000)
    edits: PracticeRuleInput | None = None


@router.get("/teach")
def list_proposals(context: Practice, services: Services) -> dict:
    # Today's question is shown to staff too, read-only ("waiting for Dr. X's answer"), so the
    # Train count matches what each reader can see. Only a physician can answer it.
    owner, include_practice = services.learning.audience(context)
    question = services.learning.question_for_today(context.practice_id, mark_shown=False,
                                                    owner_scope_id=owner, include_practice=include_practice)
    return {
        # Practice-wide proposals plus the reader's OWN physician-level ones -- never another
        # physician's -- each saying whether this reader can confirm it.
        "proposals": services.representation.visible_proposals(context),
        "question": question,
        "referral_types": services.rules.referral_types(context.practice_id),
    }


@router.post("/teach", status_code=201)
def teach(update: TeachInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.teaching.propose(context, update.text))


@router.post("/teach/{proposal_id}/clarify")
def clarify(proposal_id: str, update: ClarifyInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.teaching.clarify(context, proposal_id, update.answer))


@router.post("/teach/{proposal_id}/confirm")
def confirm_proposal(proposal_id: str, update: ConfirmInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.teaching.confirm(context, proposal_id, update.edits))


@router.post("/teach/{proposal_id}/reject")
def reject_proposal(proposal_id: str, update: ReasonInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.teaching.reject(context, proposal_id, update.reason))


@router.post("/learning/questions/{question_id}/answer")
def answer_learning_question(
    question_id: str, update: AnswerInput, context: Practice, services: Services
) -> dict:
    return _run(lambda: services.learning.answer(context, question_id, update.answer, update.note, update.edits))


# ---------------------------------------------------- representation (Step 17)


class IdentityInput(_Strict):
    specialty: str | None = Field(default=None, max_length=200)
    subspecialty: str | None = Field(default=None, max_length=200)
    locations: list[str] = Field(default_factory=list, max_length=10)
    clinical_interests: list[str] = Field(default_factory=list, max_length=10)
    sources: dict[str, str] = Field(default_factory=dict)


class ScopeTypeInput(_Strict):
    referral_type: str = Field(min_length=1, max_length=120)
    aliases: list[str] = Field(default_factory=list, max_length=10)
    policy: str = Field(pattern=r"^(accept|out_of_scope|case_by_case|unknown)$")
    # A starter suggestion (name only); honoured only for names on the approved starter list.
    suggested: bool = False


class ScopeInput(_Strict):
    types: list[ScopeTypeInput] = Field(default_factory=list, max_length=40)


class SetupItemInput(_Strict):
    label: str = Field(min_length=1, max_length=120)
    freshness_days: int | None = Field(default=None, ge=1, le=3650)


class RequirementsInput(_Strict):
    referral_type: str = Field(min_length=1, max_length=120)
    text: str | None = Field(default=None, max_length=2000)
    required: list[SetupItemInput] = Field(default_factory=list, max_length=30)
    helpful: list[SetupItemInput] = Field(default_factory=list, max_length=30)
    urgent_signals: list[str] = Field(default_factory=list, max_length=20)
    modality: str | None = Field(default=None, pattern=r"^(in_person|econsult|either|unspecified)$")
    nothing_required: bool = False
    no_urgency_signals: bool = False


class DelegationAnswer(_Strict):
    handled_by: str = Field(pattern=r"^(physician|staff|agent_prepares)$")
    autonomy: str = Field(pattern=r"^(off|observe|prepare_drafts|ask_before_acting)$")


class DelegationInput(_Strict):
    answers: dict[str, DelegationAnswer] = Field(default_factory=dict)


class PracticeSettingsInput(_Strict):
    allow_physician_loosening: bool


# ------------------------------------------------- Step 18: readiness review & activation


class CapabilityStateInput(_Strict):
    state: Literal["off", "shadow", "active"]
    confirm: bool = False
    excluded_types: list[str] = Field(default_factory=list, max_length=100)
    frequency: Literal["daily", "weekly"] | None = None


class CapabilityLimitInput(_Strict):
    max_state: Literal["off", "shadow", "active"]


class FlagInput(_Strict):
    serious: bool = False
    note: str | None = Field(default=None, max_length=1000)


@router.get("/activation")
def activation_review(context: Practice, services: Services) -> dict:
    """Physicians: the readiness review for their own agent. Staff: read-only capability view. A physician
    opening it counts as having seen it: Home stops offering "readiness review is available"."""
    review = _run(lambda: services.activation.review(context))
    services.activation.note_review_seen(context)
    return review


@router.get("/agent/differences")
def agent_differences(context: Practice, services: Services) -> dict:
    """Your agent → Overview (physician): the last 20 decisions under the current rules, matched or
    differed, with the differences grouped by what differed."""
    return _run(lambda: services.activation.differences(context))


class DismissDifferenceInput(_Strict):
    signature: str = Field(min_length=1, max_length=200)


@router.post("/agent/differences/dismiss")
def dismiss_agent_difference(update: DismissDifferenceInput, context: Practice, services: Services) -> dict:
    """"No, these were one-offs": recorded, so the same pattern isn't asked about again in this window."""
    return _run(lambda: services.activation.dismiss_difference(context, update.signature))


@router.put("/activation/capabilities/{capability}")
def activation_set(capability: str, update: CapabilityStateInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.activation.set_state(
        context, capability, update.state, confirm=update.confirm, excluded_types=update.excluded_types,
        frequency=update.frequency))


@router.post("/activation/pause-all")
def activation_pause_all(context: Practice, services: Services) -> dict:
    return _run(lambda: services.activation.pause_all(context))


@router.put("/activation/limits/{capability}")
def activation_limit(capability: str, update: CapabilityLimitInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.activation.set_limit(context, capability, update.max_state))


@router.post("/activation/items/{item_id}/flag")
def activation_flag(item_id: str, update: FlagInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.activation.flag(context, item_id, update.serious, update.note))


class ResolveFlagInput(_Strict):
    note: str = Field(min_length=1, max_length=1000)


@router.post("/activation/flags/{flag_id}/resolve")
def activation_resolve_flag(flag_id: str, update: ResolveFlagInput, context: Practice, services: Services) -> dict:
    """Resolving a flag always takes a note (what the physician found)."""
    return _run(lambda: services.activation.resolve_flag(context, flag_id, update.note))


@router.post("/activation/notices/{event_id}/acknowledge")
def activation_acknowledge_notice(event_id: str, context: Practice, services: Services) -> dict:
    """Physician: "got it" on a change they didn't make (repeated flags, a lowered practice limit)."""
    return _run(lambda: services.activation.acknowledge_notice(context, event_id))


@router.get("/representation")
def representation_view(context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.view(context))


@router.get("/representation/summary")
def representation_summary(context: Practice, services: Services) -> dict:
    """The single source for learned-this-week, pending-learning, and question counts."""
    return _run(lambda: services.representation.learning_summary(context))


@router.get("/representation/versions")
def representation_versions(context: Practice, services: Services) -> list[dict]:
    return _run(lambda: services.representation.versions(context))


@router.get("/representation/linkage")
def representation_linkage(context: Practice, services: Services) -> list[dict]:
    return _run(lambda: services.representation.linkage(context))


@router.get("/representation/setup")
def setup_view(context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.setup_view(context))


@router.put("/representation/setup/identity")
def setup_identity(update: IdentityInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.save_identity(context, update.model_dump()))


@router.post("/representation/setup/scope")
def setup_scope(update: ScopeInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.save_scope(context, [item.model_dump() for item in update.types]))


@router.post("/representation/setup/requirements")
def setup_requirements(update: RequirementsInput, context: Practice, services: Services) -> dict:
    payload = update.model_dump(exclude={"referral_type"})
    return _run(lambda: services.representation.save_requirements(context, update.referral_type, payload))


@router.put("/representation/setup/delegation")
def setup_delegation(update: DelegationInput, context: Practice, services: Services) -> dict:
    answers = {task: answer.model_dump() for task, answer in update.answers.items()}
    return _run(lambda: services.representation.save_delegation(context, answers))


@router.post("/representation/setup/{stage}/finish")
def setup_finish(stage: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.finish_stage(context, stage))


@router.post("/representation/setup/{stage}/skip")
def setup_skip(stage: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.skip_stage(context, stage))


@router.post("/representation/confirm")
def representation_confirm(context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.confirm_representation(context))


@router.post("/representation/proposals/{proposal_id}/leave-unknown")
def representation_leave_unknown(proposal_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.representation.leave_unknown(context, proposal_id))


@router.put("/representation/practice-settings")
def representation_practice_settings(update: PracticeSettingsInput, context: Practice, services: Services) -> dict:
    def apply() -> dict:
        if not is_practice_admin(context):
            raise PilotError("practice_admin_required", "Only the practice admin can change this", 403)
        services.store.execute(
            [("UPDATE practices SET allow_physician_loosening = ? WHERE id = ?",
              (1 if update.allow_physician_loosening else 0, context.practice_id))],
            [{"event_type": "practice_setting_changed", "actor": context.actor, "practice_id": context.practice_id,
              "metadata": {"allow_physician_loosening": update.allow_physician_loosening}}],
        )
        return {"allow_physician_loosening": update.allow_physician_loosening}
    return _run(apply)


# ---------------------------------------------------------- public profile


class PublicSettingsInput(_Strict):
    slug: str | None = Field(default=None, max_length=60)
    intro: str | None = Field(default=None, max_length=600)
    insurance: str | None = Field(default=None, max_length=800)
    how_to_refer: str | None = Field(default=None, max_length=800)
    hours: str | None = Field(default=None, max_length=300)
    locations: list[str] | None = Field(default=None, max_length=5)
    show_physicians: bool | None = None
    accepts_public_referrals: bool | None = None


class PublishableInput(_Strict):
    publishable: bool


@router.get("/public-profile")
def public_profile_preview(context: Practice, services: Services) -> dict:
    return _run(lambda: services.publication.preview(context))


@router.put("/public-profile")
def public_profile_settings(update: PublicSettingsInput, context: Practice, services: Services) -> dict:
    settings = update.model_dump(exclude_none=True, exclude={"slug"})
    return _run(lambda: services.publication.update_settings(context, update.slug, settings))


class PreviewAskInput(_Strict):
    question: str = Field(min_length=2, max_length=500)


@router.post("/public-profile/ask")
def public_profile_ask(update: PreviewAskInput, context: Practice, services: Services) -> dict:
    """Your agent → Public agent: "Talk to it as a referring office". The SAME answer function the
    public page uses, over the snapshot Publish would make right now (the strict allow-list of
    published fields: never urgency signals, "always comes to you" rules, unconfirmed statements,
    or anything about patients). Nothing is stored; the question is not logged."""
    def ask() -> dict:
        snapshot = services.publication.build_snapshot(context)
        answer = answer_question(snapshot, update.question)
        return {"answer": answer["answer"], "category": answer["category"], "in_scope": answer["in_scope"],
                "suggest_referral": bool(answer.get("suggest_referral")), "fit": answer.get("fit"),
                "disclaimer": "Answers come only from this practice’s published referral information. Not medical advice."}
    return _run(ask)


@router.post("/public-profile/publish")
def public_profile_publish(context: Practice, services: Services) -> dict:
    return _run(lambda: services.publication.publish(context))


@router.post("/public-profile/unpublish")
def public_profile_unpublish(context: Practice, services: Services) -> dict:
    return _run(lambda: services.publication.unpublish(context))


@router.put("/rules/{rule_id}/publishable")
def rule_publishable(rule_id: str, update: PublishableInput, context: Practice, services: Services) -> dict:
    _run(lambda: context.require_physician("change what is published"))
    return _run(lambda: services.rules.set_publishable(
        context.practice_id, rule_id, update.publishable, actor=context.actor).model_dump(mode="json"))


# ----------------------------------------------------------------- metrics


@router.get("/metrics")
def metrics(context: Practice, services: Services) -> dict:
    """Operator data (ux-agent): a Lamina operator who is also signed in to this practice. Everyone
    else gets the same non-disclosing 404 as the internal operator routes."""
    from backend.api.physician_onboarding import pilot_admin_user_ids

    if context.user_id not in pilot_admin_user_ids():
        raise HTTPException(404, "Not Found")
    _run(lambda: context.require_physician("view pilot metrics"))
    return {"all_time": practice_metrics(services.store, context.practice_id),
            "weekly": weekly_summary(services.store, context.practice_id)}


def _require_admin(user: PilotUser) -> AuthenticatedUser:
    """Lamina operators (allow-listed accounts) -- with MFA like everyone else."""
    from backend.api.physician_onboarding import pilot_admin_user_ids

    if user.id not in pilot_admin_user_ids():
        raise HTTPException(404, "Not Found")
    return user


Operator = Annotated[AuthenticatedUser, Depends(_require_admin)]


class AccessInvitationInput(_Strict):
    email: str = Field(min_length=3, max_length=254)
    npi: str = Field(min_length=10, max_length=20)
    note: str | None = Field(default=None, max_length=300)


@internal_access_router.get("/invitations")
def operator_access_invitations(operator: Operator, services: Services) -> list[dict]:
    del operator
    return services.accounts.access_invitations()


@internal_access_router.post("/invitations", status_code=201)
def operator_create_access_invitation(update: AccessInvitationInput, operator: Operator, services: Services) -> dict:
    """Invite one physician (email + NPI) to set up a new practice. The token is returned once."""
    return _run(lambda: services.accounts.create_access_invitation(operator, update.email, update.npi, update.note))


@internal_access_router.delete("/invitations/{invitation_id}", status_code=204)
def operator_revoke_access_invitation(invitation_id: str, operator: Operator, services: Services) -> Response:
    _run(lambda: services.accounts.revoke_access_invitation(operator, invitation_id))
    return Response(status_code=204)


@internal_access_router.get("/mfa-recovery")
def operator_recovery_queue(operator: Operator, services: Services) -> list[dict]:
    del operator
    return services.accounts.recovery_queue()


class RecoveryDecisionInput(_Strict):
    note: str = Field(min_length=1, max_length=500)


@internal_access_router.post("/mfa-recovery/{request_id}/{decision}")
def operator_decide_recovery(request_id: str, decision: Literal["complete", "decline"], update: RecoveryDecisionInput,
                             operator: Operator, services: Services) -> dict:
    return _run(lambda: services.accounts.decide_recovery(operator, request_id, decision, update.note))


@internal_router.get("")
def internal_metrics(
    admin: Annotated[AuthenticatedUser, Depends(_require_admin)], services: Services
) -> list[dict]:
    del admin
    return [
        {"practice_id": practice["id"], "practice_name": practice["name"],
         "weekly": weekly_summary(services.store, practice["id"]),
         "all_time": practice_metrics(services.store, practice["id"])}
        for practice in services.store.fetch_all("SELECT id, name FROM practices ORDER BY created_at")
    ]


# ------------------------------------------------------------------ intake pipeline (run 3)

MAX_UPLOAD_FILES = 20


async def _read_capped(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_DOCUMENT_BYTES:
        raise HTTPException(413, {"code": "document_too_large", "message": "Files must be 15 MB or smaller"})
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_DOCUMENT_BYTES:
            raise HTTPException(413, {"code": "document_too_large", "message": "Files must be 15 MB or smaller"})
        chunks.append(chunk)
    return b"".join(chunks)


def _uploaded(content: bytes, content_type: str, x_filename: str | None) -> ReceivedFile:
    from urllib.parse import unquote

    return ReceivedFile(unquote(x_filename) if x_filename else None, content_type, content)


def _upload_rate(context: PracticeContext) -> None:
    from .public_api import limiter

    limiter.check(f"intake_upload:{context.practice_id}:{context.user_id}", 120, 600)


@router.get("/intake/items")
def intake_items(context: Practice, services: Services, view: str = "open") -> list[dict]:
    """The Intake inbox: received documents by channel, with proposals and suggestions."""
    return _run(lambda: services.inbox.list(context, view))


@router.post("/intake/items", status_code=201)
async def intake_upload(
    request: Request, context: Practice, services: Services,
    content_type: Annotated[str, Header()] = "application/octet-stream",
    x_filename: Annotated[str | None, Header()] = None,
) -> dict:
    """Manual upload (staff drag in a PDF/TIFF/PNG/JPG): a new intake item. More files for the
    same referral go to /intake/items/{id}/files."""
    _upload_rate(context)
    content = await _read_capped(request)
    item_id = _run(lambda: services.inbox.receive(context.practice_id, channel="upload", actor=context.actor,
                                                  files=[_uploaded(content, content_type, x_filename)]))
    return _run(lambda: services.inbox.detail(context, item_id))


@router.post("/intake/items/{item_id}/files", status_code=201)
async def intake_add_file(
    item_id: str, request: Request, context: Practice, services: Services,
    content_type: Annotated[str, Header()] = "application/octet-stream",
    x_filename: Annotated[str | None, Header()] = None,
) -> dict:
    _upload_rate(context)
    content = await _read_capped(request)
    return _run(lambda: services.inbox.add_files(context, item_id, [_uploaded(content, content_type, x_filename)]))


@router.get("/intake/items/{item_id}")
def intake_item(item_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.inbox.detail(context, item_id))


@router.get("/intake/documents/{document_id}")
def intake_document(document_id: str, context: Practice, services: Services) -> Response:
    """The received file, for the side-by-side preview (inline, sandboxed, never cached)."""
    row, content = _run(lambda: services.inbox.document_content(context, document_id))
    return Response(content=content, media_type=row["content_type"], headers={
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(row['filename'])}",
        "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; sandbox",
    })


class IntakeCreateReferralInput(_Strict):
    referral: IntakeReferralInput
    # An existing patient record staff confirmed; omitted = a new record (never matched automatically).
    patient_id: str | None = Field(default=None, max_length=100)


@router.post("/intake/items/{item_id}/create-referral", status_code=201)
def intake_create_referral(item_id: str, update: IntakeCreateReferralInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.inbox.create_referral(context, item_id, update.referral, update.patient_id))


class IntakeAttachInput(_Strict):
    referral_id: str = Field(min_length=1, max_length=100)


@router.post("/intake/items/{item_id}/attach")
def intake_attach(item_id: str, update: IntakeAttachInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.inbox.attach(context, item_id, update.referral_id))


class IntakeReplyInput(_Strict):
    request_id: str = Field(min_length=1, max_length=100)


@router.post("/intake/items/{item_id}/reply")
def intake_reply(item_id: str, update: IntakeReplyInput, context: Practice, services: Services) -> dict:
    """Staff confirmed this fax/email answers an open information request; it goes to Verify."""
    return _run(lambda: services.inbox.reply_to_request(context, item_id, update.request_id))


class IntakeSplitInput(_Strict):
    ranges: list[tuple[int, int]] = Field(min_length=2, max_length=50)


@router.post("/intake/items/{item_id}/split")
def intake_split(item_id: str, update: IntakeSplitInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.inbox.split(context, item_id, update.ranges))


class IntakeDismissInput(_Strict):
    reason: str = Field(min_length=1, max_length=40)
    note: str | None = Field(default=None, max_length=500)


@router.post("/intake/items/{item_id}/dismiss")
def intake_dismiss(item_id: str, update: IntakeDismissInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.inbox.dismiss(context, item_id, update.reason, update.note))


@router.post("/intake/items/{item_id}/restore")
def intake_restore(item_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.inbox.restore(context, item_id))


@router.get("/intake/addresses")
def intake_addresses(context: Practice, services: Services) -> list[dict]:
    return _run(lambda: services.inbox.addresses(context))


class IntakeAddressInput(_Strict):
    channel: Literal["fax", "email"]
    address: str | None = Field(default=None, max_length=40)  # the fax number; email addresses are generated


@router.post("/intake/addresses", status_code=201)
def intake_add_address(update: IntakeAddressInput, context: Practice, services: Services) -> list[dict]:
    from backend.config import environment

    provider = environment.get(f"LAMINA_{update.channel.upper()}_PROVIDER", "").strip().casefold() or "unconfigured"
    return _run(lambda: services.inbox.add_address(context, update.channel, update.address, provider))


# ---------------------------------------------------------------------- patients (run 3)


@router.get("/patients/{patient_id}")
def patient_detail(patient_id: str, context: Practice, services: Services) -> dict:
    def read() -> dict:
        detail = services.patients.detail(context, patient_id)
        # One status vocabulary: each referral carries the label and next step Patients shows this reader.
        summaries = {item["id"]: item for item in services.intake.list(context)}
        for referral in detail["referrals"]:
            summary = summaries.get(referral["id"]) or {}
            referral["phase"] = summary.get("phase")
            referral["next_step_now"] = (summary.get("standing") or {}).get("next_step_now")
            # Urgency by the same two explicit sources as Patients (backend/pilot/urgency.py): its chips.
            referral["urgent"] = bool(summary.get("urgent"))
            referral["urgent_source"] = summary.get("urgent_source")
        return detail
    return _run(read)


class PatientMergeInput(_Strict):
    into_patient_id: str = Field(min_length=1, max_length=100)
    reason: str | None = Field(default=None, max_length=500)


@router.post("/patients/{patient_id}/merge")
def patient_merge(patient_id: str, update: PatientMergeInput, context: Practice, services: Services) -> dict:
    """A person confirmed two records are the same patient: this one merges INTO the other."""
    return _run(lambda: services.patients.merge(context, update.into_patient_id, patient_id, update.reason))


class PatientUnmergeInput(_Strict):
    reason: str | None = Field(default=None, max_length=500)


@router.post("/patient-merges/{merge_id}/undo")
def patient_unmerge(merge_id: str, update: PatientUnmergeInput, context: Practice, services: Services) -> dict:
    return _run(lambda: services.patients.unmerge(context, merge_id, update.reason))


# ----------------------------------------------------------------------- network (run 5)


@router.get("/network")
def network(context: Practice, services: Services) -> dict:
    """The practice's colleague directory: added colleagues and referring clinicians, by specialty."""
    return _run(lambda: services.network.view(context))


class ColleagueInput(_Strict):
    npi: str = Field(min_length=10, max_length=10, pattern=r"^\d{10}$")


@router.post("/network/colleagues", status_code=201)
def add_colleague(update: ColleagueInput, context: Practice, services: Services) -> dict:
    from .public_api import limiter

    limiter.check(f"colleague_lookup:{context.practice_id}:{context.user_id}", 30, 600)
    return _run(lambda: services.network.add(context, update.npi))


@router.delete("/network/colleagues/{colleague_id}")
def remove_colleague(colleague_id: str, context: Practice, services: Services) -> dict:
    return _run(lambda: services.network.remove(context, colleague_id))
