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
