import type { HomeItem, HomeProjection } from '../pilotApi.ts'

/**
 * Calm Home: present everything waiting on the reader, but not all at once.
 *
 * - Everything waiting on the reader lives here, in exactly one place: the Home list and what the
 *   rehaul put in the Activity inbox (drafts, replies, offices to tell, received documents).
 * - At most three plain rows. Fit questions never take a row of their own while there's other work:
 *   they are ONE entry ("4 fit questions"), answered one at a time in a pop-up.
 * - Everything else is one line ("Also waiting: ...") plus "See all N", grouped by kind with counts.
 * Nothing is dropped: every item is in a row, in the line, or in the See-all pop-up (one click).
 */
export const ROW_LIMIT = 3

export type GroupId = 'decisions' | 'fit' | 'agent' | 'paperwork' | 'checks' | 'requests' | 'replies' | 'duplicates' | 'office' | 'intake'
export type Voice = { physician: boolean; doctor: string }
export type Row = { key: string; item: HomeItem | null; name: string; reason: string; action: string; group: GroupId; fitCount?: number }
export type Group = { id: GroupId; title: string; items: Array<{ key: string; item: HomeItem; name: string; reason: string; action: string }> }
export type Phrase = { group: GroupId; text: string }
export type CalmHome = { total: number; rows: Row[]; fit: HomeItem[]; also: Phrase[]; setAside: number; groups: Group[] }

const FIT_KINDS = new Set(['learning_question', 'triage_uncertain'])
const AGENT_KINDS = new Set(['setup', 'setup_rules', 'proposed_learning', 'readiness_review', 'capability_notice', 'capability_returned'])

/** Everything waiting on the reader: the Home list, the old inbox, and drafts to send -- each once. */
export function waitingItems(home: HomeProjection | null, extra: HomeItem[] = []): HomeItem[] {
  if (!home) return extra
  const all = [...extra, ...home.needs_you, ...home.prepared]
  const seen = new Set<string>()
  return all.filter((item) => {
    const key = itemKey(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export const itemKey = (item: HomeItem): string =>
  `${item.kind}-${item.referral_id ?? item.question_id ?? item.proposal_id ?? item.title}`

export function groupOf(item: HomeItem, voice: Voice): GroupId {
  if (FIT_KINDS.has(item.kind)) return 'fit'
  if (AGENT_KINDS.has(item.kind)) return 'agent'
  if (voice.physician) {
    return ['ready_for_review', 'correction_conflict', 'triage_review'].includes(item.kind) ? 'decisions' : 'paperwork'
  }
  switch (item.kind) {
    case 'draft_request': case 'request_missing': return 'requests'
    case 'verify_sender_information': return 'replies'
    case 'possible_duplicate': return 'duplicates'
    case 'notify_office': return 'office'
    case 'intake_waiting': return 'intake'
    default: return 'checks'
  }
}

export function groupTitle(id: GroupId, voice: Voice): string {
  return {
    decisions: 'Your decisions', fit: 'Fit questions', agent: voice.physician ? 'Your agent' : `${voice.doctor}’s agent`,
    paperwork: 'Messages and paperwork', checks: 'Referrals to check', requests: 'Requests to send', replies: 'Replies to verify',
    duplicates: 'Possible duplicates', office: 'Tell the referring office', intake: 'Received documents',
  }[id]
}
const GROUP_ORDER: GroupId[] = ['decisions', 'checks', 'fit', 'requests', 'replies', 'duplicates', 'office', 'intake', 'paperwork', 'agent']

const between = (text: string, start: string, end: string): string | null => {
  const from = text.indexOf(start)
  if (from === -1) return null
  const rest = text.slice(from + start.length)
  const to = end ? rest.indexOf(end) : -1
  return (to === -1 ? rest : rest.slice(0, to)).trim() || null
}
const afterType = (detail?: string) => (detail ?? '').split(' · ').slice(1).join(' · ')

/** The row's two lines: a serif name (the patient, or the thing) and one short reason. */
export function rowText(item: HomeItem, voice: Voice): { name: string; reason: string } {
  const patient = item.patient_name ?? (item.kind === 'draft_request' ? between(item.title, 'Information request for ', '')
    : item.kind === 'verify_sender_information' ? between(item.title, 'Verify what the referring office sent for ', '')
    : item.kind === 'confirm_evidence' ? between(item.title, 'Confirm what ', '’s documents show') : null)
  const duplicateNote = (item.detail ?? '').includes('possible duplicate record') ? ' · possible duplicate record, staff checking' : ''
  switch (item.kind) {
    case 'ready_for_review': return { name: patient ?? item.title, reason: `${item.status ?? 'Ready for your decision'}${duplicateNote}` }
    case 'correction_conflict': return { name: patient ?? item.title, reason: 'Your correction differs from a newer rule' }
    case 'triage_review': return { name: patient ?? item.title, reason: voice.physician ? `Triaged and waiting for your decision${duplicateNote}` : `Check it and mark it ready for ${voice.doctor}` }
    case 'triage_uncertain': return { name: patient ?? item.title, reason: 'Fit question: your rules don’t clearly cover it' }
    case 'request_missing': return { name: patient ?? item.title, reason: afterType(item.detail) || 'Missing information · nothing requested yet' }
    case 'confirm_evidence': return { name: patient ?? item.title, reason: 'Confirm what the documents show' }
    case 'verify_sender_information': return { name: patient ?? item.title, reason: 'Verify what the referring office sent' }
    case 'notify_office': return { name: patient ?? item.title, reason: `${/decline/i.test(item.title) ? 'Declined' : 'Redirected'} · tell the referring office (Lamina doesn’t send this)` }
    case 'draft_request': return { name: patient ?? item.title, reason: voice.physician ? 'Request drafted · needs your OK to send' : 'Request ready to send' }
    case 'possible_duplicate': {
      const other = between(item.title, ' and ', ' are the same patient')
      return { name: patient ?? item.title, reason: `${other ? `May be the same patient as ${other}` : 'May be a duplicate record'} · nothing merged until confirmed` }
    }
    case 'learning_question': return { name: 'A question from your agent', reason: item.title }
    case 'capability_returned': case 'capability_notice':
      if (/ went back to shadow$/.test(item.title)) return { name: item.title.replace(/ went back to shadow$/, ': paused'), reason: 'Your agent stopped after “this was wrong” flags · review them to turn it back on' }
      return { name: item.title, reason: item.detail ?? '' }
    case 'intake_waiting': return { name: 'Received documents', reason: `${item.title.replace(/ waiting in Intake$/, '')} waiting in Intake` }
    default: return patient ? { name: patient, reason: item.status ?? item.detail ?? item.title } : { name: item.title, reason: item.detail ?? '' }
  }
}

/** Three rows, one line for the rest, and the See-all groups -- from the same list. */
export function calmHome(items: HomeItem[], voice: Voice, later: string[] = [], limit = ROW_LIMIT): CalmHome {
  const fit = items.filter((item) => groupOf(item, voice) === 'fit')
  // Patient work leads; notes about the agent itself come after it (still listed, never dropped).
  const active = items.filter((item) => groupOf(item, voice) !== 'fit' && !later.includes(itemKey(item)))
    .map((item, index) => ({ item, index, agent: groupOf(item, voice) === 'agent' ? 1 : 0 }))
    .sort((a, b) => a.agent - b.agent || a.index - b.index).map((entry) => entry.item)
  const setAside = items.filter((item) => later.includes(itemKey(item)) && groupOf(item, voice) !== 'fit').length
  const toRow = (item: HomeItem): Row => ({ key: itemKey(item), item, ...rowText(item, voice), action: item.action ?? 'Open', group: groupOf(item, voice) })
  const rows: Row[] = active.slice(0, limit).map(toRow)
  const fitAsRow = fit.length > 0 && rows.length < limit
  if (fitAsRow) {
    rows.push({ key: 'fit-questions', item: null, name: fit.length === 1 ? 'One fit question' : `${countWord(fit.length)} fit questions`, group: 'fit', fitCount: fit.length,
      reason: fit.length === 1 ? 'A referral or pattern your rules don’t clearly cover' : 'Referrals and patterns your rules don’t clearly cover', action: 'Answer' })
  }
  const rest = active.slice(limit)
  const also: Phrase[] = []
  if (fit.length && !fitAsRow) also.push({ group: 'fit', text: `${fit.length} fit ${fit.length === 1 ? 'question' : 'questions'}` })
  const byGroup = new Map<GroupId, HomeItem[]>()
  for (const item of rest) byGroup.set(groupOf(item, voice), [...(byGroup.get(groupOf(item, voice)) ?? []), item])
  for (const id of GROUP_ORDER) {
    const list = byGroup.get(id)
    if (list?.length) also.push({ group: id, text: phraseFor(id, list, voice) })
  }
  const groups: Group[] = GROUP_ORDER.map((id) => ({
    id, title: groupTitle(id, voice),
    items: items.filter((item) => groupOf(item, voice) === id).map((item) => ({ key: itemKey(item), item, ...rowText(item, voice), action: item.action ?? 'Open' })),
  })).filter((group) => group.items.length > 0)
  return { total: items.length, rows, fit, also, setAside, groups }
}

function phraseFor(id: GroupId, list: HomeItem[], voice: Voice): string {
  const n = list.length
  const one = n === 1
  if (id === 'agent') {
    if (one) {
      const kind = list[0].kind
      const whose = voice.physician ? 'your agent’s' : `${voice.doctor}’s agent’s`
      if (kind === 'readiness_review') return `${whose} readiness review`
      if (kind === 'setup' || kind === 'setup_rules') return `finishing ${whose} setup`
      if (kind === 'proposed_learning') return `a suggestion for ${voice.physician ? 'your agent' : `${voice.doctor}’s agent`}`
      return `a note about ${voice.physician ? 'your agent' : `${voice.doctor}’s agent`}`
    }
    return `${n} things for ${voice.physician ? 'your agent' : `${voice.doctor}’s agent`}`
  }
  const words: Record<Exclude<GroupId, 'agent' | 'fit'>, [string, string]> = {
    decisions: ['more decision', 'more decisions'], paperwork: ['message or request', 'messages and requests'],
    checks: ['more referral to check', 'more referrals to check'], requests: ['request to send', 'requests to send'],
    replies: ['reply to verify', 'replies to verify'], duplicates: ['duplicate check', 'duplicate checks'],
    office: ['office to tell', 'offices to tell'], intake: ['batch of received documents', 'batches of received documents'],
  }
  if (id === 'fit') return `${n} fit ${one ? 'question' : 'questions'}`
  const [singular, plural] = words[id]
  return `${n} ${one ? singular : plural}`
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
export const countWord = (n: number) => (n < WORDS.length ? WORDS[n] : String(n))

/** "Also waiting: 4 fit questions and your agent’s readiness review." */
export function joinPhrases(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/**
 * The one narrative sentence, from the same list the page shows: how many things wait, and where
 * to start with a short reason. Staff read their own tasks; the agent is never "I" for them.
 */
export function narrativeOf(calm: CalmHome, voice: Voice): { lead: string; start: Row | null; why: string } {
  if (calm.total === 0) return { lead: 'Nothing needs you right now.', start: null, why: '' }
  const lead = `${countWord(calm.total)} ${calm.total === 1 ? 'thing is' : 'things are'} waiting for you.`
  const start = calm.rows[0] ?? null
  if (!start) return { lead, start: null, why: '' }
  const why = start.item ? `${start.reason.charAt(0).toLowerCase()}${start.reason.slice(1)}`.replace(/[.\s]+$/, '') : ''
  return { lead, start, why }
}
