import { ApiError, apiBaseUrl, apiRequest as baseApiRequest, extraRequestHeaders, parseErrorDetail, type NppesIdentity, type OnboardingStatus } from './api.ts'
import { getAccessToken } from './authClient.ts'
import { notifyPilotDataChanged } from './pilotSync.ts'

/** Client for the real, authenticated practice pilot (`/api/me/practice/*`).
 * The client never sends a user id, practice id, owner scope, or role: the backend
 * derives all of them from the verified Supabase token. */

/** Every successful pilot WRITE tells the app its server state changed, so each view
 * re-reads from the backend (see pilotSync.ts). Reads never notify. */
async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const result = await baseApiRequest<T>(path, init)
  if (init?.method && init.method.toUpperCase() !== 'GET') notifyPilotDataChanged()
  return result
}

const json = (body: unknown): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

/* --------------------------------------------------------------- onboarding */

export type NameSearchResult = { identity: NppesIdentity; claim_available: boolean }
export const searchPhysicianByName = (name: string, location = '') =>
  apiRequest<{ results: NameSearchResult[]; result_count: number; truncated: boolean }>(
    '/api/me/onboarding/npi/search', json({ name, location }),
  )

/* ----------------------------------------------------------------- practice */

export type PracticeRole = 'physician' | 'staff'
/** Server-derived routing. `mfa`: two-step sign-in isn't done for this session (nothing about the
 * practice is shown); `access_ended`: an admin deactivated this account's membership. */
export type PilotNextStep = 'mfa' | 'physician_onboarding' | 'practice_setup' | 'pilot_pending' | 'practice_pending' | 'workspace' | 'access_ended' | 'unavailable'
export type Practice = {
  id: string; name: string; specialty: string | null; website: string | null; address: string | null
  phone: string | null; contact_email: string | null; status: 'active' | 'archived'; created_at: string
  /** Run 2: idle sign-out for the practice, in minutes (15-60; an admin sets it). */
  idle_timeout_minutes?: number
  /** The practice's time zone (IANA name): dates and "today" are shown in it. */
  time_zone?: string
}
export type PracticeFields = Pick<Practice, 'name' | 'specialty' | 'website' | 'address' | 'phone' | 'contact_email'>
export type PilotStatus = {
  next_step: PilotNextStep
  role: PracticeRole | null
  /** Practice admin: membership and practice settings (not clinical authority). */
  is_admin?: boolean
  /** Whose agent this is ("Dr. X"); lets staff copy name the physician. */
  physician_name?: string | null
  practice: Practice | null
  physician_onboarding: OnboardingStatus
  practice_defaults: (Partial<PracticeFields> & { source: string }) | null
  /** A physician invited to join a practice: they confirm their own NPI identity first. */
  invitation?: { practice_name: string; role: PracticeRole } | null
  access_ended?: { practice_name: string | null; at: string } | null
  /** The latest lost-authenticator request, if any (only the Lamina team can complete it). */
  mfa_recovery?: { status: 'open' | 'completed' | 'declined'; created_at: string; decided_at: string | null } | null
  /** `trusted_browser`: this browser is trusted until then (no code needed at sign-in on it). */
  account?: { email: string | null; mfa_verified: boolean; trusted_browser?: { expires_at: string } | null }
  /** ux-agent: a Lamina operator (allow-listed). Only operators are told the pilot metrics page exists. */
  is_operator?: boolean
}
export type PracticeMember = { id: string; role: PracticeRole; label: string | null; is_you: boolean; is_admin?: boolean; joined_at: string; can_deactivate?: boolean }
export type PracticeInvitation = {
  id: string; role: PracticeRole; email: string | null; label: string | null; state: 'pending' | 'accepted' | 'revoked' | 'expired'
  created_at: string; expires_at: string; invited_by_name?: string | null
}
export type MembersView = { members: PracticeMember[]; invitations: PracticeInvitation[]; can_manage?: boolean }
export type InvitationPreview = {
  kind: 'practice' | 'new_practice'; practice_name: string | null; practice_specialty: string | null
  role: PracticeRole; expires_at: string; email_matches: boolean
}

export const getPilotStatus = () => apiRequest<PilotStatus>('/api/me/practice/status')
export const createPractice = (fields: PracticeFields) => apiRequest<Practice>('/api/me/practice', json(fields))
export const updatePractice = (fields: PracticeFields) => apiRequest<Practice>('/api/me/practice', { ...json(fields), method: 'PUT' })
export const getPracticeMembers = () => apiRequest<MembersView>('/api/me/practice/members')
/** Admin: invite a staff member or another physician by email. The token comes back once. */
export const inviteMember = (role: PracticeRole, email: string, label: string) =>
  apiRequest<{ id: string; token: string; expires_at: string; email: string; role: PracticeRole; label: string | null }>('/api/me/practice/invitations', json({ role, email, label: label || null }))
export const revokeInvitation = (id: string) => apiRequest<void>(`/api/me/practice/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const setMemberAdmin = (id: string, isAdmin: boolean) => apiRequest<MembersView>(`/api/me/practice/members/${encodeURIComponent(id)}/admin`, { ...json({ is_admin: isAdmin }), method: 'PUT' })
/** Admin: end a member's access now (recorded; their past work keeps their name). */
export const deactivateMember = (id: string) => apiRequest<MembersView>(`/api/me/practice/members/${encodeURIComponent(id)}/deactivate`, json({}))
export const previewInvitation = (token: string) => apiRequest<InvitationPreview>('/api/me/practice/invitations/preview', json({ token }))
export const acceptInvitation = (token: string) => apiRequest<PilotStatus>('/api/me/practice/invitations/accept', json({ token }))
/** Sign out everywhere: the server refuses every session issued up to now. */
/** Admin: idle sign-out for everyone in the practice (15-60 minutes; audited). */
export const updateTimeZone = (timeZone: string) => apiRequest<Practice>('/api/me/practice/time-zone', { ...json({ time_zone: timeZone }), method: 'PUT' })
export const updateIdleTimeout = (minutes: number) => apiRequest<Practice>('/api/me/practice/security-settings', { ...json({ idle_timeout_minutes: minutes }), method: 'PUT' })
/** The practice's received-document addresses: its referral fax number and intake email (admins add them). */
export type IntakeAddress = { id: string; channel: 'fax' | 'email'; address: string; provider: string; created_at: string }
export const getIntakeAddresses = () => apiRequest<IntakeAddress[]>('/api/me/practice/intake/addresses')
export const addIntakeAddress = (channel: 'fax' | 'email', address?: string) => apiRequest<IntakeAddress[]>('/api/me/practice/intake/addresses', json({ channel, address: address ?? null }))
/** "Trust this computer for 12 hours": only right after a real code check. The private key never leaves the browser. */
export const trustBrowser = (publicKey: JsonWebKey, proof: string) =>
  baseApiRequest<{ id: string; expires_at: string }>('/api/me/practice/trusted-browser', json({ public_key: publicKey, proof }))
/** Signing out on a trusted browser ends its trust (the request carries this browser's proof). */
export const endBrowserTrustRequest = () => baseApiRequest<{ ended: boolean }>('/api/me/practice/trusted-browser', { method: 'DELETE' })
export const revokeAllSessions = () => apiRequest<{ revoked_at: string }>('/api/me/practice/sessions/revoke-all', json({}))
/** Lost authenticator: ask the Lamina team (never a practice admin) to reset two-step sign-in. */
export const requestMfaRecovery = (reason: string) => apiRequest<{ status: string; created_at: string }>('/api/me/practice/mfa/recovery-request', json({ reason: reason || null }))

/* -------------------------------------------------------------------- rules */

export type RuleRequirement = { key: string; label: string; required: boolean; freshness_days: number | null }
export type Modality = 'in_person' | 'econsult' | 'either' | 'unspecified'
export type PracticeRuleInput = {
  referral_type: string; good_fit: string[]; outside_scope: string[]
  required: RuleRequirement[]; helpful: RuleRequirement[]; urgent_signals: string[]
  modality: Modality; note: string | null; publishable: boolean
  /** Physician-controlled other names for this referral type. */
  aliases?: string[]
  scope_policy?: 'accept' | 'out_of_scope' | 'case_by_case' | null
  preferences?: string[]; exceptions?: string[]; judgment?: string[]; make_optional?: string[]; answered_topics?: string[]
  layer?: 'practice' | 'physician'
}
export type PracticeRule = {
  id: string; referral_type: string; version: number; supersedes_id: string | null
  operational_status: 'inferred' | 'inferred_active' | 'confirmed' | 'superseded' | 'rejected'
  physician_confirmed: boolean; confidence: number | null; source: string; publishable: boolean
  created_at: string; confirmed_at: string | null
  content: {
    good_fit: string[]; redirect: string[]; required: RuleRequirement[]; helpful: RuleRequirement[]
    urgent_signals: string[]; modality: Modality; modality_notes: string | null
    aliases?: string[]
    scope_policy?: 'accept' | 'out_of_scope' | 'case_by_case' | null
    preferences?: string[]; exceptions?: string[]; judgment?: string[]; make_optional?: string[]; answered_topics?: string[]
  }
  layer?: 'practice' | 'physician'
}
export const getPracticeRules = (includeHistory = false) => apiRequest<PracticeRule[]>(`/api/me/practice/rules${includeHistory ? '?include_history=true' : ''}`)
export const createPracticeRule = (rule: PracticeRuleInput) => apiRequest<PracticeRule>('/api/me/practice/rules', json(rule))
export const revisePracticeRule = (id: string, rule: PracticeRuleInput) => apiRequest<PracticeRule>(`/api/me/practice/rules/${encodeURIComponent(id)}`, { ...json(rule), method: 'PUT' })
/* ux-agent: Your agent → Rules. Statements grouped by type and section; one edited or retired at a time. */
export type StatementRef = { field: string; text: string }
export type RuleStatement = {
  section: 'sees' | 'needs' | 'urgent' | 'always' | 'preferences'; field: string; index: number | null; text: string
  raw?: string; value?: string; freshness_days?: number | null; rule_id: string; version: number; layer: 'practice' | 'physician'
  editable: boolean; refines?: StatementRef
}
export type RuleSection = { key: RuleStatement['section']; label: string; hint: string; rows: RuleStatement[] }
export type AgentRuleType = {
  referral_type: string; count: number; summary: string; sections: RuleSection[]
  rules: Array<{ id: string; version: number; layer: 'practice' | 'physician'; editable: boolean; confirmed_at: string | null; publishable: boolean }>
}
export type AgentRulesView = { types: AgentRuleType[]; sections: Array<Omit<RuleSection, 'rows'>>; pending: number; total: number }
export type RuleUsage = { rule_id: string; version: number; referrals: number; since: string | null; confirmed_at: string | null; confirmed_by: string | null
  confirmed_by_name?: string | null; confirmed_by_you?: boolean
  versions: Array<{ id: string; version: number; status: string }> }
export const getAgentRules = () => apiRequest<AgentRulesView>('/api/me/practice/agent/rules')
export const getRuleUsage = (id: string) => apiRequest<RuleUsage>(`/api/me/practice/rules/${encodeURIComponent(id)}/usage`)
export const editRuleStatement = (id: string, change: { field: string; index: number | null; text?: string | null; value?: string | null; freshness_days?: number | null; refines?: StatementRef | Record<string, never> | null }) =>
  apiRequest<PracticeRule>(`/api/me/practice/rules/${encodeURIComponent(id)}/statements/edit`, json(change))
export const retireRuleStatement = (id: string, ref: { field: string; index: number | null }) =>
  apiRequest<PracticeRule>(`/api/me/practice/rules/${encodeURIComponent(id)}/statements/retire`, json(ref))
export const retirePracticeRule = (id: string) => apiRequest<PracticeRule>(`/api/me/practice/rules/${encodeURIComponent(id)}/retire`, { method: 'POST' })

/* ---------------------------------------------------------------- referrals */

export type IntakeStatus = 'received' | 'triaged' | 'needs_information' | 'ready_for_review' | 'accepted' | 'redirected' | 'declined'
export type Fit = 'strong' | 'possible' | 'outside_scope' | 'unknown'
export type Priority = 'routine' | 'soon' | 'urgent'
export type NextStep = 'request_information' | 'confirm_document_evidence' | 'physician_review' | 'consider_redirect'
  | 'review_sender_information' | 'confirm_referral_type'
/** sender_reported: the referring office supplied it; nobody has verified it yet (not satisfied). */
export type RequirementState = 'satisfied' | 'proposed_from_document' | 'sender_reported' | 'missing' | 'optional_missing'
export type TypeMatch = {
  kind: 'exact' | 'normalized' | 'alias' | 'ambiguous' | 'none'; submitted: string
  rule_type: string | null; matched_alias?: string | null; suggestions: string[]
}
export type RationaleSource = {
  kind: 'practice_rule' | 'document' | 'submitted_item' | 'requirement_logic' | 'no_rule' | 'referral_type'
  rule_id: string | null; rule_version: number | null; document_id: string | null
  page: number | null; quote: string | null; item_key: string | null
}
export type RequirementAssessment = {
  key: string; label: string; required: boolean; freshness_days: number | null; state: RequirementState
  rule_id: string; rule_version: number; evidence: RationaleSource | null; detail: string
  /** Run 3: a proposed document item's date against the rule's window (shown; a person still confirms). */
  evidence_date?: string | null; window_status?: 'within' | 'outside' | 'undated' | null; window_note?: string | null
}
export type TriageRecommendation = {
  id: string; fit: Fit; readiness: 'ready' | 'missing_information' | 'unknown'
  requirements: RequirementAssessment[]; missing_items: string[]
  suggested_priority: Priority; suggested_modality: Modality; requires_physician: boolean
  next_step: NextStep; rationale: RationaleItem[]
  generator: 'deterministic' | 'deterministic+llm_extraction'; model_id: string | null
  rules_snapshot_id: string; created_at: string
  type_match?: TypeMatch | null
  /** Step 17: the representation statements relied on, and any layer conflicts. */
  statements_used?: Array<{ kind: StatementKind; rule_id: string; version: number; layer: 'practice' | 'physician'; referral_type: string; item: string; label?: string | null; drives: boolean; rule_phrase?: string | null }>
  conflicts?: Array<{ kind: string; referral_type: string }>
  representation_version_id?: string | null
}
export type EffectiveTriage = Pick<TriageRecommendation, 'fit' | 'suggested_priority' | 'suggested_modality' | 'requires_physician' | 'next_step'>
export type SubmittedItem = {
  key: string; label?: string | null; value: string; observed_date?: string | null; source?: string
  document_id?: string | null; page?: number | null; recorded_by?: string | null
  verified_by?: string | null; verified_at?: string | null
}
export type ReferralDocument = { id: string; filename: string; content_type: string; size_bytes: number; uploaded_at: string; extraction_status: 'extracted' | 'unsupported' | 'failed' | 'empty'; page_count: number | null }
export type IntakeReferral = {
  id: string; status: IntakeStatus; source: 'manual' | 'upload' | 'public_form'
  /** Run 3: the practice's patient record this referral is for. */
  patient_id?: string | null
  sender: { name: string; practice: string | null; contact: string | null; npi: string | null }
  patient: { name: string; date_of_birth: string | null; sex: string | null; phone: string | null; insurance: string | null; external_id: string | null }
  referral_type: string; reason: string; clinical_context: string | null; sender_priority: Priority | null
  /** The referral type exactly as submitted (kept when the team confirms a practice type). */
  submitted_referral_type?: string | null
  submitted_items: SubmittedItem[]; received_at: string; entered_at: string
  escalated_at: string | null; escalation_note: string | null
  information_request: { items: string[]; draft_message: string; sent: boolean; prepared_at: string } | null
  disposition: { decision: 'accept' | 'redirect' | 'decline'; reason: string | null; redirect_to: string | null; at: string } | null
  /** Staff paperwork hand-off to the physician. */
  handoff?: { kind: 'ready' | 'flag'; note: string | null; by: string; role: PracticeRole; at: string; missing_items?: string[]; unverified_items?: string[] } | null
  documents: ReferralDocument[]
}
/** No separate "approve triage": the physician's accept/redirect/decline is the sign-off.
 * `correct` = physician changes fit/priority/visit type; `mark_ready` = staff hand-off. */
export type ReferralAction = 'upload_document' | 'record_item' | 'retriage' | 'correct' | 'mark_ready' | 'request_information' | 'escalate' | 'accept' | 'redirect' | 'decline' | 'verify_item' | 'set_referral_type'
export type ActorRole = 'physician' | 'staff' | 'referring_office' | 'lamina' | 'system'
export type CorrectableField = 'fit' | 'suggested_priority' | 'suggested_modality'
export type TriageCorrection = { id: string; field: CorrectableField; from: string; to: string; agent_value: string; reason: string | null; actor_name: string; actor_role: PracticeRole; created_at: string }
/** `by` caused it; `because` says how (e.g. a rule update); `triggered_by` only re-ran the check. */
export type CorrectionConflict = {
  field: CorrectableField; corrected_value: string; rule_value: string; referral_type: string; rule_id: string; rule_version: number
  corrected_by_name: string | null; rule_by_name: string | null; corrected_by_you: boolean; rule_by_you: boolean
  /** Only the physician who made the correction, or an admin physician, decides it (server-decided). */
  can_resolve?: boolean
}
export type TriageChange = { field: string; from: unknown; to: unknown; by: string; because: string | null; triggered_by: string | null; at: string }
/** One line of triage rationale. `text` is rendered by the server for this reader from the
 * structured `code` + `params`; `statement` is the stored physician wording. A recommendation
 * stored before structured rationale has no code: its text is shown as written. */
export type RationaleItem = {
  statement: string; source: RationaleSource; code?: string | null; params?: Record<string, unknown>
  text?: string; worded_for_physician?: boolean
}
/** Where a referral stands -- ONE statement shared by the referral page, Home and Patients. */
export type ReferralStanding = {
  heading: string; still_open: string | null; readiness_text: string; complete: boolean; no_requirements: boolean
  /** What is next NOW (null once the referral is closed) -- never a stale original suggestion. */
  next_step_now: string | null
  open_items: string[]; unverified_items: string[]; waiting_on_office: boolean; has_draft: boolean
  /** Set when the status alone would mislead (e.g. "Triaged · draft request ready for staff"). */
  status_label?: string | null
}
/** Decline / redirect: has a person told the referring office (outside Lamina)? */
export type OfficeNotification = { state: 'not_sent' | 'sent'; by_name: string | null; at: string | null; draft: string | null }
export type ReferralDetail = {
  referral: IntakeReferral
  recommendation: TriageRecommendation | null
  rules_snapshot: { rules: Array<{ rule_id: string; version: number; referral_type: string }> } | null
  /** The physician whose referrals these are ("Dr. X"), when known. */
  physician_name?: string | null
  /** A review from the retired approval step. A staff review is never physician agreement. */
  legacy_review?: { kind: 'staff_review' | 'physician_review'; decision: 'accepted' | 'edited' | 'rejected'; actor_name: string; actor_role: PracticeRole; created_at: string; reason: string | null } | null
  corrections?: TriageCorrection[]
  signoff?: { id: string; decision: 'accept' | 'redirect' | 'decline'; actor_name: string; actor_role: PracticeRole; created_at: string } | null
  /** Clinical changes by someone else (or Lamina) since you last opened this referral. */
  changes_since_seen?: TriageChange[]
  /** A physician's earlier correction that a newer rule version disagrees with. */
  correction_conflicts?: CorrectionConflict[]
  effective_triage: EffectiveTriage | null
  /** UX rehaul: the shared status words (same as Home, Patients, Activity). */
  phase?: ReferralPhase
  history: Array<{ event_type: string; actor: string; actor_name?: string; actor_role?: ActorRole; actor_is_you?: boolean; autonomy: 'automatic' | 'human'; metadata: Record<string, unknown>; created_at: string; summary?: string }>
  allowed_actions: ReferralAction[]
  /** Referral page: what the packet itself states, each fact with its document and page (never a chart). */
  packet?: { status: 'extracted' | 'not_extracted' | 'no_documents'; facts: Array<{ category: 'history' | 'medications' | 'results' | 'allergies' | 'question'; text: string; page: number; line?: number; document_id: string; filename: string }> }
  /** Whether paperwork (and booking) is staff's in this practice. */
  has_staff?: boolean
  /** The same possible-duplicate suggestion Patients and the patient record show (never merged automatically). */
  possible_duplicate?: { strength: 'strong' | 'possible'; count: number; reasons: string[]; with: string[] } | null
  standing?: ReferralStanding
  office_notification?: OfficeNotification | null
  /** Information requests the physician's agent drafted (request id → the agent-prepared item). */
  agent_items?: Record<string, AgentItem>
  information_requests?: InformationRequest[]
  sender_responses?: SenderResponse[]
  /** ux-agent: the Checklist rows, computed once on the server (the assistant reads the same rows). */
  checklist?: Array<{ key: string; label: string; state: string; word: 'Received' | 'Partly received' | 'Missing' | 'Not provided'; required: boolean }>
  /** Urgency from the two explicit sources only (a confirmed rule, the referring office), as on Home. */
  urgent?: boolean; urgent_source?: UrgentSource | null
  /** Referral follow-ups: the latest scheduling hand-off (null until one is asked for). */
  visit?: VisitRequest | null
  /** Who books visits in this practice: its one staff member's name ("Front desk"), else "staff". */
  scheduler?: string
}
/** A scheduling hand-off inside the practice: the physician asks staff to book the visit (Lamina books nothing).
 * "requested" = sent to staff, NOT confirmed; "confirmed" = a member recorded the booked time; "returned" = sent back. */
export type VisitRequest = {
  id: string; referral_id: string; status: 'requested' | 'confirmed' | 'returned'; when: 'specific' | 'window'
  requested_time: string | null; window: 'within_2_weeks' | 'within_month' | 'range' | null; window_start: string | null; window_end: string | null
  visit_type: 'in_person' | 'telehealth'; note: string | null; requested_by: string; requested_by_name: string | null; requested_at: string
  /** Who books it: the practice's one staff member by name ("Front desk"), else "staff". */
  sent_to: string
  confirmed_time: string | null; outcome_by_name: string | null; outcome_at: string | null; outcome_note: string | null
}
export type VisitRequestInput = {
  when: 'specific' | 'window'; date?: string | null; time?: string | null
  window?: 'within_2_weeks' | 'within_month' | 'range' | null; window_start?: string | null; window_end?: string | null
  visit_type: 'in_person' | 'telehealth'; note?: string | null
}
export type ReferralSummary = {
  id: string; status: IntakeStatus; patient_name: string; referral_type: string
  sender_name: string; sender_practice: string | null; received_at: string
  fit: Fit | null; priority: Priority | null; next_step: NextStep | null; requires_physician: boolean | null
  missing_items: string[]; escalated: boolean; decided: boolean; handoff?: 'ready' | 'flag' | null
  standing?: ReferralStanding; has_conflict?: boolean; handoff_by_name?: string | null; office_notified?: boolean
  /** UX rehaul: ONE status vocabulary (whose move it is), the same on Home, Patients and Activity. */
  phase?: ReferralPhase
  patient_id?: string | null; patient_age?: number | null; reason?: string; viewed_at?: string | null
  /** When the referral last changed (Patients: Closed shows the last two weeks). */
  updated_at?: string | null
  /** The same possible-duplicate suggestion the patient record shows (never merged automatically). */
  possible_duplicate?: { strength: 'strong' | 'possible'; count: number; reasons: string[]; with: string[] } | null
  /** Urgent ONLY by the physician's confirmed rule or the referring office's mark, and who said so --
   * the same as Home's items (backend/pilot/urgency.py), so Patients sorts and labels the same way. */
  urgent?: boolean; urgent_source?: UrgentSource | null
}
export type ReferralPhase = { key: string; owner: 'you' | 'staff' | 'physician' | 'office' | 'none'; label: string; needs_you: boolean }
export type NewReferral = {
  source: 'manual' | 'upload'
  sender: { name: string; practice?: string | null; contact?: string | null; npi?: string | null }
  patient: { name: string; date_of_birth?: string | null; phone?: string | null; insurance?: string | null; external_id?: string | null }
  referral_type: string; reason: string; clinical_context?: string | null
  sender_priority?: Priority | null; received_at?: string | null; submitted_items: SubmittedItem[]
}

const referralPath = (id: string, action = '') => `/api/me/practice/referrals/${encodeURIComponent(id)}${action ? `/${action}` : ''}`
export const listReferrals = () => apiRequest<ReferralSummary[]>('/api/me/practice/referrals')
export const getReferral = (id: string) => apiRequest<ReferralDetail>(referralPath(id))
export const createReferral = (referral: NewReferral) => apiRequest<ReferralDetail>('/api/me/practice/referrals', json(referral))
export const retriageReferral = (id: string) => apiRequest<ReferralDetail>(referralPath(id, 'triage'), { method: 'POST' })
/** Physician only: correct fit, priority or visit type before deciding (recorded, not a sign-off). */
export const correctTriage = (id: string, changes: Partial<Pick<EffectiveTriage, CorrectableField>> & { reason?: string | null }) => apiRequest<ReferralDetail>(referralPath(id, 'correct'), json(changes))
/** Staff: the paperwork is done; ready for the physician's decision. */
export const markReferralReady = (id: string, note: string, confirmMissing?: string[]) => apiRequest<ReferralDetail>(referralPath(id, 'mark-ready'), json({ note: note || null, ...(confirmMissing ? { confirm_missing: confirmMissing } : {}) }))
/** Physician: keep the earlier correction, or apply the newer rule. The choice is recorded. */
export const resolveCorrectionConflict = (id: string, field: CorrectableField, choice: 'keep_correction' | 'apply_rule') =>
  apiRequest<ReferralDetail>(referralPath(id, 'correction-conflicts'), json({ field, choice }))
export const markReferralSeen = (id: string) => apiRequest<{ seen_at: string }>(referralPath(id, 'seen'), { method: 'POST' })
export const requestInformation = (id: string, items: string[], note: string) => apiRequest<ReferralDetail>(referralPath(id, 'request-information'), json({ items, note: note || null }))
export const escalateReferral = (id: string, note: string) => apiRequest<ReferralDetail>(referralPath(id, 'escalate'), json({ note: note || null }))
export const markOfficeNotified = (id: string) => apiRequest<ReferralDetail>(referralPath(id, 'office-notified'), json({}))
export const verifyReferralItem = (id: string, key: string) => apiRequest<ReferralDetail>(referralPath(id, `items/${encodeURIComponent(key)}/verify`), json({}))
export const setReferralType = (id: string, referralType: string) => apiRequest<ReferralDetail>(referralPath(id, 'referral-type'), json({ referral_type: referralType }))
export const recordReferralItem = (id: string, item: { key: string; value: string; observed_date?: string | null; document_id?: string | null; page?: number | null }) => apiRequest<ReferralDetail>(referralPath(id, 'items'), json(item))
export const requestVisit = (id: string, body: VisitRequestInput) => apiRequest<ReferralDetail>(referralPath(id, 'visit'), json(body))
export const confirmVisit = (id: string, date: string, time: string, note?: string) =>
  apiRequest<ReferralDetail>(referralPath(id, 'visit/confirm'), json({ date, time, note: note || null }))
export const returnVisit = (id: string, note: string) => apiRequest<ReferralDetail>(referralPath(id, 'visit/return'), json({ note }))
export const decideReferral = (id: string, decision: 'accept' | 'redirect' | 'decline', reason: string, redirectTo: string) =>
  apiRequest<ReferralDetail>(referralPath(id, 'disposition'), json({ decision, reason: reason || null, redirect_to: redirectTo || null }))

async function authHeaders(extra: Record<string, string> = {}): Promise<Headers> {
  const headers = new Headers(extra)
  const token = await getAccessToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (token) for (const [name, value] of Object.entries(await extraRequestHeaders(''))) headers.set(name, value)
  return headers
}

async function raise(response: Response): Promise<never> {
  const body = await response.json().catch(() => null) as { detail?: unknown } | null
  const { message, code } = parseErrorDetail(body?.detail, response.status)
  throw new ApiError(message, response.status, code)
}

/** Raw-body upload: the file never passes through a public URL or browser storage. */
export async function uploadReferralDocument(id: string, file: File): Promise<ReferralDetail> {
  const response = await fetch(`${apiBaseUrl}${referralPath(id, 'documents')}`, {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }),
    body: file,
    credentials: 'include',
  })
  if (!response.ok) return raise(response)
  const detail = await response.json() as ReferralDetail
  notifyPilotDataChanged()
  return detail
}

/** Authenticated download into a short-lived object URL (no bearer token in a link). */
/** Opens a referral document; `page` (1-based) opens a PDF at that page (`#page=N`, honoured by browser viewers). */
/** A document's extracted text, page by page, for the in-Lamina packet viewer (recorded as a view). */
export type DocumentPages = { document_id: string; filename: string; status: string; page_count: number; pages: string[] }
export const getDocumentPages = (documentId: string) => apiRequest<DocumentPages>(`/api/me/practice/documents/${encodeURIComponent(documentId)}/pages`)

export async function openReferralDocument(documentId: string, page?: number | null): Promise<void> {
  const at = page && page > 0 ? `#page=${page}` : ''
  // S3 storage: a signed link that expires in 60 seconds (issued after the practice check). Local
  // storage can't sign (409): stream the bytes through the authenticated API instead.
  const linked = await fetch(`${apiBaseUrl}/api/me/practice/documents/${encodeURIComponent(documentId)}/link`, {
    headers: await authHeaders(), credentials: 'include',
  })
  if (linked.ok) {
    const { url } = await linked.json() as { url: string }
    window.open(`${url}${at}`, '_blank', 'noopener')
    return
  }
  if (linked.status !== 409) return raise(linked)
  const response = await fetch(`${apiBaseUrl}/api/me/practice/documents/${encodeURIComponent(documentId)}`, {
    headers: await authHeaders(), credentials: 'include',
  })
  if (!response.ok) return raise(response)
  const url = URL.createObjectURL(await response.blob())
  window.open(`${url}${at}`, '_blank', 'noopener')
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/* ---------------------------------------------------- information requests */

export type InformationRequest = {
  id: string; referral_id: string; items: Array<{ label: string; key: string | null }>
  recipient: string | null; channel: 'email' | 'manual'; subject: string; draft_message: string
  status: 'draft' | 'approved' | 'sent' | 'partially_resolved' | 'resolved' | 'cancelled'
  created_by: string; approved_by: string | null; approved_at: string | null; sent_at: string | null
  /** Who drafted / approved it, by name (on referral detail). */
  created_by_name?: string; approved_by_name?: string
  sent_via: string | null; resolved_at: string | null; cancelled_at: string | null
  evidence: Array<{ type: 'document' | 'response'; id: string }>; created_at: string
  /** Present only on the send response: shown once, never stored by the client. */
  status_link?: string
}
export type SenderResponse = { id: string; message: string | null; items: SubmittedItem[]; created_at: string }
const requestPath = (id: string, action = '') => `/api/me/practice/information-requests/${encodeURIComponent(id)}${action ? `/${action}` : ''}`
export const editInformationRequest = (id: string, changes: { message?: string; recipient?: string; subject?: string }) =>
  apiRequest<InformationRequest>(requestPath(id), { ...json(changes), method: 'PUT' })
export const sendInformationRequest = (id: string, mode: 'send' | 'mark_sent') => apiRequest<InformationRequest>(requestPath(id, 'send'), json({ mode }))
/** Revokes the request's current secure link and issues a new one (returned once, never stored). */
export const reissueRequestLink = (id: string, mode: 'send' | 'mark_sent') => apiRequest<InformationRequest>(requestPath(id, 'reissue-link'), json({ mode }))
export const cancelInformationRequest = (id: string) => apiRequest<InformationRequest>(requestPath(id, 'cancel'), { method: 'POST' })
export const resolveInformationRequest = (id: string) => apiRequest<InformationRequest>(requestPath(id, 'resolve'), { method: 'POST' })

/* --------------------------------------------------------------------- home */

export type HomeItem = {
  kind: string; title: string; detail?: string; path: string; action?: string
  referral_id?: string; question_id?: string; proposal_id?: string; at?: string; by_agent?: boolean
  /** UX rehaul: where it is listed (exactly one place) and the shared status words. */
  place?: 'home' | 'inbox'; status?: string; patient_name?: string | null
  referral_type?: string | null
  /** Home boards 44-45: the item's stable key (Later / Undo), when the referral or item arrived, and
   * whether it is urgent and who said so. The server sets `urgent` ONLY from the physician's confirmed
   * "Urgent if" rules or the referring office's urgent mark (backend/pilot/urgency.py). */
  key?: string; arrived_at?: string | null
  urgent?: boolean; urgent_source?: UrgentSource | null
}
export type UrgentSource = { kind: 'physician_rule' | 'referring_office'; text: string }
export type HomeNarrative = {
  lead: string; tail: string; count: number
  focus: { referral_id: string; patient_name: string; path: string; before: string; after: string } | null
}
export type HomeProjection = {
  briefing: { lead: string; detail: string; tail: string; away: string }
  needs_you: HomeItem[]; waiting: HomeItem[]; prepared: HomeItem[]; done: HomeItem[]
  learned: Array<{ referral_type: string; version: number; confirmed_at: string | null }>
  since: string; role: PracticeRole; narrative?: HomeNarrative
  /** Set aside today with "Later"; back on Home on the practice's next day. */
  later?: HomeItem[]
  /** Boards 44-45: distinct referrals the agent checked today (practice day) and since the reader's last visit. */
  watch?: { checked_today: number; triaged_away: number }
}
/** "What I did": recent events, who did them, and a truthful stage (null for a person's decision). */
export type ActivityEntry = {
  id: string; at: string; event_type: string; what: string
  stage: 'Proposed' | 'Prepared' | 'Approved' | 'Sent' | 'Received' | 'Read' | 'Confirmed' | null
  actor: string; by_agent: boolean; referral_id: string | null; path: string | null
  /** Calm pass: the practice-local day (YYYY-MM-DD) and who acted (lamina | physician | staff | channel | referring_office). */
  day?: string; actor_role?: string; by_reader?: boolean
}
/** Today in the practice's time zone: who did how much, and four completed-action counts. */
export type ActivitySummary = {
  today: string; yesterday: string; sentence: string
  actors: Array<{ name: string; count: number }>
  numbers: Array<{ key: 'triaged' | 'requests_sent' | 'replies_received' | 'handed_to_scheduling'; value: number; label: string }>
}
export const getActivity = () => apiRequest<{ entries: ActivityEntry[]; summary?: ActivitySummary }>('/api/me/practice/activity')
export const getHome = (recordView = true) => apiRequest<HomeProjection>(recordView ? '/api/me/practice/home' : '/api/me/practice/home?record_view=false')
/** Later: set one of your Home items aside until the practice's next day (kept on the server). */
export const deferHomeItem = (key: string) => apiRequest<{ key: string; later: boolean }>('/api/me/practice/home/later', json({ key }))
/** Undo Later: the item is back on Home now. */
export const restoreHomeItem = (key: string) => apiRequest<{ key: string; later: boolean }>('/api/me/practice/home/later/undo', json({ key }))
/** The top bar's counts: read-only (records no Home view). */
export const getHomeCounts = () => apiRequest<{ inbox: number; needs_you: number }>('/api/me/practice/home/counts')

/* ----------------------------------------------------------------- teaching */

export type Proposal = {
  id: string; referral_type: string; source_text: string
  /** Run 2: whether THIS reader may confirm it (admin: practice-wide; owner: their own), and whether it's theirs. */
  can_confirm?: boolean; mine?: boolean
  /** Run 2: whether the reader wrote it, and otherwise its author's name (null when not a member). */
  by_you?: boolean; author_name?: string | null
  content: PracticeRule['content'] & { interpretation_note?: string | null }
  confidence: number | null; operational_status: PracticeRule['operational_status']; physician_confirmed: boolean
  /** What the proposal is based on, in words ("Seen in 3 of the last 4 … decisions") -- shown, not the number. */
  basis?: string
  source: string; structured: boolean
  clarification: { question: string; options: string[] } | null; interpreter: string | null
  question_id: string | null; created_at: string
  /** What the agent did NOT turn into a rule, and why (negations, exceptions, vague recency). */
  review_notes?: string[]
  layer?: 'practice' | 'physician'; setup_stage?: string | null
  /** A starter referral type Lamina suggested (name only); stays labelled "Suggested". */
  suggested?: boolean
  /** A staff member's suggestion: pending until a physician confirms it. */
  suggested_by_name?: string | null; suggested_by_role?: 'staff' | null
}
export type LearningQuestion = { id: string; question: string; proposal_id: string; evidence_count: number; status: string; created_at: string }
export const getTeaching = () => apiRequest<{ proposals: Proposal[]; question: LearningQuestion | null; referral_types: string[] }>('/api/me/practice/teach')
export const teachAgent = (text: string) => apiRequest<Proposal>('/api/me/practice/teach', json({ text }))
export const clarifyProposal = (id: string, answer: string) => apiRequest<Proposal>(`/api/me/practice/teach/${encodeURIComponent(id)}/clarify`, json({ answer }))
export const confirmProposal = (id: string, edits?: PracticeRuleInput) => apiRequest<{ rule: PracticeRule; proposal_id: string }>(`/api/me/practice/teach/${encodeURIComponent(id)}/confirm`, json({ edits: edits ?? null }))
export const rejectProposal = (id: string, reason?: string) => apiRequest<Proposal>(`/api/me/practice/teach/${encodeURIComponent(id)}/reject`, json({ reason: reason ?? null }))
export const answerLearningQuestion = (id: string, answer: 'yes' | 'edit' | 'depends' | 'ignore', note?: string, edits?: PracticeRuleInput) =>
  apiRequest<unknown>(`/api/me/practice/learning/questions/${encodeURIComponent(id)}/answer`, json({ answer, note: note || null, edits: edits ?? null }))

/* ----------------------------------------------------------- public profile */

export type PublicReferralType = {
  name: string; good_fit: string[]; not_seen: string[]
  required: Array<{ label: string; within_days: number | null }>; helpful: string[]; modality: Modality
}
export type PublicSnapshot = {
  practice: { name: string; specialty: string | null; phone: string | null; website: string | null; contact_email: string | null }
  physicians: Array<{ name: string; specialty: string | null }>; locations: string[]
  intro: string; insurance: string; how_to_refer: string; hours: string
  referral_types: PublicReferralType[]; modalities: Modality[]; accepts_public_referrals: boolean
}
export type PublicSettings = { intro: string; insurance: string; how_to_refer: string; hours: string; locations: string[]; show_physicians: boolean; accepts_public_referrals: boolean }
export type PublicProfilePreview = {
  slug: string; status: 'draft' | 'published' | 'unpublished'; settings: PublicSettings
  draft_snapshot: PublicSnapshot; published_version: { version: number; published_at: string } | null
  unpublished_changes: boolean; rules: Array<{ id: string; referral_type: string; version: number; publishable: boolean }>
}
export const getPublicProfilePreview = () => apiRequest<PublicProfilePreview>('/api/me/practice/public-profile')
export const savePublicProfileSettings = (changes: Partial<PublicSettings> & { slug?: string }) => apiRequest<PublicProfilePreview>('/api/me/practice/public-profile', { ...json(changes), method: 'PUT' })
export const publishPublicProfile = () => apiRequest<PublicProfilePreview>('/api/me/practice/public-profile/publish', { method: 'POST' })
export const unpublishPublicProfile = () => apiRequest<PublicProfilePreview>('/api/me/practice/public-profile/unpublish', { method: 'POST' })
/** ux-agent: "Talk to it as a referring office" -- the public agent's own answer, over what Publish would share now. */
// A read in a POST (nothing is stored): it doesn't tell the app its data changed.
export const askPublicPreview = (question: string) => baseApiRequest<PublicAnswer>('/api/me/practice/public-profile/ask', json({ question }))
export const setRulePublishable = (id: string, publishable: boolean) => apiRequest<PracticeRule>(`/api/me/practice/rules/${encodeURIComponent(id)}/publishable`, { ...json({ publishable }), method: 'PUT' })

/* ------------------------------------------------------------------ metrics */

export type MetricSection = 'usage' | 'referral_quality' | 'agent_trust' | 'learning' | 'public' | 'operations'
export type PilotMetrics = Record<MetricSection, Record<string, unknown>> & { window_start: string | null }
export const getPilotMetrics = () => apiRequest<{ all_time: PilotMetrics; weekly: { since: string; text: string; metrics: PilotMetrics } }>('/api/me/practice/metrics')

/* ---------------------------------------------------------------- assistant */
/* The practice's conversational agent. It reads and prepares; any card that changes
 * state names an existing endpoint the human triggers by clicking. */

export type AgentReferralDraft = Partial<Record<'patient_name' | 'patient_dob' | 'referral_type' | 'reason' | 'sender_name' | 'sender_practice', string>>
export type AgentCardExecute =
  | { type: 'create_information_request'; referral_id: string; items: string[] }
  | { type: 'escalate'; referral_id: string }
  | { type: 'open_referral_draft'; draft: AgentReferralDraft }
export type AgentCard = {
  kind: 'link' | 'proposal' | 'information_request' | 'physician_review' | 'referral_draft'
  label: string; detail: string; action: string; path?: string | null; proposal_id?: string; execute?: AgentCardExecute
  /** A proposed rule (teaching): its type, section and text, read from the stored, unconfirmed proposal. */
  rule?: { referral_type: string | null; section: string; text: string; structured?: boolean }
}
export type AgentReplyBody = { paragraphs: string[]; bullets?: string[]; cards?: AgentCard[] }
export type AgentMessage = {
  id: string; role: 'user' | 'agent'; text: string; intent: string | null; reply: AgentReplyBody | null
  interpreter: string | null; focus_referral_id: string | null; context_referral_id?: string | null; created_at: string
  /** The page the question was asked from (user messages). */
  page?: AskPage | null
}
export type AskPage = 'home' | 'patients' | 'activity' | 'agent' | 'network' | 'patient' | 'referral' | 'conversation'
export type RecentSubject = {
  key: string; referral_id: string | null; patient_name: string | null; referral_type: string | null
  page: AskPage | null; question: string; answer: string; at: string
}
export const getAssistantRecent = () => apiRequest<{ recent: RecentSubject[] }>('/api/me/practice/assistant/recent')
export const getAssistant = () => apiRequest<{ messages: AgentMessage[]; retention_days: number; model_available: boolean }>('/api/me/practice/assistant')
export const sendAssistantMessage = (text: string, referralId?: string | null, page?: AskPage | null) =>
  apiRequest<{ user_message: AgentMessage; reply: AgentMessage }>('/api/me/practice/assistant/messages', json({ text, referral_id: referralId ?? null, page: page ?? null }))
export const clearAssistantHistory = () => apiRequest<void>('/api/me/practice/assistant/history', { method: 'DELETE' })

/* ------------------------------------------------------- representation (Step 17) */

export type StatementKind = 'hard_requirement' | 'scope_policy' | 'soft_preference' | 'exception' | 'physician_judgment' | 'unknown'
export type ScopeChoice = 'accept' | 'out_of_scope' | 'case_by_case' | 'unknown'
export type SetupStageId = 'identity' | 'scope' | 'requirements' | 'delegation' | 'review'
export type SetupStageStatus = 'not_started' | 'in_progress' | 'done' | 'skipped'
export type Lifecycle = {
  state: 'initializing' | 'shadow' | null; label: string | null; shadow_at?: string | null
  /** Step 18: "Partly active · 1 capability on" once a capability is on; null in plain shadow. */
  capabilities_line?: string | null
  stages: Array<{ id: SetupStageId; label: string; status: SetupStageStatus; minutes: number }>
  next_stage: SetupStageId | null; minutes_remaining: number; setup_complete: boolean; migrated: boolean
}
export type RepresentationItem = {
  kind: StatementKind; text: string; status: 'confirmed' | 'proposed'; rule_id: string; version: number
  layer: 'practice' | 'physician'; source: string; confirmed_at: string | null; key?: string; value?: string
  /** "urgency": an urgency signal (drives priority), shown with its own label. */
  subkind?: 'urgency'
}
export type RepresentationType = {
  referral_type: string; aliases: string[]; scope_policy: Exclude<ScopeChoice, 'unknown'> | null
  layers: string[]; items: RepresentationItem[]; unknown_topics: Array<'scope' | 'requirements' | 'urgency' | 'modality'>
}
export type DelegationAnswer = { handled_by: 'physician' | 'staff' | 'agent_prepares'; autonomy: 'off' | 'observe' | 'prepare_drafts' | 'ask_before_acting' }
export type Representation = {
  types: RepresentationType[]; conflicts: Array<{ kind: string; referral_type: string; [key: string]: unknown }>
  delegation: Record<string, DelegationAnswer>; delegation_tasks: Record<string, string>
  profile: SetupProfile | null; unknowns: string[]; version: { id: string; version: number; created_at: string } | null
  lifecycle: Lifecycle; view: 'physician' | 'staff_practice_level'; is_practice_admin: boolean
}
export type SetupProfile = { specialty: string | null; subspecialty: string | null; locations: string[]; clinical_interests: string[]; sources?: Record<string, string> }
export type SetupView = {
  lifecycle: Lifecycle; profile: SetupProfile | null
  prefill: { specialty: { value: string | null; source: string }; locations: { value: string[]; source: string }; display_name: string | null }
  delegation: Record<string, DelegationAnswer>; delegation_tasks: Array<{ id: string; label: string }>
  referral_types: string[]; starter_suggestions: string[]; is_practice_admin: boolean; pending: Proposal[]
}
export type LearningSummary = {
  since: string
  confirmed_this_week: Array<{ rule_id: string; referral_type: string; version: number; layer: string; confirmed_at: string; source: string }>
  pending_learnings: Proposal[]; setup_pending: Proposal[]
  open_questions: Array<{ id: string; question: string; proposal_rule_id: string; created_at: string }>
  lifecycle: Lifecycle
  /** Pending questions beyond today's one (one question a day); not actionable yet. */
  queued_questions: Array<{ id: string; question: string; proposal_rule_id: string; created_at: string }>
  counts: { confirmed_this_week: number; pending_learnings: number; open_questions: number; queued_questions: number; setup_pending: number }
}
export type RequirementsAnswer = {
  referral_type: string; text?: string | null; required?: Array<{ label: string; freshness_days: number | null }>
  helpful?: Array<{ label: string; freshness_days: number | null }>; urgent_signals?: string[]
  modality?: Modality | null; nothing_required?: boolean; no_urgency_signals?: boolean
}
const representationPath = (suffix = '') => `/api/me/practice/representation${suffix}`
export const getRepresentation = () => apiRequest<Representation>(representationPath())
export const getLearningSummary = () => apiRequest<LearningSummary>(representationPath('/summary'))
export const getSetup = () => apiRequest<SetupView>(representationPath('/setup'))
export const saveSetupIdentity = (profile: SetupProfile) => apiRequest<SetupView>(representationPath('/setup/identity'), { ...json(profile), method: 'PUT' })
export const saveSetupScope = (types: Array<{ referral_type: string; aliases: string[]; policy: ScopeChoice; suggested?: boolean }>) =>
  apiRequest<{ proposals: Proposal[]; setup: SetupView }>(representationPath('/setup/scope'), json({ types }))
export const saveSetupRequirements = (answer: RequirementsAnswer) =>
  apiRequest<{ proposal: Proposal | null; review_notes: string[]; clarification: { question: string; item: string } | null; setup: SetupView }>(representationPath('/setup/requirements'), json(answer))
export const saveSetupDelegation = (answers: Record<string, DelegationAnswer>) => apiRequest<SetupView>(representationPath('/setup/delegation'), { ...json({ answers }), method: 'PUT' })
export const finishSetupStage = (stage: SetupStageId) => apiRequest<SetupView>(representationPath(`/setup/${stage}/finish`), { method: 'POST' })
export const skipSetupStage = (stage: SetupStageId) => apiRequest<SetupView>(representationPath(`/setup/${stage}/skip`), { method: 'POST' })
export const confirmRepresentation = () => apiRequest<{ version: { id: string; version: number }; lifecycle: Lifecycle; representation: Representation }>(representationPath('/confirm'), { method: 'POST' })
export const leaveProposalUnknown = (id: string) => apiRequest<Representation>(representationPath(`/proposals/${encodeURIComponent(id)}/leave-unknown`), { method: 'POST' })

/* ---------------------------------------------- Step 18: readiness review & activation */

export type CapabilityState = 'off' | 'shadow' | 'active'
export type AgreementTally = { agreed: number; disagreed: number; deferred: number; possible_not_accepted?: number; of: number; text: string; percent: number | null }
export type AgreementDimension = 'fit' | 'priority' | 'visit_type' | 'readiness'
export type AgreementWindow = {
  decided: number; dimensions: Record<AgreementDimension, AgreementTally>
  by_type: Record<string, { decided: number } & Record<AgreementDimension, AgreementTally>>
}
export type Disagreement = {
  referral_id: string; patient_name: string | null; referral_type: string; dimension: AgreementDimension
  agent_said: string | null; physician_did: string | null; decided_at: string; current: boolean
  rule: { rule_id: string; referral_type: string; version: number } | null
  learning: { proposal_id: string; status: string; referral_type: string } | null
}
export type CapabilityView = {
  key: string; name: string; description: string; state: CapabilityState; will: string[]; never: string[]; updated_at?: string | null
  /** One short sentence each, for Details ("Your agent will" / "Your agent won't"). */
  will_sentence?: string; never_sentence?: string
  updated_by_name?: string | null
  // Physician view only:
  risk?: string; states?: CapabilityState[]; practice_limit?: CapabilityState; config?: { excluded_types?: string[]; frequency?: 'daily' | 'weekly' }
  confirm_text?: string; depends_on?: string[]
  eligibility?: { eligible: boolean; reasons: string[]; coverage: { covered: string[]; gaps: string[]; min_per_type: number }; always_available: boolean }
  shadow_examples?: Array<{ items: string[]; referral_type: string; patient_name: string | null; created_at: string; recommendation_id: string }>
  flags?: Array<{ id: string; serious: boolean; note: string | null; actor_role: string; created_at: string; resolved_at: string | null; resolution_note?: string | null; blocking?: boolean }>
}
export type ActivationReview = {
  available: boolean; physician_view?: boolean; capabilities: CapabilityView[]; always_yours: string[]; coming_later: string[]
  status?: { shadow_since: string | null; decided: number; active: string[]; line: string }
  limits?: Record<string, CapabilityState>; can_set_limits?: boolean
  metrics?: { all_time: AgreementWindow; current_rules: AgreementWindow; min_for_percent: number; by_version: Record<string, number>
    conflict_choices: { keep_correction: number; apply_rule: number }; disagreements: Disagreement[]
    /** "possible fit" → declined/redirected: its own list, never mixed with disagreements. */
    possible_not_accepted?: Disagreement[] }
  /** Changes the physician didn't make (repeated flags, a lowered practice limit), until acknowledged. */
  notices?: Array<{ id: string; kind: string; capability: string; title: string; detail: string; created_at: string }>
  summary?: { status: string; eligible: string[]; not_eligible: Array<{ name: string; reasons: string[] }>; active: string[]
    recommended: { text: string; label: string | null; target: string | null } }
  settings?: { min_shadow_days: number; min_decided: number; min_per_type: number; min_for_percent: number }
  open?: { questions: number; pending_learnings: number }
}
export type AgentItem = { item_id: string; capability: string; flags: Array<{ id: string; serious: boolean; actor_role: string; created_at: string; resolved_at: string | null }> }
export const getActivation = () => apiRequest<ActivationReview>('/api/me/practice/activation')
/** Your agent → Overview: the last 20 decisions under the current rules and where the agent differed. */
export type DifferenceDimension = AgreementDimension
export type DifferenceGroup = {
  signature: string; dimension: DifferenceDimension; referral_type: string; count: number; draft_rule: string; dismissed: boolean
  rows: Array<{ referral_id: string; patient_name: string | null; agent_said: string | null; physician_did: string | null; decided_at: string }>
}
export type AgentDifferences = {
  window: number; decided: number; matched: number; differed: number; uncounted: number; min_to_judge: number
  recent: Array<{ referral_id: string; patient_name: string | null; referral_type: string; decided_at: string; matched: boolean }>
  groups: DifferenceGroup[]
}
export const getAgentDifferences = () => apiRequest<AgentDifferences>('/api/me/practice/agent/differences')
export const dismissAgentDifference = (signature: string) => apiRequest<AgentDifferences>('/api/me/practice/agent/differences/dismiss', json({ signature }))
export const setCapabilityState = (key: string, body: { state: CapabilityState; confirm?: boolean; excluded_types?: string[]; frequency?: 'daily' | 'weekly' }) =>
  apiRequest<ActivationReview>(`/api/me/practice/activation/capabilities/${encodeURIComponent(key)}`, { ...json(body), method: 'PUT' })
export const pauseAllCapabilities = () => apiRequest<ActivationReview>('/api/me/practice/activation/pause-all', json({}))
export const setCapabilityLimit = (key: string, maxState: CapabilityState) =>
  apiRequest<{ limits: Record<string, CapabilityState> }>(`/api/me/practice/activation/limits/${encodeURIComponent(key)}`, { ...json({ max_state: maxState }), method: 'PUT' })
export const flagAgentItem = (itemId: string, serious: boolean, note: string) =>
  apiRequest<{ flag_id: string; state: CapabilityState }>(`/api/me/practice/activation/items/${encodeURIComponent(itemId)}/flag`, json({ serious, note: note || null }))
/** Resolving a flag always takes a short note on what the physician found. */
export const resolveAgentFlag = (flagId: string, note: string) => apiRequest<ActivationReview>(`/api/me/practice/activation/flags/${encodeURIComponent(flagId)}/resolve`, json({ note }))
export const acknowledgeCapabilityNotice = (eventId: string) => apiRequest<ActivationReview>(`/api/me/practice/activation/notices/${encodeURIComponent(eventId)}/acknowledge`, json({}))

/* ----------------------------------------------------------- intake pipeline (run 3) */

export type IntakeChannel = 'upload' | 'fax' | 'email' | 'public_form'
export type IntakeItemStatus = 'received' | 'extracted' | 'needs_review' | 'routed' | 'split' | 'dismissed'
export type IntakeRegion = [number, number, number, number]
export type IntakeField = { value: string; page: number; bbox: IntakeRegion; source: 'rules' | 'model'; quote?: string; matched_type?: string | null }
export type IntakeResult = { label: string; text: string; date: string | null; page: number; bbox: IntakeRegion; source: 'rules' | 'model' }
export type PatientSummary = { id: string; name: string; date_of_birth: string | null; phone_last4: string | null; mrn: string | null; merged_into_id: string | null; created_at: string }
export type PatientMatch = { patient: PatientSummary; strength: 'strong' | 'possible'; reasons: string[] }
export type IntakeItemSummary = {
  id: string; channel: IntakeChannel; status: IntakeItemStatus; received_at: string; from_address: string | null; subject: string | null
  provider: string | null; parent_item_id: string | null; page_from: number | null; page_to: number | null
  document_count: number; page_count: number; patient_name: string | null; referral_type: string | null; several_patients?: number
  has_request_match: boolean; has_patient_match: boolean; routed_kind: 'new_referral' | 'attached' | 'request_reply' | null
  routed_referral_id: string | null; routed_request_id: string | null; dismissed_reason: string | null; dismissed_note: string | null
  handled_by: string | null; handled_at: string | null; extraction_problem: boolean
}
export type IntakeDocument = {
  id: string; filename: string; content_type: string; size_bytes: number; role: 'file' | 'email_body'
  extraction_status: string; extractor: string | null; page_count: number | null; first_page: number
  pages: Array<{ text: string; lines: Array<{ text: string; bbox: IntakeRegion }> }>
}
export type IntakeItemDetail = IntakeItemSummary & {
  documents: IntakeDocument[]
  extraction: { patients_found?: Array<{ name: string; page: number }>; fields?: Partial<Record<'patient_name' | 'date_of_birth' | 'mrn' | 'patient_phone' | 'referring_clinician' | 'referring_practice' | 'contact' | 'referral_question' | 'referral_type', IntakeField>>; results?: IntakeResult[] }
  suggestions: {
    patients?: PatientMatch[]; referral_type?: string | null
    requests?: Array<{ request_id: string; referral_id: string; patient_name: string; items: string[]; sent_at: string | null; reasons: string[] }>
    referrals?: Array<{ referral_id: string; referral_type: string; status: string; patient_name: string; received_at: string }>
  }
  children: IntakeItemSummary[]; dismiss_reasons: string[]; can_act: boolean
}
export type PatientDetail = {
  patient: PatientSummary
  /** `phase` and `next_step_now`: the same status words and next step the Patients list shows this reader. */
  referrals: Array<{ id: string; referral_type: string; status: string; received_at: string; phase?: ReferralPhase | null; next_step_now?: string | null; urgent?: boolean; urgent_source?: UrgentSource | null }>
  possible_duplicates: PatientMatch[]
  merges: Array<{ id: string; action: 'merge' | 'unmerge'; survivor_id: string; merged_id: string; referral_ids: string[]; reverses_id: string | null; reason: string | null; actor: string; created_at: string; undone?: boolean }>
}

const INTAKE = '/api/me/practice/intake'
const intakeItemPath = (id: string, action = '') => `${INTAKE}/items/${encodeURIComponent(id)}${action ? `/${action}` : ''}`
export const listIntakeItems = (view: 'open' | 'routed' | 'dismissed' | 'all' = 'open') => apiRequest<IntakeItemSummary[]>(`${INTAKE}/items?view=${view}`)
export const getIntakeItem = (id: string) => apiRequest<IntakeItemDetail>(intakeItemPath(id))
export const createReferralFromIntake = (id: string, referral: NewReferral, patientId: string | null) =>
  apiRequest<ReferralDetail>(intakeItemPath(id, 'create-referral'), json({ referral, patient_id: patientId }))
export const attachIntakeItem = (id: string, referralId: string) => apiRequest<ReferralDetail>(intakeItemPath(id, 'attach'), json({ referral_id: referralId }))
export const replyFromIntake = (id: string, requestId: string) => apiRequest<ReferralDetail>(intakeItemPath(id, 'reply'), json({ request_id: requestId }))
export const splitIntakeItem = (id: string, ranges: Array<[number, number]>) => apiRequest<IntakeItemDetail>(intakeItemPath(id, 'split'), json({ ranges }))
export const dismissIntakeItem = (id: string, reason: string, note: string) => apiRequest<IntakeItemDetail>(intakeItemPath(id, 'dismiss'), json({ reason, note: note || null }))
export const restoreIntakeItem = (id: string) => apiRequest<IntakeItemDetail>(intakeItemPath(id, 'restore'), json({}))
export const getPatient = (id: string) => apiRequest<PatientDetail>(`/api/me/practice/patients/${encodeURIComponent(id)}`)
export const mergePatient = (id: string, intoId: string, reason: string) =>
  apiRequest<PatientDetail>(`/api/me/practice/patients/${encodeURIComponent(id)}/merge`, json({ into_patient_id: intoId, reason: reason || null }))
export const undoPatientMerge = (mergeId: string, reason: string) =>
  apiRequest<PatientDetail>(`/api/me/practice/patient-merges/${encodeURIComponent(mergeId)}/undo`, json({ reason: reason || null }))

/** Manual upload into Intake: the first file makes an item; more files join it (one referral). */
export async function uploadIntakeFile(file: File, itemId?: string): Promise<IntakeItemDetail> {
  const response = await fetch(`${apiBaseUrl}${itemId ? intakeItemPath(itemId, 'files') : `${INTAKE}/items`}`, {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }),
    body: file,
    credentials: 'include',
  })
  if (!response.ok) return raise(response)
  const detail = await response.json() as IntakeItemDetail
  notifyPilotDataChanged()
  return detail
}

/** The received file as a short-lived object URL for the side-by-side preview (never a public link). */
export async function intakeDocumentUrl(documentId: string): Promise<string> {
  const response = await fetch(`${apiBaseUrl}${INTAKE}/documents/${encodeURIComponent(documentId)}`, { headers: await authHeaders(), credentials: 'include' })
  if (!response.ok) return raise(response)
  return URL.createObjectURL(await response.blob())
}

/* ---------------------------------------------------------------- network (run 5) */

/** A colleague in the practice's directory: added by NPI from the registry, or a clinician who referred
 * patients. `lamina.status`: public_page (a published Lamina page; Ask their agent) | none | unknown. */
export type NetworkColleague = {
  id: string | null; kind: 'added' | 'referrer'; name: string; npi: string | null; specialty: string; location: string | null
  provenance: string[]; lamina: { status: 'public_page' | 'none' | 'unknown'; slug: string | null }; removable: boolean
  /** ux-agent: referrals this colleague sent the practice (0 for an added colleague who hasn't). */
  referrals?: number; last_referral_at?: string | null
}
export type NetworkView = { groups: Array<{ specialty: string; colleagues: NetworkColleague[] }>; count: number }
export const getNetwork = () => apiRequest<NetworkView>('/api/me/practice/network')
export const addColleague = (npi: string) => apiRequest<NetworkView>('/api/me/practice/network/colleagues', json({ npi }))
export const removeColleague = (id: string) => apiRequest<NetworkView>(`/api/me/practice/network/colleagues/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* ------------------------------------------------- public (no account needed) */

export type PublicAnswer = { answer: string; category: string; in_scope: boolean; suggest_referral: boolean; fit: string | null; disclaimer: string }
export type PublicReferralInput = {
  sender: { name: string; practice?: string | null; contact?: string | null; npi?: string | null }
  patient: { name: string; date_of_birth?: string | null; phone?: string | null; insurance?: string | null }
  referral_type: string; reason: string; clinical_context?: string | null; sender_priority?: Priority | null; website?: string
}
export type SenderView = {
  practice: { name: string; phone: string | null; contact_email: string | null }
  referral: { patient_initials: string; referral_type: string; received_at: string; status: string; closed: boolean }
  requested_items: Array<{ label: string; key: string | null; received: boolean; state?: 'requested' | 'received' | 'verified' }>
  your_uploads: Array<{ filename: string; uploaded_at: string }>
  can_respond: boolean
}
const publicJson = (body: unknown): RequestInit => ({ ...json(body), credentials: 'omit' })
async function publicGet<T>(path: string): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, { credentials: 'omit' })
  if (!response.ok) return raise(response)
  return response.json() as Promise<T>
}
async function publicPost<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, body === undefined ? { method: 'POST', credentials: 'omit' } : publicJson(body))
  if (!response.ok) return raise(response)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
/* Public calls never attach the signed-in user's token: the public surface is anonymous by design. */
export const getPublicProfile = (slug: string) => publicGet<{ slug: string; version: number; profile: PublicSnapshot }>(`/api/public/p/${encodeURIComponent(slug)}`)
export const askPublicAgent = (slug: string, question: string, referralContext?: string) =>
  publicPost<PublicAnswer>(`/api/public/p/${encodeURIComponent(slug)}/ask`, { question, referral_context: referralContext || null })
export const markReferralStarted = (slug: string) => publicPost<void>(`/api/public/p/${encodeURIComponent(slug)}/referral-started`)
export const submitPublicReferral = (slug: string, referral: PublicReferralInput) =>
  publicPost<{ received: boolean; token: string | null; status_url: string | null; practice_name?: string }>(`/api/public/p/${encodeURIComponent(slug)}/referrals`, referral)
export const getSenderStatus = (token: string) => publicGet<SenderView>(`/api/public/r/${encodeURIComponent(token)}`)
export const respondAsSender = (token: string, message: string, items: Array<{ key: string; value: string; observed_date?: string | null }>) =>
  publicPost<SenderView>(`/api/public/r/${encodeURIComponent(token)}/response`, { message: message || null, items })
export async function uploadAsSender(token: string, file: File): Promise<SenderView> {
  const response = await fetch(`${apiBaseUrl}/api/public/r/${encodeURIComponent(token)}/documents`, {
    method: 'POST', credentials: 'omit',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
    body: file,
  })
  if (!response.ok) return raise(response)
  return response.json() as Promise<SenderView>
}
