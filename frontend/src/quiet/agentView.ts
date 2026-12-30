import type { HomeItem, NetworkColleague, NetworkView, RuleStatement } from '../pilotApi.ts'

/* ux-agent: pure view logic for Your agent, Settings, Network and Home's Review pop-up (tested in
 * test/yourAgent.test.mjs). No React, no requests. */

/** A "More specific" statement sits right under the statement it narrows (only when the version says so). */
export function orderByRefines(rows: RuleStatement[]): Array<{ row: RuleStatement; child: boolean }> {
  const key = (field: string, text: string) => `${field}::${text}`
  const own = (row: RuleStatement) => key(row.field, row.raw ?? row.text)
  const present = new Set(rows.map(own))
  const children = new Map<string, RuleStatement[]>()
  const top: RuleStatement[] = []
  for (const row of rows) {
    const parent = row.refines ? key(row.refines.field, row.refines.text) : null
    if (parent && present.has(parent)) children.set(parent, [...(children.get(parent) ?? []), row])
    else top.push(row)
  }
  return top.flatMap((row) => [{ row, child: false }, ...(children.get(own(row)) ?? []).map((child) => ({ row: child, child: true }))])
}

export type SettingsSection = 'you' | 'practice' | 'team' | 'security'
/** Old links (/me/practice, #team, #security) open the matching section of the Settings pop-up. */
export function settingsSectionFrom(value: string | null | undefined): SettingsSection {
  const clean = (value ?? '').replace(/^#/, '')
  return clean === 'team' ? 'team' : clean === 'security' ? 'security' : clean === 'you' ? 'you' : 'practice'
}

/** Home: a referral's Review / Resolve opens its Next step as a pop-up over Home (never a navigation). */
export const reviewTarget = (item: Pick<HomeItem, 'referral_id' | 'path'>): string | null =>
  item.referral_id && item.path.startsWith('/me/referrals/') ? item.referral_id : null

/** v3: a waiting item's name links to its referral page (Review / Resolve still open the pop-up); null when it isn't about a referral. */
export const referralHref = (item: { referral_id?: string | null } | null | undefined, path: (id: string) => string): string | null =>
  item?.referral_id ? path(item.referral_id) : null

export type NetworkSort = 'specialty' | 'referrals' | 'name'
const referralCount = (colleague: NetworkColleague) => colleague.referrals ?? 0
export const referralWords = (count: number) => count === 0 ? 'No referrals yet' : `${count} referral${count === 1 ? '' : 's'}`

/** Network: grouped by specialty (the default), or one list sorted by referrals sent to the practice, or by name. */
export function arrangeColleagues(view: NetworkView | null, query: string, sort: NetworkSort): Array<{ title: string | null; colleagues: NetworkColleague[] }> {
  const needle = query.trim().toLowerCase()
  const matches = (colleague: NetworkColleague) => !needle || [colleague.name, colleague.specialty, colleague.location ?? ''].some((value) => value.toLowerCase().includes(needle))
  if (sort === 'specialty') {
    return (view?.groups ?? []).map((group) => ({ title: group.specialty, colleagues: group.colleagues.filter(matches) })).filter((group) => group.colleagues.length > 0)
  }
  const all = (view?.groups ?? []).flatMap((group) => group.colleagues).filter(matches)
  const byName = (a: NetworkColleague, b: NetworkColleague) => a.name.localeCompare(b.name)
  all.sort(sort === 'referrals' ? (a, b) => referralCount(b) - referralCount(a) || byName(a, b) : byName)
  return all.length ? [{ title: null, colleagues: all }] : []
}
export { referralCount }

/** Colleagues: a row's name, with its demo marker ("(Fictional)") split off to show in Small grey, and
 * "M.D." shortened to "MD" (display only; stored names are never rewritten). */
export function colleagueName(name: string): { name: string; marker: string } {
  const match = name.trim().match(/^(.*?)\s*(\((?:Fictional|Synthetic)\))$/)
  const base = (match ? match[1] : name.trim()).replace(/\bM\.D\.(?=$|[\s,)])/g, 'MD').replace(/\bD\.O\.(?=$|[\s,)])/g, 'DO')
  return { name: base, marker: match ? match[2] : '' }
}

/** Colleagues: show ten, then "Show next 10" (counted across the specialty groups, in order). */
export const COLLEAGUES_PAGE = 10
export function pageColleagues<T extends { colleagues: unknown[] }>(groups: T[], shown: number): { groups: T[]; more: number } {
  let left = shown
  const out: T[] = []
  for (const group of groups) {
    if (left <= 0) break
    out.push({ ...group, colleagues: group.colleagues.slice(0, left) })
    left -= group.colleagues.length
  }
  const total = groups.reduce((sum, group) => sum + group.colleagues.length, 0)
  return { groups: out, more: Math.max(0, Math.min(COLLEAGUES_PAGE, total - shown)) }
}

/* ---------------------------------------------------------------- sentence case (display only)
 * Rules are shown in sentence case: each sentence's first letter capitalised. A word written with a capital
 * after its first letter (eConsult, mRNA) or a lowercase unit (cm, mg, mL) keeps its spelling. Stored rule
 * text is never rewritten -- this runs at display time only. */
const KEEP_LOWER = new Set(['cm', 'mm', 'mg', 'kg', 'g', 'ml', 'mcg', 'mmol', 'iu', 'ng', 'pg', 'ph', 'vs', 'e.g.', 'i.e.', 'etc.'])
function capitalWord(word: string): string {
  const letters = word.replace(/^[^A-Za-z]+/, '')
  if (!letters) return word
  const lead = (letters.match(/^[A-Za-z]+/)?.[0] ?? '').toLowerCase()
  const token = letters.replace(/[^A-Za-z.]+$/, '').toLowerCase()
  if (/[A-Z]/.test(letters.slice(1).replace(/[^A-Za-z]/g, '')) || KEEP_LOWER.has(lead) || KEEP_LOWER.has(token)) return word
  const at = word.length - letters.length
  return word.slice(0, at) + letters[0].toUpperCase() + letters.slice(1)
}
export function sentenceCase(text: string | null | undefined): string {
  if (!text) return text ?? ''
  return text.replace(/(^\s*|[.!?]\s+)(\S+)/g, (_match, lead: string, word: string) => lead + capitalWord(word))
}

/* ---------------------------------------------------------------- how it's learning */
type DifferencesLike = { decided: number; matched: number; differed: number; min_to_judge: number }
type GroupLike = { dimension: string; referral_type: string; count: number }
const DIMENSION_SHORT: Record<string, string> = { priority: 'priority', visit_type: 'visit type', fit: 'accept or redirect', readiness: 'what was missing' }
const DIMENSION_LABEL: Record<string, string> = { priority: 'Priority', visit_type: 'Visit type', fit: 'Accept, redirect or decline', readiness: 'What was missing' }
const lowerType = (type: string) => /^[A-Z][a-z]/.test(type) ? type[0].toLowerCase() + type.slice(1) : type
const SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const count = (value: number) => (value < SMALL.length ? SMALL[value] : String(value))

/** The unboxed serif sentence. */
export function learningSentence(view: DifferencesLike): string {
  if (view.decided < view.min_to_judge) return 'Not enough decisions yet.'
  return view.matched / view.decided >= 0.8 ? 'Your agent is matching you on most referrals.' : 'Your agent is still learning.'
}

/** "8 of your agent's last 10 suggestions matched you · 2 differed on diabetes management priority" */
export function learningSummary(view: DifferencesLike, groups: GroupLike[]): string {
  if (view.decided === 0) return 'Nothing to compare yet: it starts once you accept, redirect or decline referrals under your current rules.'
  const head = `${view.matched} of your agent’s last ${view.decided} ${view.decided === 1 ? 'suggestion' : 'suggestions'} matched you`
  if (view.differed === 0) return head
  const top = groups[0]
  const where = top ? ` on ${lowerType(top.referral_type)} ${DIMENSION_SHORT[top.dimension] ?? top.dimension}` : ''
  return `${head} · ${view.differed} differed${groups.length > 1 ? `, most${where}` : where}`
}

/** The dot row's label: what the dots say, for a screen reader. */
export const dotsLabel = (view: DifferencesLike) => `Your agent’s last ${view.decided} ${view.decided === 1 ? 'suggestion' : 'suggestions'}: ${view.matched} matched your decision, ${view.differed} differed`

/** "Priority on diabetes management referrals · 2 times" */
export const groupLabel = (group: GroupLike) => `${DIMENSION_LABEL[group.dimension] ?? group.dimension} on ${lowerType(group.referral_type)} referrals · ${group.count === 1 ? 'once' : `${count(group.count)} times`}`

const VALUE_WORDS: Record<string, string> = {
  strong: 'accept', possible: 'accept', outside_scope: 'redirect', unknown: 'leave it to you', accept: 'accept', redirect: 'redirect', decline: 'decline',
  routine: 'routine', soon: 'soon', urgent: 'urgent', in_person: 'in-person', econsult: 'eConsult', either: 'either', unspecified: 'not set',
}
const word = (value: string | null) => (value ? VALUE_WORDS[value] ?? value : 'nothing')

/** "Your agent suggested routine. You chose soon." */
export function differenceText(dimension: string, agentSaid: string | null, physicianDid: string | null): string {
  if (dimension === 'readiness') {
    const said = agentSaid === 'nothing missing' ? 'Your agent said nothing was missing.' : `Your agent said ${(agentSaid ?? '').replace(/^missing: /, '')} was missing.`
    const did = (physicianDid ?? '').startsWith('asked for more: ') ? `You asked for ${(physicianDid ?? '').replace(/^asked for more: /, '')}.`
      : (physicianDid ?? '').startsWith('accepted without: ') ? 'You accepted without it.' : 'You chose otherwise.'
    return `${said} ${did}`
  }
  if (dimension === 'fit') {
    const past: Record<string, string> = { accept: 'You accepted.', redirect: 'You redirected.', decline: 'You declined.' }
    return `Your agent suggested ${word(agentSaid)}. ${past[physicianDid ?? ''] ?? `You chose ${word(physicianDid)}.`}`
  }
  return `Your agent suggested ${word(agentSaid)}. You chose ${word(physicianDid)}.`
}

/* ---------------------------------------------------------------- the quiet style (docs/QUIET_STYLE.md) */

/** Overview's one Body line: "Matched your decisions on 9 of the last 14 referrals. Most differences: diabetes management visit type." */
export function matchLine(view: DifferencesLike, groups: GroupLike[]): string {
  if (view.decided === 0) return 'Nothing to compare yet: it starts once you accept, redirect or decline referrals under your current rules.'
  const head = `Matched your decisions on ${view.matched} of the last ${view.decided} ${view.decided === 1 ? 'referral' : 'referrals'}.`
  const top = groups[0]
  if (view.differed === 0 || !top) return head
  return `${head} ${groups.length > 1 ? 'Most differences' : 'Differences'}: ${lowerType(top.referral_type)} ${DIMENSION_SHORT[top.dimension] ?? top.dimension}.`
}

const timesWord = (value: number) => (value === 1 ? 'once' : value === 2 ? 'twice' : `${value} times`)

/**
 * A question from the agent as a one-line row title and a Small reason under it:
 * "You’ve changed diabetes management referrals to eConsult 2 times. Should I treat eConsult as your default for this type?"
 * -> { title: "Default visit type for diabetes management?", reason: "You’ve changed these to eConsult twice" }.
 * Display only; the full question opens in the pop-up.
 */
export function shortQuestion(text: string): { title: string; reason: string } {
  const clean = text.trim()
  let match = clean.match(/^You[’']ve changed (.+?) referrals to (.+?) (\d+) times?\. Should I treat .+ as your default for this type\?$/)
  if (match) return { title: `Default visit type for ${lowerType(match[1])}?`, reason: `You’ve changed these to ${match[2]} ${timesWord(Number(match[3]))}` }
  match = clean.match(/^You accepted (\d+) (.+?) referrals without [“"](.+?)[”"]\. Should it be optional/)
  if (match) return { title: `Make ${lowerType(match[3])} optional for ${lowerType(match[2])}?`, reason: `You accepted ${match[1]} without it` }
  match = clean.match(/^You[’']ve asked for [“"](.+?)[”"] on (\d+) (.+?) referrals\. Should I treat it as required before review\?$/)
  if (match) return { title: `Require ${lowerType(match[1])} for ${lowerType(match[3])}?`, reason: `You’ve asked for it ${timesWord(Number(match[2]))}` }
  const at = clean.lastIndexOf('. ', clean.length - 2)
  if (at > 0 && clean.endsWith('?')) return { title: clean.slice(at + 2), reason: clean.slice(0, at + 1).replace(/\.$/, '') }
  return { title: clean, reason: 'A question from your agent' }
}

/** "Front desk" -> "front desk" inside a sentence (a role label); a person's name keeps its capital. */
export const inSentence = (label: string) => (/^[A-Z][a-z]+ [a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label)
