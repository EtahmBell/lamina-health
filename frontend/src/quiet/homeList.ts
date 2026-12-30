import type { HomeItem, HomeProjection } from '../pilotApi.ts'
import { dayIn } from './dates.ts'
import { urgentFrom } from './chips.ts'
import { countWord, groupOf, itemKey, joinPhrases, rowText, type GroupId, type Voice } from './needs.ts'

/**
 * Home, quieter (boards 44-45): the Needs-you list as pure functions, tested without a browser
 * (frontend/test/homeQuiet.test.mjs). The page (HomePage.tsx) only renders what these return.
 *
 * - Order: urgent first, then everything else; each by longest wait; ties: decisions, then fit
 *   questions, then rules to confirm.
 * - Urgent comes ONLY from the server's `urgent` flag, which it sets from the physician's confirmed
 *   "Urgent if" rules or the referring office's own urgent mark (backend/pilot/urgency.py). Nothing here
 *   infers urgency.
 * - Paging: 3 rows (2 in a window under 760px tall; every urgent item if more), "Show next N" (N ≤ 5)
 *   up to 15, then "See all in Needs you". "Also waiting" counts only what is hidden.
 */
export const INITIAL_ROWS = 3
/** A short window (under SHORT_WINDOW px tall) starts with 2 rows, so Show next clears the ask bar. */
export const SHORT_ROWS = 2
export const SHORT_WINDOW = 760
export const PAGE_STEP = 5
export const HOME_MAX_ROWS = 15

/** Rules to confirm get their own category; everything else keeps its Home group. */
export type Category = GroupId | 'rules'
export const CATEGORY_ORDER: Category[] = ['decisions', 'fit', 'rules', 'checks', 'requests', 'replies', 'duplicates', 'office', 'intake', 'paperwork', 'agent']

export function categoryOf(item: HomeItem, voice: Voice): Category {
  return item.kind === 'proposed_learning' ? 'rules' : groupOf(item, voice)
}

export const isUrgent = (item: HomeItem): boolean => urgentFrom(item.urgent, item.urgent_source)

/** How long it has waited, in ms (from when the referral or item arrived); unknown counts as just now. */
export function waitedMs(item: HomeItem, now: number): number {
  const at = Date.parse(item.arrived_at ?? '')
  return Number.isFinite(at) ? Math.max(0, now - at) : 0
}

/**
 * The ONE urgency order, shared by Home and Patients: urgent (by the physician's rule or the referring
 * office) first, then whatever has waited longest. An unknown arrival counts as just now.
 */
export function urgentThenLongest<T>(urgent: (item: T) => boolean, arrived: (item: T) => string | null | undefined, now: number = Date.now()) {
  const waited = (item: T) => { const at = Date.parse(arrived(item) ?? ''); return Number.isFinite(at) ? Math.max(0, now - at) : 0 }
  return (a: T, b: T): number => Number(urgent(b)) - Number(urgent(a)) || waited(b) - waited(a)
}

/** The ONE order Home uses: urgent first, then by longest wait, then decisions → fit questions → rules. */
export function sortNeeds(items: HomeItem[], voice: Voice, now: number = Date.now()): HomeItem[] {
  const rank = (item: HomeItem) => CATEGORY_ORDER.indexOf(categoryOf(item, voice))
  const order = urgentThenLongest(isUrgent, (item: HomeItem) => item.arrived_at, now)
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => order(a.item, b.item)
      || rank(a.item) - rank(b.item)
      || a.index - b.index)
    .map((entry) => entry.item)
}

/** "waiting 20 minutes", "waiting 3 hours", "waiting since yesterday", "waiting 4 days" -- in the practice's day. */
export function waitLabel(arrivedAt: string | null | undefined, now: Date = new Date(), zone?: string): string {
  const at = Date.parse(arrivedAt ?? '')
  if (!Number.isFinite(at)) return ''
  const days = Math.round((Date.parse(dayIn(now, zone)) - Date.parse(dayIn(new Date(at), zone))) / 86_400_000)
  if (days >= 2) return `waiting ${days} days`
  if (days === 1) return 'waiting since yesterday'
  const minutes = Math.max(0, Math.floor((now.getTime() - at) / 60_000))
  if (minutes < 1) return 'waiting under a minute'
  if (minutes < 60) return `waiting ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  const hours = Math.floor(minutes / 60)
  return `waiting ${hours} ${hours === 1 ? 'hour' : 'hours'}`
}

/** The row's button: Review a decision, Correct a correction conflict, Answer a fit question, Confirm a rule. */
export function actionOf(item: HomeItem, voice: Voice): string {
  if (item.kind === 'correction_conflict') return 'Correct'
  const category = categoryOf(item, voice)
  if (category === 'decisions') return 'Review'
  if (category === 'fit') return 'Answer'
  if (category === 'rules' || item.kind === 'confirm_evidence') return 'Confirm'
  return item.action ?? 'Open'
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Status words the row's button already says (Review / Answer): dropped from the visible reason. */
const REPEATS_BUTTON = /^(ready for (your|[^·]+’s) decision|waiting for your decision|routing question)\s*(·\s*)?/i
/** The one key detail a status carries beyond its button ("1 item still open", "flagged for your review"). */
const keyDetail = (status: string | null | undefined) => lowerFirst((status ?? '').replace(REPEATS_BUTTON, '').trim())
const joinReason = (parts: Array<string | null | undefined>, fallback: string) => parts.filter(Boolean).join(' · ') || fallback

/**
 * The row's two lines: the name (patient, or the thing) and one short reason -- {problem} · {one key
 * detail, if any}. Status words the button repeats ("ready for your decision", "routing question") are
 * left out of the reason; `status` keeps the full wording (the row's accessible name and Home's narrative).
 * The wait is added by the page.
 */
export function rowLines(item: HomeItem, voice: Voice): { name: string; reason: string; status: string } {
  const base = rowText(item, voice)
  const type = item.referral_type
  const lead = (text: string) => (type ? `${type} · ${lowerFirst(text)}` : text)
  const duplicate = (item.detail ?? '').includes('possible duplicate record') ? 'possible duplicate record' : null
  switch (item.kind) {
    case 'ready_for_review': return { name: base.name, status: lead('Ready for your decision'),
      reason: joinReason([type, keyDetail(item.status), duplicate], 'Ready for your decision') }
    case 'triage_review': return voice.physician
      ? { name: base.name, status: lead('Waiting for your decision'), reason: joinReason([type, duplicate], 'Waiting for your decision') }
      : { name: base.name, status: lead(`Check it and mark it ready for ${voice.doctor}`), reason: lead(`Check it and mark it ready for ${voice.doctor}`) }
    case 'triage_uncertain': {
      const routing = /routing question$/.test(item.title)
      return { name: base.name, status: lead(routing ? 'Routing question' : 'Your rules don’t clearly cover it'),
        reason: routing ? joinReason([type], 'Routing question') : lead('Your rules don’t clearly cover it') }
    }
    case 'proposed_learning': {
      const text = (item.detail ?? '').replace(/^“|”$/g, '') || 'A rule for your agent to confirm'
      return { name: item.title, reason: text, status: text }
    }
    default: return { ...base, status: base.reason }
  }
}

export type HomeRow = { key: string; item: HomeItem; name: string; reason: string; status: string; wait: string; action: string; category: Category; urgent: boolean; urgentSource: string | null }

export function toRow(item: HomeItem, voice: Voice, now: Date = new Date(), zone?: string): HomeRow {
  const lines = rowLines(item, voice)
  // "{reason} · waiting {time}": a reason that is a whole sentence loses its full stop before the dot.
  const reason = lines.reason.replace(/[.\s]+$/, '')
  return { key: item.key ?? itemKey(item), item, name: lines.name, reason, status: lines.status.replace(/[.\s]+$/, ''), wait: waitLabel(item.arrived_at, now, zone),
    action: actionOf(item, voice), category: categoryOf(item, voice), urgent: isUrgent(item), urgentSource: isUrgent(item) ? item.urgent_source?.text ?? null : null }
}

/* -------------------------------------------------------------------------------------- paging */

export type ListState = { shown: number; filter: Category | null }
export const urgentCount = (sorted: HomeItem[]) => sorted.filter(isUrgent).length
/** The base row count for a window this tall: 3, or 2 under 760px. */
export const baseRowsFor = (viewportHeight: number) => (viewportHeight < SHORT_WINDOW ? SHORT_ROWS : INITIAL_ROWS)
/** The base rows, or every urgent item when there are more: an urgent item is never hidden. */
export const initialRows = (sorted: HomeItem[], base = INITIAL_ROWS) => Math.max(base, urgentCount(sorted))
/** Home never grows past 15 rows (or every urgent item, if there are more). */
export const rowLimit = (sorted: HomeItem[]) => Math.max(HOME_MAX_ROWS, urgentCount(sorted))
export const initialState = (sorted: HomeItem[], base = INITIAL_ROWS): ListState => ({ shown: initialRows(sorted, base), filter: null })

export type Visible = {
  rows: HomeItem[]; hidden: HomeItem[]
  /** "Show next N" (0: no button). */ next: number
  /** "See all in Needs you" instead of Show next (Home is at its limit). */ seeAll: boolean
  /** "Show fewer" (more than the initial rows are showing). */ fewer: boolean
}

export function visibleRows(sorted: HomeItem[], state: ListState, voice: Voice, base = INITIAL_ROWS): Visible {
  const limit = rowLimit(sorted)
  if (state.filter) {
    const matching = sorted.filter((item) => categoryOf(item, voice) === state.filter)
    return { rows: matching.slice(0, limit), hidden: [], next: 0, seeAll: matching.length > limit, fewer: false }
  }
  const shown = Math.min(Math.max(state.shown, initialRows(sorted, base)), limit, sorted.length)
  const rows = sorted.slice(0, shown)
  const hidden = sorted.slice(shown)
  const next = hidden.length && shown < limit ? Math.min(PAGE_STEP, hidden.length, limit - shown) : 0
  return { rows, hidden, next, seeAll: hidden.length > 0 && next === 0, fewer: shown > initialRows(sorted, base) }
}

export const showNext = (state: ListState, sorted: HomeItem[], base = INITIAL_ROWS): ListState =>
  ({ shown: Math.min(Math.max(state.shown, initialRows(sorted, base)) + PAGE_STEP, rowLimit(sorted)), filter: null })
export const showFewer = (sorted: HomeItem[], base = INITIAL_ROWS): ListState => initialState(sorted, base)

/* --------------------------------------------------------------------------------- also waiting */

const WORDS: Record<Category, [string, string]> = {
  decisions: ['decision', 'decisions'], fit: ['fit question', 'fit questions'], rules: ['rule to confirm', 'rules to confirm'],
  checks: ['referral to check', 'referrals to check'], requests: ['request to send', 'requests to send'], replies: ['reply to verify', 'replies to verify'],
  duplicates: ['duplicate check', 'duplicate checks'], office: ['office to tell', 'offices to tell'],
  intake: ['batch of received documents', 'batches of received documents'], paperwork: ['message or request', 'messages and requests'],
  agent: ['note about your agent', 'notes about your agent'],
}
export type AlsoPart = { category: Category; count: number; text: string }

/** One phrase per category of HIDDEN items, in category order, empty categories dropped. */
export function alsoWaiting(hidden: HomeItem[], voice: Voice): AlsoPart[] {
  const counts = new Map<Category, number>()
  for (const item of hidden) counts.set(categoryOf(item, voice), (counts.get(categoryOf(item, voice)) ?? 0) + 1)
  return CATEGORY_ORDER.filter((category) => counts.get(category)).map((category) => {
    const count = counts.get(category) as number
    const [one, many] = WORDS[category]
    const words = category === 'agent' && !voice.physician ? (count === 1 ? `note about ${voice.doctor}’s agent` : `notes about ${voice.doctor}’s agent`) : count === 1 ? one : many
    return { category, count, text: `${count} ${words}` }
  })
}

/** "Also waiting: 5 decisions, 2 fit questions and 1 rule to confirm." ('' when nothing is hidden). */
export function alsoSentence(parts: AlsoPart[]): string {
  return parts.length ? `Also waiting: ${joinPhrases(parts.map((part) => part.text))}.` : ''
}

/** "Showing fit questions" (the filter line above the rows). */
export const filterLabel = (category: Category) => `Showing ${WORDS[category][1]}`

/* ------------------------------------------------------------------------------------ narrative */

export type HomeStory = { lead: string; urgent: HomeItem[]; urgentLead: string; start: HomeItem | null; startWhy: string; tail: string }

/**
 * The narrative sentence, from the same sorted list the page shows. When something is urgent it names
 * the urgent ones ("Two are urgent: …"); when nothing is, urgency isn't mentioned at all. It ends with
 * the grey tail. Staff never read the agent as "I".
 */
export function homeStory(sorted: HomeItem[], voice: Voice): HomeStory {
  const agentWatches = voice.physician ? 'I’m keeping an eye on' : `${voice.doctor}’s agent is keeping an eye on`
  if (sorted.length === 0) return { lead: 'Nothing needs you right now.', urgent: [], urgentLead: '', start: null, startWhy: '', tail: `${agentWatches} things.` }
  const n = sorted.length
  const lead = `${countWord(n)} ${n === 1 ? 'thing needs' : 'things need'} you today.`
  const urgent = sorted.filter(isUrgent)
  const tail = `${agentWatches} the rest.`
  if (urgent.length) {
    const urgentLead = urgent.length === 1 ? 'One is urgent:' : `${countWord(urgent.length)} are urgent:`
    return { lead, urgent, urgentLead, start: null, startWhy: '', tail }
  }
  const first = sorted[0]
  const start = first.patient_name ? first : null
  // "Tonjit Askarov has waited longest: diabetes management, ready for your decision." The list is in
  // waiting order, not Lamina's judgment, so the sentence says so (prose: no "·").
  const why = start ? lowerFirst(rowLines(start, voice).status).replace(/[.\s]+$/, '').replace(/ · /g, ', ') : ''
  return { lead, urgent: [], urgentLead: '', start, startWhy: why, tail }
}

/** "Keeping watch · 2 new referrals checked today" (just "Keeping watch" before any check today). */
export function watchLine(home: Pick<HomeProjection, 'watch'> | null): string {
  const n = home?.watch?.checked_today ?? 0
  return n > 0 ? `Keeping watch · ${n} new ${n === 1 ? 'referral' : 'referrals'} checked today` : 'Keeping watch'
}

/* ------------------------------------------------------------------------------- while you were away */

const AWAY_GROUPS: Array<{ kinds: string[]; one: string; many: (n: number) => string }> = [
  { kinds: ['sender_document_received'], one: 'a referring office sent a document', many: (n) => `referring offices sent ${n} documents` },
  { kinds: ['referral_became_ready'], one: 'a referral became ready', many: (n) => `${n} referrals became ready` },
  { kinds: ['public_referral'], one: 'a new referral arrived from your public page', many: (n) => `${n} new referrals arrived from your public page` },
  { kinds: ['missing_information_request_sent'], one: 'an information request went out', many: (n) => `${n} information requests went out` },
  { kinds: ['referral_accepted', 'referral_redirected', 'referral_declined'], one: 'a referral was decided', many: (n) => `${n} referrals were decided` },
  { kinds: ['missing_information_resolved'], one: 'missing information was resolved on a referral', many: (n) => `missing information was resolved on ${n} referrals` },
  { kinds: ['learning_confirmed', 'learning_edited'], one: 'a rule was confirmed', many: (n) => `${n} rules were confirmed` },
]

/**
 * "Since you were last here, I triaged 7 referrals and matched 2 replies to their requests." (boards 44-45;
 * the window is named so it doesn't read as contradicting the pill's "checked today" count):
 * what the agent did since the reader was last here comes first, in its voice (staff read "Dr. X’s agent"),
 * then what people did, as a second sentence.
 */
export function awayLine(home: Pick<HomeProjection, 'done' | 'watch'> | null, voice: Pick<Voice, 'physician' | 'doctor'> = { physician: true, doctor: '' }): string {
  const done = home?.done ?? []
  const triaged = home?.watch?.triaged_away ?? 0
  const replies = done.filter((item) => item.kind === 'sender_response_received').length
  const agent: string[] = []
  if (triaged) agent.push(`triaged ${triaged} ${triaged === 1 ? 'referral' : 'referrals'}`)
  if (replies) agent.push(replies === 1 ? 'matched 1 reply to its request' : `matched ${replies} replies to their requests`)
  const parts: string[] = []
  let counted = replies
  for (const group of AWAY_GROUPS) {
    const n = done.filter((item) => group.kinds.includes(item.kind)).length
    if (n) { parts.push(n === 1 ? group.one : group.many(n)); counted += n }
  }
  const rest = done.length - counted
  if (rest) parts.push(rest === 1 ? 'one other thing changed' : `${rest} other things changed`)
  if (!agent.length && !parts.length) return 'Nothing changed since you were last here.'
  if (!agent.length) return `Since you were last here, ${joinPhrases(parts)}.`
  const who = voice.physician ? 'I' : `${voice.doctor}’s agent`
  const others = parts.length ? ` ${joinPhrases(parts).charAt(0).toUpperCase()}${joinPhrases(parts).slice(1)}.` : ''
  return `Since you were last here, ${who} ${joinPhrases(agent)}.${others}`
}

/** The label's right side: "Most urgent first" when something is urgent, otherwise "Longest waiting first". */
export const orderLabelFor = (anyUrgent: boolean): string => anyUrgent ? 'Most urgent first' : 'Longest waiting first'
export const orderLabel = (sorted: HomeItem[]): string => orderLabelFor(sorted.some(isUrgent))
