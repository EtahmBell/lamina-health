/*
 * The referral page (design_references/referral_mockups): pure view logic, kept free of React so it
 * can be tested without a browser. One clear Next step for THIS reader, an organised referral, and
 * plain-language reasons. Every word about where the referral stands comes from the server's
 * `phase` (standing.referral_phase), the same words Home, Patients and Activity use.
 */
import type {
  CorrectionConflict, InformationRequest, Modality, Priority, ReferralAction, ReferralDetail, RequirementAssessment,
  TriageCorrection,
} from '../pilotApi.ts'
import { birthDateLabel, dateLabel, dayIn, timeStamp, whenLabel } from './dates.ts'
import { displayNames } from './names.ts'
import { visitTime, visitWhen } from './visit.ts'

export type Reader = { physician: boolean; doctor: string }
type History = ReferralDetail['history'][number]

const can = (actions: ReferralAction[], action: ReferralAction) => actions.includes(action)
const CLOSED = new Set(['accepted', 'redirected', 'declined'])

/* ------------------------------------------------------------------ the header */

export const firstName = (name: string) => displayNames(name).trim().split(/[\s,]+/)[0] || name

/** Whole years between a date of birth (YYYY-MM-DD) and today's practice-day. */
export function ageOn(dob: string | null | undefined, today: string): number | null {
  const born = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob ?? '')
  const now = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today)
  if (!born || !now) return null
  let age = Number(now[1]) - Number(born[1])
  if (now[2] + now[3] < born[2] + born[3]) age -= 1
  return age >= 0 && age < 130 ? age : null
}

const SEX_WORDS: Record<string, string> = { f: 'Female', female: 'Female', m: 'Male', male: 'Male', x: 'Another gender', other: 'Another gender' }

/** "74 · Female · Born Sep 9, 1952" -- only what the referral records. */
export function identityLine(patient: ReferralDetail['referral']['patient'], today: string): string {
  const age = ageOn(patient.date_of_birth, today)
  const sex = patient.sex ? SEX_WORDS[patient.sex.trim().toLowerCase()] ?? patient.sex.trim()[0].toUpperCase() + patient.sex.trim().slice(1) : null
  return [age !== null ? String(age) : null, sex, patient.date_of_birth ? `Born ${birthDateLabel(patient.date_of_birth)}` : null].filter(Boolean).join(' · ')
}

/** How the referral reached the practice: the intake channel when it came through Intake
 * ({ how: "fax" }), else how it was entered ({ entered: "entered by your team" }). */
export function arrival(detail: Pick<ReferralDetail, 'referral' | 'history'>): { how: string | null; entered: string | null } {
  const routed = detail.history.find((event) => event.event_type === 'intake_routed' && typeof event.metadata?.channel === 'string')
  const channel = routed?.metadata.channel as string | undefined
  if (channel === 'fax' || channel === 'email') return { how: channel, entered: null }
  if (channel) return { how: 'upload', entered: null }
  const source = detail.referral.source
  if (source === 'public_form') return { how: 'your referral form', entered: null }
  // Who entered it, by name (never an anonymous "your team").
  const first = detail.history.find((event) => event.autonomy === 'human' && (event.actor_role === 'staff' || event.actor_role === 'physician'))
  const who = first ? (first.actor_is_you ? 'you' : first.actor_name) : null
  return { how: null, entered: `entered${source === 'upload' ? ' with a document' : ''}${who ? ` by ${who}` : ' by hand'}` }
}

/** "today", "yesterday", "Nov 27" -- the practice's day. */
export function dayWord(iso: string, now: Date = new Date()): string {
  const when = whenLabel(iso, now)
  return when.startsWith('today') ? 'today' : when.startsWith('yesterday') ? 'yesterday' : `on ${dateLabel(iso)}`
}

/** "Referred by Dr. Casey Placeholder, Placeholder Family Medicine · received today by fax" */
export function referredLine(detail: Pick<ReferralDetail, 'referral' | 'history'>, now: Date = new Date()): string {
  const { sender, received_at: received } = detail.referral
  const { how, entered } = arrival(detail)
  return `Referred by ${sender.name}${sender.practice ? `, ${sender.practice}` : ''} · received ${dayWord(received, now)}${how ? ` ${how === 'your referral form' ? 'through' : 'by'} ${how}` : ''}${entered ? ` · ${entered}` : ''}`
}

const pages = (detail: Pick<ReferralDetail, 'referral'>) => detail.referral.documents.reduce((sum, doc) => sum + (doc.page_count ?? 0), 0)

/** "Today, 5:08 PM · fax, 4 pages" for the Reason section. */
export function receivedDetail(detail: Pick<ReferralDetail, 'referral' | 'history'>, now: Date = new Date()): string {
  const when = whenLabel(detail.referral.received_at, now)
  const { how, entered } = arrival(detail)
  const count = pages(detail)
  const pagesText = count ? `${count} page${count === 1 ? '' : 's'}` : ''
  return [when ? when[0].toUpperCase() + when.slice(1) : '', how ? `${how}${pagesText ? `, ${pagesText}` : ''}` : entered, how ? '' : pagesText].filter(Boolean).join(' · ')
}

export const urgencyText = (priority: Priority | null) =>
  priority ? `${{ routine: 'Routine', soon: 'Soon', urgent: 'Urgent' }[priority]}, as marked by the referrer` : 'Not marked by the referrer'

/* ------------------------------------------------------------------ Next step */

export type ActionId =
  | 'accept' | 'redirect' | 'decline' | 'type' | 'request' | 'ask_again' | 'mark_complete' | 'open_reply' | 'open_request'
  | 'ready' | 'flag' | 'tell' | 'check_records' | `verify:${string}` | 'request_packet' | 'attach'
  | 'schedule' | 'confirm_visit' | 'return_visit'
export type NextAction = { id: ActionId; label: string; primary: boolean }
export type Dot = 'done' | 'prepared' | 'received'
export type SettleLine = { full: string; slim: string; canResolve: boolean }
export type NextStepModel = {
  stage: string; dot: Dot; question: string
  /** "Lamina suggests **accept**: routine priority, in-person visit." -- `strong` is the bold word. */
  suggestion: { lead: string; strong?: string; rest?: string } | null
  /** ux-agent: the card's ONE line under the question ("Lamina: accept · routine · in-person."). */
  line?: string
  /** A person's correction to Lamina's suggestion, on its own quiet line ("Corrected to in-person."). */
  note?: string | null
  why: boolean; settle: SettleLine | null; actions: NextAction[]
  /** Not shown on the card (ux-agent): what happens and what doesn't, said in the pop-ups and confirmations. */
  footnote: string | null; then: string | null
  /** The decision column (board 46): Lamina's suggestion as separate choices ("Accept", "Soon", "In person"). */
  choices?: string[] | null
}

const MODALITY_WORDS: Record<Modality, string> = { in_person: 'in-person visit', econsult: 'eConsult', either: 'in-person or eConsult', unspecified: 'visit type not set' }
const FIELD_WORDS: Record<string, string> = { fit: 'fit', suggested_priority: 'priority', suggested_modality: 'visit type' }
const VALUE_WORDS: Record<string, string> = {
  in_person: 'in-person', econsult: 'eConsult', either: 'either', unspecified: 'not set', routine: 'routine', soon: 'soon', urgent: 'urgent',
  strong: 'strong fit', possible: 'possible fit', outside_scope: 'outside scope', unknown: 'unknown',
}
export const valueWord = (value: string) => VALUE_WORDS[value] ?? value.replace(/_/g, ' ')
export const fieldWord = (field: string) => FIELD_WORDS[field] ?? field.replace(/_/g, ' ')

const listText = (items: string[]) => items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
/** An item label inside a sentence: "Thyroid ultrasound" -> "thyroid ultrasound"; acronyms ("TSH", "HbA1c") stay. */
export const inSentence = (label: string) => /^[A-Z][a-z]/.test(label) && !/^[A-Z][a-z]+[A-Z0-9]/.test(label.split(' ')[0]) ? label.charAt(0).toLowerCase() + label.slice(1) : label
const itemsText = (labels: string[]) => listText(labels.map(inSentence))
/** "Dr. Placeholder’s office" from "Dr. Casey Placeholder (E2E)"; the practice name otherwise. */
export const officeOf = (detail: Pick<ReferralDetail, 'referral'>) => {
  const words = detail.referral.sender.name.replace(/\([^)]*\)/g, ' ').trim().split(/\s+/).filter(Boolean)
  const last = [...words].reverse().find((word) => /^[A-Za-z][A-Za-z'’-]+$/.test(word) && !/^(md|do|np|pa|phd|dr\.?)$/i.test(word))
  return /^dr\.?$/i.test(words[0] ?? '') && last ? `Dr. ${last}’s office` : (detail.referral.sender.practice || 'the referring office')
}
const lowerType = (type: string) => type.charAt(0).toLowerCase() + type.slice(1)
const capitalFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The conflict line: a correction and a newer rule disagree (one line; "Correct it" opens the choice as a pop-up). */
export function settleLine(conflicts: CorrectionConflict[] | undefined, reader: Reader): SettleLine | null {
  const conflict = conflicts?.[0]
  if (!conflict) return null
  const field = fieldWord(conflict.field)
  const more = (conflicts?.length ?? 0) > 1 ? ` (and ${conflicts!.length - 1} more)` : ''
  if (!reader.physician) {
    return { full: `An earlier correction and a newer rule disagree on ${field}${more}.`, slim: `${reader.doctor} is correcting the ${field}.`, canResolve: false }
  }
  // One line (v3 mockup 1): who said what, and the choice, are in the "Correct it" pop-up.
  const correction = conflict.corrected_by_you === false ? 'An earlier correction' : 'Your earlier correction'
  const rule = conflict.rule_by_you === false ? 'the newer rule' : 'your newer rule'
  return { full: `${correction} and ${rule} disagree on ${field}${more}.`, slim: `Correct the ${field} first.`, canResolve: conflict.can_resolve !== false }
}

function suggestionOf(detail: ReferralDetail, reader: Reader): NextStepModel['suggestion'] {
  const triage = detail.effective_triage
  const type = lowerType(detail.referral.referral_type)
  const who = reader.physician ? 'your' : `${reader.doctor}’s`
  if (!triage) return { lead: 'Lamina hasn’t triaged this referral yet.' }
  const rest = `${triage.suggested_priority} priority, ${MODALITY_WORDS[triage.suggested_modality]}.`
  if (triage.next_step === 'confirm_referral_type') return { lead: `Lamina needs the referral type confirmed before it can apply ${who} rule.` }
  if (triage.fit === 'strong') return { lead: 'Lamina suggests ', strong: 'accept', rest: `: ${rest}` }
  if (triage.fit === 'possible') return { lead: 'Lamina: ', strong: 'possible fit · your call', rest: `. It may fit ${who} ${type} rule; ${rest}` }
  if (triage.fit === 'outside_scope') return { lead: 'Lamina suggests ', strong: 'redirect', rest: `: outside ${who} stated scope.` }
  return { lead: `Lamina has no suggestion yet: there’s no rule for ${type} referrals.` }
}

const decisionActions = (actions: ReferralAction[], primaryAccept: boolean): NextAction[] => can(actions, 'accept') ? [
  { id: 'accept', label: 'Accept', primary: primaryAccept },
  { id: 'redirect', label: 'Redirect', primary: false },
  { id: 'decline', label: 'Decline', primary: false },
] : []

/** Exactly one filled button: the first one marked primary wins; with none marked, the first. */
export function onePrimary(actions: NextAction[]): NextAction[] {
  const index = Math.max(0, actions.findIndex((action) => action.primary))
  return actions.map((action, i) => ({ ...action, primary: actions.length > 0 && i === index }))
}

type Task = Omit<NextStepModel, 'stage' | 'dot' | 'why' | 'settle'>

/** The paperwork task for the current phase (staff, or a physician practising without staff). */
export function paperworkTask(detail: ReferralDetail, reader: Reader): Task | null {
  const { referral, allowed_actions: actions } = detail
  const first = firstName(referral.patient.name)
  const office = officeOf(detail)
  const doctor = reader.physician ? 'you' : reader.doctor
  const decides = reader.physician ? 'Then: your decision.' : `Then: ready for ${reader.doctor}’s decision.`
  const requirements = detail.recommendation?.requirements ?? []
  const reported = requirements.filter((item) => item.state === 'sender_reported')
  const missing = detail.recommendation?.missing_items ?? []
  const requests = (detail.information_requests ?? []).filter((request) => request.status !== 'cancelled')
  const partial = requests.find((request) => request.status === 'partially_resolved')
  const draft = requests.find((request) => request.status === 'draft')
  const out = requests.find((request) => request.status === 'sent' || request.status === 'approved')
  const key = detail.phase?.key
  const ready: NextAction[] = can(actions, 'mark_ready') && !reader.physician ? [{ id: 'ready', label: `Ready for ${reader.doctor}`, primary: false }] : []
  const flag: NextAction[] = can(actions, 'escalate') && !reader.physician ? [{ id: 'flag', label: `Flag for ${reader.doctor}`, primary: false }] : []
  const askAgainNote = '“Ask again” prepares a request for you to check. Nothing is sent until you send it.'
  if (detail.effective_triage?.next_step === 'confirm_referral_type' && can(actions, 'set_referral_type')) {
    return { question: 'Which of the referral types is this?', suggestion: { lead: `Submitted as “${referral.submitted_referral_type ?? referral.referral_type}”. Confirming it lets Lamina use the right rule.` },
      actions: [{ id: 'type', label: 'Confirm referral type', primary: true }], footnote: 'The original wording is kept.', then: 'Then: Lamina re-checks the referral against that rule.' }
  }
  if (partial) {
    // ux-agent (mockup 03): a partial reply opens first; Mark complete and Ask again sit side by side.
    const notIn = missing.filter((item) => !reported.some((r) => r.label === item))
    const lead = notIn.length ? `${capitalFirst(itemsText(notIn))} ${notIn.length === 1 ? 'is' : 'are'} still missing.`
      : reported.length ? `${capitalFirst(itemsText(reported.map((item) => item.label)))} came in, not verified yet.` : 'The reply came in.'
    return {
      question: `Check the reply from ${office}`,
      suggestion: { lead },
      actions: [
        { id: 'open_reply', label: 'Open the reply', primary: true },
        { id: 'mark_complete', label: 'Mark complete', primary: false },
        ...(can(actions, 'request_information') ? [{ id: 'ask_again' as const, label: 'Ask again', primary: false }] : []),
        // What came in still needs a person to check it: Verify stays one click away.
        ...(can(actions, 'verify_item') ? reported.map((item): NextAction => ({ id: `verify:${item.key}`, label: `Verify ${item.label}`, primary: false })) : []),
      ],
      footnote: askAgainNote, then: decides,
    }
  }
  if (reported.length > 0 && can(actions, 'verify_item')) {
    return {
      question: `Check the reply from ${office}`,
      suggestion: { lead: `${office[0].toUpperCase()}${office.slice(1)} sent ${itemsText(reported.map((item) => item.label))}. Check each value against what they sent.` },
      actions: [
        ...reported.map((item, index): NextAction => ({ id: `verify:${item.key}`, label: `Verify ${item.label}`, primary: index === 0 })),
        { id: 'open_reply', label: 'Open the reply', primary: false },
        ...(partial && can(actions, 'request_information') && missing.filter((item) => !reported.some((r) => r.label === item)).length ? [{ id: 'ask_again' as const, label: 'Ask again', primary: false }] : []),
      ],
      footnote: 'Verifying records that you checked it. Nothing is sent.', then: decides,
    }
  }
  if (draft) {
    return {
      question: `Send the request to ${office}`,
      suggestion: { lead: `A request for ${itemsText(draft.items.map((item) => item.label))} is prepared, not sent.` },
      actions: [{ id: 'open_request', label: 'Open the request', primary: true }, ...ready, ...flag],
      footnote: 'Nothing is sent until you approve it.', then: `Then: ${office} replies here, through a secure link.`,
    }
  }
  if (out && key === 'waiting_office') {
    return {
      question: `Waiting on ${office}`,
      suggestion: { lead: `Asked for ${itemsText(out.items.map((item) => item.label))}${out.sent_at ? ` ${dayWord(out.sent_at)}` : ''}.` },
      actions: [{ id: 'open_request', label: 'Open the request', primary: false }, ...ready, ...flag],
      footnote: 'Lamina shows the reply here when it arrives.', then: decides,
    }
  }
  if (missing.length > 0 && can(actions, 'request_information') && !out) {
    return {
      question: `Ask ${office} for what’s missing`,
      suggestion: { lead: `Missing: ${listText(missing)}.` },
      actions: [{ id: 'request', label: 'Prepare a request', primary: true }, ...ready, ...flag],
      footnote: '“Prepare a request” prepares it for you to check. Nothing is sent until you send it.', then: decides,
    }
  }
  if (!reader.physician && (key === 'to_check' || key === 'missing_info') && (ready.length || flag.length)) {
    const standing = detail.standing
    const lead = standing?.complete ? `Everything ${reader.doctor}’s rule asks for is here.`
      : standing?.no_requirements ? `${reader.doctor}’s ${lowerType(referral.referral_type)} rule doesn’t list required items.`
      : standing?.readiness_text ?? 'Check what came in.'
    return {
      question: `Check ${first}’s referral`,
      suggestion: { lead },
      actions: [...ready.map((action) => ({ ...action, primary: true })), ...flag],
      footnote: `“Ready” says the paperwork is done. ${doctor[0].toUpperCase()}${doctor.slice(1)} still decides.`, then: decides,
    }
  }
  return null
}

/** The one Next step for this reader, with the card's one line (ux-agent). */
export function nextStepModel(detail: ReferralDetail, reader: Reader): NextStepModel {
  const model = nextStepBase(detail, reader)
  return { ...model, line: cardLine(detail, model), note: correctionNote(detail, model), choices: suggestionChoices(detail, model) }
}

const LINE_VERB: Record<string, string> = { strong: 'accept', possible: 'possible fit · your call', outside_scope: 'redirect' }
const LINE_MODALITY: Record<Modality, string> = { in_person: 'in-person', econsult: 'eConsult', either: 'in-person or eConsult', unspecified: 'visit type not set' }

/** "Lamina: accept · routine · in-person." for a decision; otherwise the task's own short sentence. */
export function cardLine(detail: ReferralDetail, model: NextStepModel): string {
  const triage = detail.effective_triage
  // What LAMINA suggested (its recommendation), never a person's correction presented as Lamina's.
  const own = detail.recommendation
  const decision = model.actions[0]?.id === 'accept'
  if (decision && triage && own && LINE_VERB[own.fit] && triage.next_step !== 'confirm_referral_type') {
    const line = `Lamina: ${LINE_VERB[own.fit]} · ${own.suggested_priority} · ${LINE_MODALITY[own.suggested_modality]}.`
    return line
  }
  const suggestion = model.suggestion
  return suggestion ? `${suggestion.lead}${suggestion.strong ?? ''}${suggestion.rest ?? ''}` : ''
}

/** When the triage in force differs from Lamina's suggestion: "Corrected to soon priority, in-person." (its own line). */
/** No referral packet yet: no document attached and nothing the office sent as structured items. */
export function noPacket(detail: ReferralDetail): boolean {
  return detail.packet?.status === 'no_documents' && (detail.referral.submitted_items ?? []).length === 0
}

export function correctionNote(detail: ReferralDetail, model: NextStepModel): string | null {
  const triage = detail.effective_triage
  const own = detail.recommendation
  const accepts = model.actions.some((action) => action.id === 'accept')
  // The physician may decide while staff are still checking; one quiet line says so.
  const decideNow = accepts && detail.phase?.key === 'to_check' && detail.phase.owner !== 'you' ? 'You can decide now or wait for them.' : null
  const changed = triage && own && accepts ? [
    own.suggested_priority !== triage.suggested_priority ? `${triage.suggested_priority} priority` : null,
    own.suggested_modality !== triage.suggested_modality ? LINE_MODALITY[triage.suggested_modality] : null,
  ].filter(Boolean) : []
  const parts = [changed.length ? `Corrected to ${changed.join(', ')}.` : null, decideNow].filter(Boolean)
  return parts.length ? parts.join(' ') : null
}

function nextStepBase(detail: ReferralDetail, reader: Reader): NextStepModel {
  const { referral, allowed_actions: actions } = detail
  const first = firstName(referral.patient.name)
  const phase = detail.phase
  // No referral packet yet -- no document attached, nothing the office sent as structured items, and nothing asked
  // for: the card says so, shows no triage suggestion it can't support, and offers what fits (ask for it, attach it).
  // A referral whose office sent its information as structured items has a packet: its suggestion rests on them.
  const openRequest = (detail.information_requests ?? []).some((request) => ['draft', 'approved', 'sent', 'partially_resolved'].includes(request.status))
  if (!CLOSED.has(referral.status) && noPacket(detail) && !openRequest) {
    const settle = settleLine(detail.correction_conflicts, reader)
    const ask: NextAction[] = can(actions, 'request_information') ? [{ id: 'request_packet', label: 'Ask for the packet', primary: true }] : []
    const attach: NextAction[] = can(actions, 'upload_document') ? [{ id: 'attach', label: 'Attach the packet', primary: ask.length === 0 }] : []
    const others: NextAction[] = reader.physician ? decisionActions(actions, false)
      : [...(can(actions, 'mark_ready') ? [{ id: 'ready' as const, label: `Ready for ${reader.doctor}`, primary: false }] : []),
        ...(can(actions, 'escalate') ? [{ id: 'flag' as const, label: `Flag for ${reader.doctor}`, primary: false }] : [])]
    return {
      stage: phase?.label ?? referral.status, dot: 'prepared', settle, why: Boolean(detail.recommendation),
      question: reader.physician ? `See ${first} for ${lowerType(referral.referral_type)}?` : `Get ${first}’s referral packet`,
      suggestion: { lead: 'No referral packet yet.' },
      actions: onePrimary([...ask, ...attach, ...others]),
      footnote: '“Ask for the packet” prepares a request for you to check. Nothing is sent until you send it.',
      then: reader.physician ? 'Then: Lamina reads the packet against your rule.' : `Then: Lamina reads the packet against ${reader.doctor}’s rule.`,
    }
  }
  const partialIn = (detail.information_requests ?? []).some((request) => request.status === 'partially_resolved') && (detail.sender_responses ?? []).length > 0
  // The shared phase words, plus what the reader needs to read them right: a physician can decide while staff
  // are still checking; a partial reply has come in while the office still owes the rest.
  // ux-agent: one phrase everywhere. A physician reading a referral staff are still checking sees the
  // shared phase words ("Staff still checking"), as on Home, Patients, the record and the assistant.
  const stage = (phase?.label ?? referral.status) + (partialIn && phase?.key === 'waiting_office' ? ' · partial reply in' : '')
  const key = phase?.key ?? ''
  const dot: Dot = key === 'verify_reply' || (partialIn && key === 'waiting_office') ? 'received' : key === 'request_to_send' ? 'prepared' : 'done'
  const settle = CLOSED.has(referral.status) ? null : settleLine(detail.correction_conflicts, reader)
  const hasStaff = detail.has_staff ?? false
  const base = { stage, dot, settle, why: Boolean(detail.recommendation) }
  const notice = detail.office_notification
  if (CLOSED.has(referral.status)) {
    const decided = referral.disposition
    const by = detail.signoff?.actor_name
    const when = decided ? dayWord(decided.at) : ''
    const word = referral.status === 'accepted' ? 'Accepted' : referral.status === 'redirected' ? `Redirected to ${decided?.redirect_to ?? 'another service'}` : 'Declined'
    const reason = decided?.reason?.trim().replace(/[.\s]+$/, '')
    const lead = `${word}${by ? ` by ${by}` : ''}${when ? ` ${when}` : ''}${reason ? ` — “${reason}.”` : '.'}`
    if (notice?.state === 'not_sent') {
      return { ...base, why: false, question: `Let ${officeOf(detail)} know`, suggestion: { lead: `${lead} ${officeOf(detail)[0].toUpperCase()}${officeOf(detail).slice(1)} hasn’t been told yet.` },
        actions: [{ id: 'tell', label: 'Tell the referring office', primary: true }],
        footnote: 'Lamina doesn’t send this. Send it the usual way, then mark it sent.', then: 'Then: nothing else is open on this referral.' }
    }
    if (referral.status === 'accepted') return { ...base, ...visitStep(detail, reader, lead, hasStaff) }
    return { ...base, question: word, suggestion: { lead: `${lead}${notice?.state === 'sent' ? ` The referring office was told${notice.by_name ? ` by ${notice.by_name}` : ''}.` : ''}` },
      actions: [], footnote: null, then: null }
  }
  // Staff: once they handed it over (ready, flagged) it is the physician's move; the page
  // says so plainly; the request panels below stay usable.
  const physicianMove = !reader.physician && ['ready', 'flagged'].includes(key)
  const task = physicianMove ? null : paperworkTask(detail, reader)
  // "Check the records" when the match is strong, or when there is no other task (never a fourth button).
  const duplicate = !reader.physician && detail.possible_duplicate && (detail.possible_duplicate.strength === 'strong' || !task)
    && (task?.actions.length ?? 0) < 3 ? { id: 'check_records' as const, label: 'Check the records', primary: false } : null
  if (!reader.physician) {
    if (duplicate && (key === 'to_check' || key === 'missing_info')) {
      return { ...base, question: `Check whether ${first} already has a record`, suggestion: { lead: `${first}’s details match ${detail.possible_duplicate!.count === 1 ? 'another patient record' : `${detail.possible_duplicate!.count} other patient records`}. Records are never merged automatically.` },
        actions: onePrimary([{ ...duplicate, primary: true }, ...(task?.actions ?? []).map((action) => ({ ...action, primary: false }))]),
        footnote: 'Merging is reversible and recorded in the history.', then: task?.then ?? `Then: ready for ${reader.doctor}’s decision.` }
    }
    if (task) return { ...base, ...task, actions: onePrimary([...task.actions, ...(duplicate ? [duplicate] : [])]) }
    // The physician's move: nothing for staff to do here (said plainly).
    const waiting = key === 'conflict' ? `Waiting for ${reader.doctor} to correct a disagreement`
      : key === 'fit_question' ? `Waiting for ${reader.doctor} to answer a fit question`
      : key === 'flagged' ? `Flagged for ${reader.doctor}`
      : `Waiting for ${reader.doctor}’s decision`
    const handoff = referral.handoff
    const lead = handoff ? `${handoff.kind === 'ready' ? 'Marked ready' : 'Flagged'}${handoff.note ? ` — “${handoff.note}”` : ''}.` : `${reader.doctor} decides fit, priority and visit type.`
    return { ...base, question: waiting, suggestion: { lead }, actions: duplicate ? [{ ...duplicate, primary: true }] : [],
      footnote: `${reader.doctor} makes the final accept, redirect or decline decision.`, then: `Then: if ${reader.doctor} accepts, you book ${first} in your scheduler.` }
  }
  // Physician.
  const typeQuestion = detail.effective_triage?.next_step === 'confirm_referral_type' && can(actions, 'set_referral_type')
  const question = typeQuestion ? 'Which of your referral types is this?'
    : key === 'fit_question' ? `Is ${first}’s referral in scope for you?`
    : `See ${first} for ${lowerType(referral.referral_type)}?`
  const missing = detail.recommendation?.missing_items ?? []
  const then = hasStaff ? `Then: your staff book ${first} in your scheduler.` : `Then: book ${first} in your scheduler.`
  const decide = decisionActions(actions, true)
  // A physician without staff does the paperwork too: the paperwork task leads, the decision stays one click away.
  if (!hasStaff && task && !typeQuestion) {
    return { ...base, question: task.question, suggestion: suggestionOf(detail, reader), actions: onePrimary([...task.actions, ...decide.map((action) => ({ ...action, primary: false }))]),
      footnote: task.footnote, then: task.then }
  }
  const lead: NextAction[] = typeQuestion ? [{ id: 'type', label: 'Confirm referral type', primary: true }] : []
  return {
    ...base, question, suggestion: suggestionOf(detail, reader),
    actions: onePrimary([...lead, ...decide.map((action) => ({ ...action, primary: !typeQuestion && action.primary }))]),
    footnote: missing.length ? `You can decide now; accepting doesn’t request ${itemsText(missing)}. Nothing goes out until you decide.`
      : 'Your decision signs off the triage. Nothing goes to the referring office until you decide.',
    then,
  }
}

/* ------------------------------------------------------------------ Why Lamina suggests this */

type Voice = { your: string; Your: string; youSee: string; you: string }
const voiceOf = (reader: Reader): Voice => reader.physician
  ? { your: 'your', Your: 'Your', youSee: 'you see', you: 'you' }
  : { your: `${reader.doctor}’s`, Your: `${reader.doctor}’s`, youSee: `${reader.doctor} sees`, you: reader.doctor }

const quoted = (value: unknown) => `“${String(value ?? '').trim()}”`

/** One rationale item as a plain sentence (null when it is bookkeeping, e.g. how a type matched). */
export function plainReason(item: { code?: string | null; params?: Record<string, unknown>; text?: string; statement: string }, type: string, reader: Reader): string | null {
  const v = voiceOf(reader)
  const p = item.params ?? {}
  const t = lowerType(String(p.referral_type ?? type))
  switch (item.code) {
    case 'fit_match': return `${quoted(capital(String(p.phrase ?? '').trim()))} matches what ${v.your} ${t} rule says ${v.youSee}.`
    case 'type_accepted': return `${v.Your === 'Your' ? 'You see' : `${reader.doctor} sees`} ${t} referrals, and nothing in this one is outside ${v.your} scope.`
    case 'outside_match': return `The referral mentions ${quoted(p.phrase)}, which ${v.your} ${t} rule lists as outside ${v.your} scope.`
    case 'outside_partial': return `Part of the referral looks like ${quoted(p.phrase)}, which ${v.your} rule lists as outside ${v.your} scope. Worth a look.`
    case 'out_of_scope': return `${v.Your} ${t} rule marks these referrals as out of scope.`
    case 'case_by_case': return `${v.Your === 'Your' ? 'You decide' : `${reader.doctor} decides`} ${t} referrals case by case.`
    case 'no_fit_match': return `${v.Your} ${t} rule applies, but nothing in the referral clearly matches what it says ${v.youSee} or don’t.`
    case 'no_rule': return `There’s no confirmed rule for ${t} referrals yet, so Lamina can’t judge fit or completeness.`
    case 'type_unconfirmed': return `${quoted(p.submitted)} isn’t one of ${v.your} referral types yet, so no rule was applied.`
    case 'type_matched': return null
    case 'requirements_complete': return `Everything ${v.your} rule requires is here and recent enough.`
    case 'requirements_none': return `${v.Your} rule lists no required items, so completeness wasn’t checked.`
    case 'urgency_match': return `The referral mentions ${quoted(p.phrase)}, an urgency signal in ${v.your} rule.`
    case 'default_modality': return `${v.Your} rule sets the visit type to ${valueWord(String(p.modality ?? ''))}.`
    default: {
      const text = (item.text ?? item.statement ?? '').trim()
      return text ? (/[.!?]$/.test(text) ? text : `${text}.`) : null
    }
  }
}

export type WhyModel = { headline: string; why: string[]; reliedOn: string[]; technical: string }

const VERB: Record<string, string> = { strong: 'Accept', possible: 'Possible fit · your call', outside_scope: 'Redirect', unknown: 'No suggestion yet' }

/** "Why Lamina suggests this": one line, 2–4 plain sentences, what it relied on, technical details. */
export function whyModel(detail: ReferralDetail, reader: Reader, now: Date = new Date()): WhyModel | null {
  const recommendation = detail.recommendation
  const triage = detail.effective_triage
  if (!recommendation || !triage) return null
  const v = voiceOf(reader)
  const type = detail.referral.referral_type
  const headline = [VERB[triage.fit] ?? 'Review', `${triage.suggested_priority} priority`, MODALITY_WORDS[triage.suggested_modality]].join(' · ')
  const reasons = recommendation.rationale
  const fit = reasons.filter((item) => ['fit_match', 'type_accepted', 'outside_match', 'outside_partial', 'out_of_scope', 'case_by_case', 'no_fit_match', 'no_rule', 'type_unconfirmed'].includes(item.code ?? ''))
  const other = reasons.filter((item) => !fit.includes(item) && item.code !== 'type_matched' && item.code !== 'default_modality' && item.code !== 'requirement_open')
  const sentences: string[] = []
  for (const item of [...fit.slice(0, 1), ...other]) {
    const sentence = plainReason(item, type, reader)
    if (sentence && !sentences.includes(sentence)) sentences.push(sentence)
  }
  const urgent = reasons.some((item) => item.code === 'urgency_match')
  if (!urgent && triage.suggested_priority === 'routine') sentences.splice(Math.min(1, sentences.length), 0, 'Nothing in the packet asks for urgent review, so priority is routine.')
  const missing = recommendation.missing_items
  if (missing.length) sentences.push(`Still missing: ${listText(missing)}.`)
  const corrections = detail.corrections ?? []
  for (const correction of latestCorrections(corrections)) {
    const conflict = (detail.correction_conflicts ?? []).find((item) => item.field === correction.field)
    const who = correction.actor_name && reader.physician && corrections.length && isMine(correction, detail) ? 'you' : correction.actor_name
    sentences.push(`${capital(fieldWord(correction.field))} is ${valueWord(correction.to)} because ${who} corrected it.${conflict ? ` ${v.Your} rule alone would allow ${valueWord(conflict.rule_value)}.` : ''}`)
  }
  const why = sentences.slice(0, 4)
  if (why.length < 2 && reasons.length) {
    const extra = reasons.map((item) => plainReason(item, type, reader)).find((sentence) => sentence && !why.includes(sentence))
    if (extra) why.push(extra)
  }
  const reliedOn: string[] = []
  const rules = new Map<string, string>()
  for (const item of recommendation.statements_used ?? []) {
    if (!item.drives || rules.has(item.rule_id)) continue
    rules.set(item.rule_id, `${item.referral_type} rule, version ${item.version}${item.rule_phrase ? ` · ${confirmedBy(item.rule_phrase)}` : ''}`)
  }
  if (!rules.size) {
    for (const item of reasons) {
      if (item.source.rule_id && item.source.rule_version && !rules.has(item.source.rule_id)) rules.set(item.source.rule_id, `${type} rule, version ${item.source.rule_version}`)
    }
  }
  reliedOn.push(...rules.values())
  for (const correction of latestCorrections(corrections)) {
    reliedOn.push(`${isMine(correction, detail) && reader.physician ? 'Your' : `${correction.actor_name}’s`} correction to ${firstName(detail.referral.patient.name)}’s ${fieldWord(correction.field)} · ${whenLabel(correction.created_at, now)}`)
  }
  const cited = new Map<string, Set<number>>()
  for (const item of reasons) {
    if (item.source.kind === 'document' && item.source.document_id) {
      const set = cited.get(item.source.document_id) ?? new Set<number>()
      if (item.source.page) set.add(item.source.page)
      cited.set(item.source.document_id, set)
    }
  }
  for (const document of detail.referral.documents) {
    const pagesCited = cited.get(document.id)
    if (pagesCited?.size) reliedOn.push(`${document.filename}, ${pagesCited.size === 1 ? 'page' : 'pages'} ${[...pagesCited].sort((a, b) => a - b).join(', ')}`)
    else if (!cited.size && document.extraction_status === 'extracted') reliedOn.push(`${document.filename}${document.page_count ? `, ${document.page_count === 1 ? 'page 1' : `pages 1–${document.page_count}`}` : ''}`)
  }
  if (!detail.referral.documents.length) reliedOn.push('The referral as entered (no documents attached)')
  const technical = `Rules snapshot ${recommendation.rules_snapshot_id} · ${recommendation.generator === 'deterministic' ? 'deterministic rule checks · no model used for this triage' : `rule checks + model-proposed evidence (${recommendation.model_id ?? 'model'})`}`
  return { headline, why, reliedOn, technical }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
/** "the practice’s Osteoporosis rule (confirmed by Dr. X, v2)" -> "confirmed by Dr. X"; "your … rule (v2)" -> "your own rule". */
function confirmedBy(phrase: string): string {
  const match = /confirmed by ([^,)]+)/.exec(phrase)
  if (match) return `confirmed by ${match[1]}`
  if (/^your /i.test(phrase)) return 'your own rule'
  const owner = /^(.+?)’s /.exec(phrase)
  return owner ? `${owner[1]}’s own rule` : 'practice rule'
}
function latestCorrections(corrections: TriageCorrection[]): TriageCorrection[] {
  const byField = new Map<string, TriageCorrection>()
  for (const correction of corrections) byField.set(correction.field, correction)
  return [...byField.values()]
}
function isMine(correction: TriageCorrection, detail: ReferralDetail): boolean {
  return detail.history.some((event) => event.event_type === 'triage_corrected' && event.actor_is_you && event.created_at === correction.created_at)
    || (detail.correction_conflicts ?? []).some((conflict) => conflict.field === correction.field && conflict.corrected_by_you)
}

/* ------------------------------------------------------------------ the sections */

export type ChecklistRow = { key: string; label: string; word: 'Received' | 'Partly received' | 'Missing' | 'Not provided'; tone: 'done' | 'received' | 'open'; detail: string; requirement: RequirementAssessment }

/** The rule's required (and helpful) items, each received / partly received / missing, with how it was resolved. */
export function checklistRows(detail: ReferralDetail): ChecklistRow[] {
  // ux-agent: the words come from the server's Checklist rows when present -- the SAME rows the
  // assistant reads, so its answer can never disagree with this section.
  const server = new Map((detail.checklist ?? []).map((row) => [row.key, row.word]))
  return checklistRowsLocal(detail).map((row) => server.has(row.key) ? { ...row, word: server.get(row.key)! } : row)
}

function checklistRowsLocal(detail: ReferralDetail): ChecklistRow[] {
  const requests = detail.information_requests ?? []
  return (detail.recommendation?.requirements ?? []).map((requirement) => {
    const asked = requests.find((request) => request.status !== 'cancelled' && request.items.some((item) => item.key === requirement.key || item.label === requirement.label))
    const document = requirement.evidence?.document_id ? detail.referral.documents.find((doc) => doc.id === requirement.evidence?.document_id) : null
    const where = document ? `${document.filename}${requirement.evidence?.page ? `, p.${requirement.evidence.page}` : ''}` : null
    const submitted = detail.referral.submitted_items.find((item) => item.key === requirement.key)
    if (requirement.state === 'satisfied') {
      const how = submitted?.verified_by ? `verified by ${submitted.verified_by}` : where ? `from ${where}` : submitted?.source === 'sender' ? 'sent by the referring office' : 'recorded with the referral'
      return { key: requirement.key, label: requirement.label, word: 'Received', tone: 'done', detail: capital(how), requirement }
    }
    if (requirement.state === 'sender_reported') return { key: requirement.key, label: requirement.label, word: 'Partly received', tone: 'received', detail: 'Sent by the referring office · not verified yet', requirement }
    if (requirement.state === 'proposed_from_document') {
      // A dated result outside the rule's window is said here, not only once the form is open.
      const window = requirement.window_status === 'outside' ? ` · Outside the window. ${requirement.window_note ?? 'Older than the rule allows'}` : requirement.window_status === 'undated' && requirement.window_note ? ` · ${requirement.window_note}` : ''
      return { key: requirement.key, label: requirement.label, word: 'Partly received', tone: 'received', detail: `May be in ${where ?? 'a document'} · to confirm${window}`, requirement }
    }
    if (requirement.state === 'optional_missing') return { key: requirement.key, label: `${requirement.label} (helpful)`, word: 'Not provided', tone: 'open', detail: 'Helpful, not required', requirement }
    return { key: requirement.key, label: requirement.label, word: 'Missing', tone: 'open',
      detail: asked ? `${asked.status === 'draft' ? 'In a request prepared' : 'Asked for'} ${asked.sent_at ? dayWord(asked.sent_at) : dayWord(asked.created_at)}` : 'Not requested yet', requirement }
  })
}

export type RequestRow = { id: string; when: string; text: string; stage: string; dot: Dot; request?: InformationRequest }

const REQUEST_STAGE: Record<InformationRequest['status'], [string, Dot]> = {
  draft: ['Prepared · not sent', 'prepared'], approved: ['Approved · not sent', 'prepared'], sent: ['Sent', 'done'],
  partially_resolved: ['Sent · partly answered', 'done'], resolved: ['Resolved', 'done'], cancelled: ['Cancelled', 'prepared'],
}

/** What was asked of the referring office and what came back, newest first, each at its true stage. */
export function requestRows(detail: ReferralDetail, labelOf: (key: string, label?: string | null) => string = (key, label) => label ?? key.replace(/_/g, ' ')): RequestRow[] {
  const office = officeOf(detail)
  const partly = (detail.information_requests ?? []).some((request) => request.status === 'partially_resolved')
  const rows: Array<RequestRow & { at: string }> = []
  for (const request of detail.information_requests ?? []) {
    const at = request.sent_at ?? request.created_at
    const [stage, dot] = REQUEST_STAGE[request.status]
    rows.push({ id: request.id, at, when: timeStamp(at), text: `Request for ${listText(request.items.map((item) => item.label))}, to ${office}`, stage, dot, request })
  }
  for (const response of detail.sender_responses ?? []) {
    const items = response.items.map((item) => labelOf(item.key, item.label))
    rows.push({ id: response.id, at: response.created_at, when: timeStamp(response.created_at), text: items.length ? `Reply: ${listText(items)}` : `Reply: ${response.message ?? 'a message'}`, stage: partly ? 'Received · partial' : 'Received', dot: 'received' })
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at)).map(({ at: _at, ...row }) => row)
}

/* ------------------------------------------------------------------ History */

export type HistoryRow = { key: string; when: string; sentence: string; who: string; event: History }

const metaText = (event: History, key: string) => typeof event.metadata?.[key] === 'string' ? event.metadata[key] as string : null

/** One recorded event as a plain sentence. The reader's own actions say "You …"; anyone else's
 * are said without a subject, because the row already names who did it ("Document attached · Front desk"). */
export function historySentence(event: History, reader: Reader, labelOf: (key: string) => string = (key) => key.replace(/_/g, ' ')): string {
  const you = Boolean(event.actor_is_you)
  const doctor = reader.physician ? 'you' : reader.doctor
  const summary = event.summary ? event.summary.charAt(0).toLowerCase() + event.summary.slice(1) : null
  const asked = summary ? summary.replace(/^asked for /, '').replace(/ · .*$/, '') : null
  const items = () => {
    const keys = Array.isArray(event.metadata?.keys) ? event.metadata.keys as string[] : typeof event.metadata?.key === 'string' ? [event.metadata.key as string] : []
    return keys.length ? listText(keys.map(labelOf)) : null
  }
  const pick = (mine: string, theirs: string) => you ? mine : theirs
  switch (event.event_type) {
    case 'referral_triaged': return 'Lamina triaged the referral'
    case 'recommendation_generated': return 'Lamina prepared its suggestion'
    case 'recommendation_changed':
    case 'recommendation_changed_after_approval': {
      const cause = event.metadata?.cause as { text?: string; trigger_differs?: boolean } | undefined
      const trigger = cause?.trigger_differs && typeof event.metadata?.requested_by_name === 'string' ? `, re-checked by ${event.metadata.requested_by_name}` : ''
      const causeText = cause?.text && reader.physician && cause.text.startsWith(`${reader.doctor} `) ? `you${cause.text.slice(reader.doctor.length)}` : cause?.text
      return `Lamina’s suggestion changed${causeText ? ` because ${causeText}${trigger}` : ''}`
    }
    case 'triage_corrected': {
      const changes = event.metadata?.changes as Record<string, { to?: string }> | undefined
      const parts = Object.entries(changes ?? {}).map(([field, change]) => [fieldWord(field), valueWord(String(change?.to ?? ''))])
      if (!parts.length) return pick('You corrected the triage', 'Triage corrected')
      return you ? `You corrected ${listText(parts.map(([field, value]) => `the ${field} to ${value}`))}`
        : capital(listText(parts.map(([field, value]) => `${field} corrected to ${value}`)))
    }
    case 'correction_conflict_resolved': return metaText(event, 'choice') === 'apply_rule' ? pick('You applied the newer rule', 'Newer rule applied') : pick('You kept the correction', 'Correction kept')
    case 'intake_routed': return `Referral received ${metaText(event, 'channel') ? `by ${metaText(event, 'channel')}` : 'through Intake'}`
    case 'referral_received': return 'Referral received'
    case 'staff_entered': return pick('You entered the referral', 'Referral entered')
    case 'information_requested':
    case 'missing_information_request_created': return `${pick('You prepared a request', 'Request prepared')}${asked ? ` for ${asked}` : ''} · not sent`
    case 'missing_information_request_sent': return `${pick('You sent the request', 'Request sent')}${asked ? ` for ${asked}` : ''}`
    case 'missing_information_request_edited': return pick('You edited the request', 'Request edited')
    case 'missing_information_request_cancelled': return pick('You cancelled a request', 'Request cancelled')
    case 'missing_information_resolved': return pick('You marked the request complete', 'Request marked complete')
    case 'missing_information_detected': return `Missing information found${missingList(event)}`
    case 'sender_response_received': return `The referring office replied${summary ? `: ${summary.replace(/^sent /, '')}` : ''}`
    case 'sender_document_received': return 'The referring office sent a document'
    case 'referral_item_verified': return `${pick('You verified', 'Verified')} ${items() ?? 'an item'}`
    case 'referral_item_recorded': return `${pick('You recorded', 'Recorded')} ${items() ?? 'an item'}`
    case 'referral_marked_ready': return `${pick('You marked it ready', 'Marked ready')} for ${doctor}${summary ? ` (${summary.replace(/^marked ready while /, '')})` : ''}`
    case 'referral_escalated': return `${pick('You flagged it', 'Flagged')} for ${doctor}`
    case 'referral_accepted': return pick('You accepted the referral', 'Referral accepted')
    case 'referral_redirected': return pick('You redirected the referral', 'Referral redirected')
    case 'referral_declined': return pick('You declined the referral', 'Referral declined')
    case 'referring_office_notified': return pick('You told the referring office (outside Lamina)', 'Referring office told (outside Lamina)')
    case 'document_uploaded': return pick('You attached a document', 'Document attached')
    case 'document_confirmed': return pick('You confirmed what a document shows', 'Document evidence confirmed')
    case 'document_viewed': return pick('You opened a document', 'Document opened')
    case 'referral_type_set': return pick('You confirmed the referral type', 'Referral type confirmed')
    case 'referral_status_changed': {
      const to = metaText(event, 'to')
      return to ? `Status moved to ${STATUS_WORDS[to] ?? to.replace(/_/g, ' ')}` : 'Status changed'
    }
    case 'referral_became_ready': return `Ready for ${doctor === 'you' ? 'your' : `${doctor}’s`} review`
    default: return fallbackLabel(event)
  }
}

const STATUS_WORDS: Record<string, string> = {
  received: 'received', triaged: 'triaged', needs_information: 'waiting on information', ready_for_review: 'ready for the physician',
  accepted: 'accepted', redirected: 'redirected', declined: 'declined',
}
const missingList = (event: History) => {
  const items = event.metadata?.missing_items ?? event.metadata?.items
  return Array.isArray(items) && items.length ? `: ${listText(items.map(String))}` : ''
}

function fallbackLabel(event: History): string {
  const words = event.event_type.replace(/_/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : event.event_type
}

/** Newest first; exact duplicates (the same sentence, actor and minute) shown once. Opening a
 * document is audit, not history: it stays in the full audit log. */
export function historyRows(history: History[], reader: Reader, now: Date = new Date(), labelOf?: (key: string) => string): HistoryRow[] {
  const rows: HistoryRow[] = []
  const seen = new Set<string>()
  const newest = [...history].reverse().filter((event) => !['document_viewed', 'document_link_issued', 'referral_status_changed'].includes(event.event_type))
    .map((event, index) => ({ event, index })).sort((a, b) => b.event.created_at.localeCompare(a.event.created_at) || a.index - b.index).map((entry) => entry.event)
  for (const [index, event] of newest.entries()) {
    // Lamina's own bookkeeping: "prepared its suggestion" in the same minute as "triaged" is one step.
    if (event.event_type === 'recommendation_generated' && newest.some((other) => other.event_type === 'referral_triaged' && minute(other.created_at) === minute(event.created_at))) continue
    const sentence = historySentence(event, reader, labelOf)
    const who = event.actor_name || (event.autonomy === 'automatic' ? 'Lamina' : 'A practice member')
    const key = `${sentence}|${who}|${minute(event.created_at)}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ key: `${key}|${index}`, when: historyWhen(event.created_at, now), sentence, who, event })
  }
  return rows
}

const minute = (iso: string) => iso.slice(0, 16)
/** "Today, 5:09 PM" / "Yesterday, 9:12 AM" / "Nov 27, 9:12 AM" / "Nov 27, 2025": the shared timestamp (dates.timeStamp). */
export function historyWhen(iso: string, now: Date = new Date()): string {
  return timeStamp(iso, now)
}

export const HISTORY_VISIBLE = 3

/* ------------------------------------------------------------------ Clinical summary */

export const PACKET_GROUPS: Array<{ category: string; label: string }> = [
  { category: 'history', label: 'Relevant history' }, { category: 'medications', label: 'Medications' },
  { category: 'results', label: 'Recent results' }, { category: 'allergies', label: 'Allergies' },
]

export type PacketFact = NonNullable<ReferralDetail['packet']>['facts'][number]
/** The packet's facts by group, in the mockup's order; facts without a page never appear. */
export function packetGroups(facts: PacketFact[]): Array<{ label: string; facts: PacketFact[] }> {
  return PACKET_GROUPS.map((group) => ({ label: group.label, facts: facts.filter((fact) => fact.category === group.category && Number.isInteger(fact.page) && fact.page >= 1) }))
    .filter((group) => group.facts.length > 0)
}
/** The referrer's own question, quoted, if the packet has one. */
export const referrerQuestion = (facts: PacketFact[]) => facts.find((fact) => fact.category === 'question' && fact.page >= 1) ?? null

/** Today's date in the practice's zone, for ages. */
export const practiceToday = (now: Date = new Date()) => dayIn(now)

/* ------------------------------------------------------------------ v3 referral page */

/** The one Small line under the patient's name (board 46): "52 · Male · Born Mar 18, 1974 · from Dr. Lianne Cha (Fictional)". */
export function headerLine(detail: Pick<ReferralDetail, 'referral'>, today: string): string {
  const identity = identityLine(detail.referral.patient, today)
  const sender = detail.referral.sender.name.trim()
  return [identity, sender ? `from ${sender}` : ''].filter(Boolean).join(' · ')
}

/** Pages across the referral's documents (0 when no document reports a page count). */
export const packetPageCount = (detail: Pick<ReferralDetail, 'referral'>) => pages(detail)

/** "From the referral packet, 4 pages." -- the line under the clinical summary. */
export function packetNote(detail: Pick<ReferralDetail, 'referral'>): string {
  const count = pages(detail)
  return count ? `From the referral packet, ${count} page${count === 1 ? '' : 's'}.` : 'From the referral packet.'
}

/** A document row's second line: "4 pages · uploaded Dec 28" ("faxed", "emailed"; the size when the page count is unknown). */
export function documentLine(document: ReferralDetail['referral']['documents'][number], detail: Pick<ReferralDetail, 'referral' | 'history'>): string {
  const count = document.page_count ?? 0
  const size = count ? `${count} page${count === 1 ? '' : 's'}` : `${Math.max(1, Math.round(document.size_bytes / 1024))} KB`
  const { how } = arrival(detail)
  const verb = how === 'fax' ? 'faxed' : how === 'email' ? 'emailed' : 'uploaded'
  const read = document.extraction_status === 'extracted' ? '' : 'not read automatically'
  return [size, `${verb} ${dateLabel(document.uploaded_at)}`, read].filter(Boolean).join(' · ')
}

/** The sections of the referral page, in reading order (the "On this page" list). */
export const REFERRAL_SECTIONS = [
  { id: 'ref-reason', label: 'Reason' }, { id: 'ref-clinical', label: 'Clinical summary' }, { id: 'ref-checklist', label: 'Checklist' },
  { id: 'ref-requests', label: 'Requests' }, { id: 'ref-documents', label: 'Documents' }, { id: 'ref-contacts', label: 'Contacts' },
  { id: 'ref-history', label: 'History' },
] as const

/**
 * Which section the "On this page" dot marks: the last section whose top has scrolled to within
 * `offset` px of the top of the scroll area; the first one before any has; the last one once the page
 * is scrolled to the bottom (a short last section can never reach the top).
 */
export function currentSection(tops: Array<{ id: string; top: number }>, offset: number, atBottom: boolean): string | null {
  if (tops.length === 0) return null
  if (atBottom) return tops[tops.length - 1].id
  let current = tops[0].id
  for (const { id, top } of tops) if (top <= offset) current = id
  return current
}

/* ------------------------------------------------------------------ the quiet referral page (board 46) */

/** The Received chip: "Yesterday, 4:01 AM · 4 pages". */
/** The Received chip: the day only ("Dec 28 · 4 pages", "Today · 4 pages", "Yesterday · 4 pages"). */
export function receivedChip(detail: Pick<ReferralDetail, 'referral'>, now: Date = new Date()): string {
  const count = pages(detail)
  const day = timeStamp(detail.referral.received_at, now).replace(/, \d{1,2}:\d{2}\s?[AP]M$/, '')
  return [day, count ? `${count} page${count === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')
}

/** The exact time, on hover and focus (History keeps it too): "Received Dec 28, 8:48 PM". */
export function receivedTip(detail: Pick<ReferralDetail, 'referral'>, now: Date = new Date()): string {
  const stamp = timeStamp(detail.referral.received_at, now)
  return stamp ? `Received ${stamp}` : ''
}

export type UrgencyChip = { tone: 'urgent' | 'soon' | 'routine'; text: string; tip: string }
const NO_URGENCY_BY_LAMINA = 'Lamina doesn’t set urgency.'
/**
 * The Urgency chip. "Urgent" ONLY from the two explicit sources Home uses (a physician's confirmed
 * rule, or the referring office: backend/pilot/urgency.py); "Soon" and "Routine" are what the referring
 * office marked; nothing marked reads "Not marked". Lamina never sets urgency, and the tip says who did.
 */
export function urgencyChip(detail: Pick<ReferralDetail, 'referral' | 'urgent' | 'urgent_source'>): UrgencyChip {
  const source = detail.urgent_source
  if (detail.urgent === true && source && (source.kind === 'physician_rule' || source.kind === 'referring_office') && source.text.trim()) {
    return { tone: 'urgent', text: 'Urgent', tip: `${source.text.trim().replace(/[.\s]+$/, '')}. ${NO_URGENCY_BY_LAMINA}` }
  }
  const marked = detail.referral.sender_priority
  if (marked === 'soon') return { tone: 'soon', text: 'Soon', tip: `Marked soon by the referring office. ${NO_URGENCY_BY_LAMINA}` }
  if (marked === 'routine' || marked === 'urgent') return { tone: 'routine', text: 'Routine', tip: `Marked routine by the referring office. ${NO_URGENCY_BY_LAMINA}` }
  return { tone: 'routine', text: 'Not marked', tip: `The referring office didn’t mark urgency. ${NO_URGENCY_BY_LAMINA}` }
}

export type StatusPill = { text: string; note: string | null }
/**
 * The pill under the title: the hand-off event in its own words ("Marked ready by Front desk · Today,
 * 5:56 AM"), with the note behind "see note". Only when there is such an event, and never once decided.
 */
export function statusPill(detail: Pick<ReferralDetail, 'referral' | 'history'>, reader: Reader, now: Date = new Date()): StatusPill | null {
  const { referral } = detail
  if (CLOSED.has(referral.status)) return null
  const handoff = referral.handoff
  const types = handoff?.kind === 'ready' ? ['referral_marked_ready'] : ['referral_escalated']
  const event = [...detail.history].reverse().find((item) => types.includes(item.event_type))
  const who = event ? (event.actor_is_you ? 'you' : event.actor_name || 'a practice member') : null
  if (handoff) {
    const what = handoff.kind === 'ready' ? 'Marked ready' : `Flagged for ${reader.physician ? 'you' : reader.doctor}`
    return { text: [`${what}${who ? ` by ${who}` : ''}`, timeStamp(handoff.at, now)].filter(Boolean).join(' · '), note: handoff.note?.trim() || null }
  }
  if (referral.escalated_at) {
    return { text: [`Flagged for ${reader.physician ? 'you' : reader.doctor}${who ? ` by ${who}` : ''}`, timeStamp(referral.escalated_at, now)].filter(Boolean).join(' · '), note: referral.escalation_note?.trim() || null }
  }
  return null
}

export const SCHEDULE_FOOT = 'Front desk books it in your EHR and confirms here. Lamina doesn’t book in your EHR.'

/**
 * An accepted referral's next step is its visit (a scheduling hand-off inside the practice; Lamina books
 * nothing). Physician: Schedule (or Schedule again once sent back); then "Visit requested · not confirmed";
 * then the booked time. Staff: confirm the booking or send it back. Without staff the physician books it
 * and records it.
 */
function visitStep(detail: ReferralDetail, reader: Reader, lead: string, hasStaff: boolean): Pick<NextStepModel, 'question' | 'suggestion' | 'actions' | 'footnote' | 'then'> {
  const first = firstName(detail.referral.patient.name)
  const visit = detail.visit ?? null
  const scheduler = visit?.sent_to ?? 'Front desk'
  const foot = hasStaff ? SCHEDULE_FOOT.replace('Front desk', scheduler === 'staff' ? 'Staff' : scheduler) : 'Book it in your EHR, then record the time here. Lamina doesn’t book in your EHR.'
  if (visit?.status === 'confirmed' && visit.confirmed_time) {
    return { question: 'Visit booked', suggestion: { lead: `${visitTime(visit.confirmed_time)} · confirmed by ${visit.outcome_by_name ?? scheduler}.` }, actions: [], footnote: null, then: null }
  }
  if (visit?.status === 'requested') {
    const by = visit.requested_by_name ?? reader.doctor
    if (!reader.physician || !hasStaff) {
      return { question: `Schedule ${first}`, suggestion: { lead: `${visitWhen(visit)} requested by ${reader.physician ? 'you' : by}${visit.note ? ` — “${visit.note}”` : ''}. Book it in your EHR, then confirm it here.` },
        actions: [{ id: 'confirm_visit', label: 'Confirm booking', primary: true }, ...(hasStaff ? [{ id: 'return_visit' as const, label: 'Send back', primary: false }] : [])],
        footnote: 'Lamina doesn’t book in your EHR or contact the patient.', then: null }
    }
    return { question: 'Visit requested', suggestion: { lead: `${visitWhen(visit)} · sent to ${scheduler}, not confirmed yet.` }, actions: [], footnote: foot, then: null }
  }
  if (!reader.physician) {
    return { question: visit?.status === 'returned' ? `Sent back to ${reader.doctor}` : `Waiting for ${reader.doctor} to ask for a visit`, suggestion: { lead }, actions: [], footnote: null, then: null }
  }
  const back = visit?.status === 'returned'
  return { question: back ? `Schedule ${first} again` : `Schedule ${first}`,
    suggestion: { lead: back ? `${visit!.outcome_by_name ?? scheduler} sent it back${visit!.outcome_note ? `: “${visit!.outcome_note}”` : '.'}` : lead },
    actions: [{ id: 'schedule', label: 'Schedule', primary: true }], footnote: foot, then: null }
}

/** The referrer's note, only when it says something the reason doesn't. */
export function referrerNote(detail: Pick<ReferralDetail, 'referral' | 'packet'>): string | null {
  const question = referrerQuestion(detail.packet?.facts ?? [])
  if (!question) return null
  const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const note = squash(question.text)
  const reason = squash(detail.referral.reason ?? '')
  return note && !reason.includes(note) && !note.includes(reason) ? question.text : null
}

export type SummaryRow = { key: string; label: string; value: string; date?: string; fact?: PacketFact }
export const SUMMARY_ROWS = 5
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const RESULT_LINE = /^(.+?)\s+(\d{1,2})\/(\d{1,2})\/(\d{4}):\s*(.+)$/
const RESULT_LINE_ISO = /^(.+?)\s+(\d{4})-(\d{2})-(\d{2}):\s*(.+)$/
const STOP_WORDS = new Set(['recent', 'function', 'home', 'log', 'the', 'and', 'for', 'level', 'test', 'results', 'result', 'value', 'within', 'months', 'days'])
const tokensOf = (label: string) => label.toLowerCase().replace(/[()]/g, ' ').split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !STOP_WORDS.has(word))

/**
 * The Clinical summary (board 46): at most five rows, from the facts already extracted from the packet,
 * nothing inferred. Results the referral type's rule asks for first, then current treatment, other notable
 * findings, and allergies (always). A result written "HbA1c 11/26/2026: 9.6 %" reads "9.6 %" with its date
 * in Small; the same result at several dates reads "7.1 % → 9.6 %", latest date. The rest: "Show all".
 */
export function summaryRows(facts: PacketFact[], requirements: Array<{ label: string }> = [], max = SUMMARY_ROWS): { top: SummaryRow[]; rest: SummaryRow[] } {
  const paged = facts.filter((fact) => Number.isInteger(fact.page) && fact.page >= 1)
  const results = new Map<string, { label: string; values: Array<{ value: string; date: string; fact: PacketFact }>; facts: PacketFact[] }>()
  const loose: SummaryRow[] = []
  for (const fact of paged.filter((item) => item.category === 'results')) {
    // "HbA1c 11/26/2026: 9.6 %" or "Vitamin D 2026-09-14: 22 ng/mL"
    const us = RESULT_LINE.exec(fact.text.trim())
    const iso = us ? null : RESULT_LINE_ISO.exec(fact.text.trim())
    if (!us && !iso) { loose.push({ key: `r-${loose.length}`, label: 'Result', value: fact.text, fact }); continue }
    const [label, month, day, year, value] = us ? [us[1], us[2], us[3], us[4], us[5]] : [iso![1], iso![3], iso![4], iso![2], iso![5]]
    const key = label.trim().toLowerCase()
    const group = results.get(key) ?? { label: label.trim(), values: [], facts: [] }
    group.values.push({ value: value.trim(), date: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`, fact })
    group.facts.push(fact)
    results.set(key, group)
  }
  const resultRow = (group: { label: string; values: Array<{ value: string; date: string; fact: PacketFact }> }, key: string): SummaryRow => {
    const sorted = [...group.values].sort((a, b) => a.date.localeCompare(b.date))
    const first = sorted[0]; const last = sorted[sorted.length - 1]
    const [, m, d] = last.date.split('-').map(Number)
    return { key: `res-${key}`, label: group.label, value: sorted.length > 1 && first.value !== last.value ? `${first.value} → ${last.value}` : last.value,
      date: `${sorted.length > 1 ? 'latest ' : ''}${MONTHS[m - 1]} ${d}`, fact: last.fact }
  }
  const wanted = requirements.map((item) => tokensOf(item.label)).filter((tokens) => tokens.length)
  const asked: SummaryRow[] = []
  const otherResults: SummaryRow[] = []
  for (const [key, group] of results) {
    const words = tokensOf(group.label)
    const rank = wanted.findIndex((tokens) => tokens.some((token) => words.includes(token)))
    const row = resultRow(group, key)
    if (rank >= 0) asked.push({ ...row, key: `${String(rank).padStart(2, '0')}|${row.key}` })
    else otherResults.push(row)
  }
  asked.sort((a, b) => a.key.localeCompare(b.key))
  const meds = paged.filter((fact) => fact.category === 'medications')
  const treatment: SummaryRow[] = meds.length ? [{ key: 'treatment', label: 'Treatment', value: meds.map((fact) => fact.text).join(', '), fact: meds[0] }] : []
  const history = paged.filter((fact) => fact.category === 'history').map((fact, index): SummaryRow => ({ key: `h-${index}`, label: 'History', value: fact.text, fact }))
  const allergyFacts = paged.filter((fact) => fact.category === 'allergies')
  const allergies: SummaryRow[] = allergyFacts.length ? [{ key: 'allergies', label: 'Allergies', value: allergyFacts.map((fact) => fact.text).join(', '), fact: allergyFacts[0] }] : []
  if (!paged.length) return { top: [], rest: [] }
  // Fill the five: what the rule asks for, then treatment, then other findings; allergies always last.
  const room = Math.max(0, max - allergies.length)
  const order = [...asked, ...treatment, ...history, ...otherResults, ...loose]
  const top = [...order.slice(0, room), ...allergies].map((row) => ({ ...row, key: row.key.replace(/^\d+\|/, '') }))
  const rest = order.slice(room).map((row) => ({ ...row, key: row.key.replace(/^\d+\|/, '') }))
  return { top, rest }
}

/** "Checklist · 3 of 3 in": items received, of the items the rule lists. */
export function checklistCount(rows: ChecklistRow[]): { done: number; total: number } {
  // Every item the rule lists, except a helpful one that simply wasn't sent.
  const counted = rows.filter((row) => row.word !== 'Not provided')
  return { done: counted.filter((row) => row.word === 'Received').length, total: counted.length }
}

/** A calendar date ("2026-11-26") as "Nov 26" (the year only when it isn't this practice-year). */
export function calendarDay(value: string | null | undefined, today: string = practiceToday()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '')
  if (!match) return ''
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}${match[1] !== today.slice(0, 4) ? `, ${match[1]}` : ''}`
}

/**
 * A received checklist item's one Small line: "From Cha Family Medicine · verified by Front desk · Nov 26".
 * The words are the server's own provenance ("Verified — sent by …, verified by …, dated …", with the people
 * and the office already named), only re-punctuated; nothing is added.
 */
export function checklistLine(row: ChecklistRow, today: string = practiceToday()): string {
  const text = (row.requirement.detail || '').trim()
  if (row.word !== 'Received' || !/^Verified\s*[—-]\s*/.test(text)) return row.detail
  const parts = text.replace(/^Verified\s*[—-]\s*/, '').split(/,\s+(?=(?:verified by|dated|entered by|recorded by|sent by|confirmed)\b)/)
    .map((part) => part.replace(/^sent by /, 'from ').replace(/^dated (\d{4}-\d{2}-\d{2})$/, (_m, day: string) => calendarDay(day, today)))
  return capital(parts.filter(Boolean).join(' · '))
}

const CHOICE_MODALITY: Record<Modality, string> = { in_person: 'In person', econsult: 'eConsult', either: 'In person or eConsult', unspecified: 'Visit type not set' }
/** The decision's suggestion as its separate choices ("Accept", "Soon", "In person"), from Lamina's own recommendation. */
export function suggestionChoices(detail: ReferralDetail, model: Pick<NextStepModel, 'actions'>): string[] | null {
  const own = detail.recommendation
  const triage = detail.effective_triage
  if (model.actions[0]?.id !== 'accept' || !triage || !own || !LINE_VERB[own.fit] || triage.next_step === 'confirm_referral_type') return null
  return [capital(LINE_VERB[own.fit]), capital(own.suggested_priority), CHOICE_MODALITY[own.suggested_modality]]
}
