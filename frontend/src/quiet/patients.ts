import type { ReferralSummary } from '../pilotApi.ts'
import { orderLabelFor, urgentThenLongest } from './homeList.ts'
import { urgentFrom } from './chips.ts'
import { patientName } from './names.ts'

/* Patients (calm pass): one row per patient, the three tabs, and paging. Pure. */
export type PatientTab = 'mine' | 'others' | 'closed'
const CLOSED = new Set(['accepted', 'redirected', 'declined'])
export const CLOSED_DAYS = 14
export const PAGE_ROWS = 10

/** Urgent ONLY by the physician's confirmed rule or the referring office (the server says which), as on Home. */
export const isUrgentReferral = (item: ReferralSummary): boolean => urgentFrom(item.urgent, item.urgent_source)

/**
 * Open patients: the reader's move first, then Home's one order (homeList.urgentThenLongest) -- urgent by
 * the physician's rule or the referring office, then longest waiting. Never a suggested priority.
 */
export function byUrgency(a: ReferralSummary, b: ReferralSummary): number {
  return Number(!a.phase?.needs_you) - Number(!b.phase?.needs_you)
    || urgentThenLongest(isUrgentReferral, (item: ReferralSummary) => item.received_at)(a, b)
}

/** The list's label, by Home's rule: "Most urgent first" only when something shown is urgent. */
export const patientsOrderLabel = (rows: PatientRow[]): string => orderLabelFor(rows.some((row) => isUrgentReferral(row.lead)))

/** One row per patient: their most urgent referral leads; others are counted, not hidden. */
export type PatientRow = { key: string; lead: ReferralSummary; others: number; viewedAt: string | null; open: boolean; untold: boolean; changedAt: string; search: string }

/** A decline or redirect nobody has told the referring office about yet is still someone's move. */
const untoldDecision = (item: ReferralSummary) => (item.status === 'declined' || item.status === 'redirected') && !item.office_notified

export function patientRows(items: ReferralSummary[]): PatientRow[] {
  const groups = new Map<string, ReferralSummary[]>()
  for (const item of items) {
    const key = item.patient_id ? `patient:${item.patient_id}` : `referral:${item.id}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return [...groups.entries()].map(([key, referrals]) => {
    const open = referrals.filter((item) => !CLOSED.has(item.status))
    const untold = referrals.filter(untoldDecision)
    const lead = [...(open.length ? open : untold.length ? untold : referrals)].sort(byUrgency)[0]
    const viewed = referrals.map((item) => item.viewed_at).filter(Boolean).sort().pop() ?? null
    const changedAt = referrals.map((item) => item.updated_at ?? item.received_at).sort().pop() ?? lead.received_at
    return {
      key, lead, others: referrals.length - 1, viewedAt: viewed, open: open.length > 0, untold: !open.length && untold.length > 0, changedAt,
      search: referrals.map((item) => `${item.patient_name} ${patientName(item.patient_name)} ${item.referral_type} ${item.reason ?? ''} ${item.sender_name}`).join(' ').toLowerCase(),
    }
  })
}

/** Which tab a patient is in: their move, someone else's, or closed (and told). */
export function tabOf(row: PatientRow): PatientTab {
  if (row.open) return row.lead.phase?.needs_you ? 'mine' : 'others'
  if (row.untold) return 'others'
  return 'closed'
}

/** The tabs' rows: Your move most urgent first; Waiting on others by urgency; Closed newest first, last two weeks. */
export function tabRows(rows: PatientRow[], tab: PatientTab, needle: string, now: Date = new Date()): { shown: PatientRow[]; older: number } {
  const matching = rows.filter((row) => tabOf(row) === tab && (!needle || row.search.includes(needle)))
  if (tab !== 'closed') return { shown: matching.sort((a, b) => byUrgency(a.lead, b.lead)), older: 0 }
  const cutoff = new Date(now.getTime() - CLOSED_DAYS * 86_400_000).toISOString()
  const sorted = matching.sort((a, b) => b.changedAt.localeCompare(a.changedAt))
  const recent = needle ? sorted : sorted.filter((row) => row.changedAt >= cutoff)
  return { shown: needle ? sorted : [...recent, ...sorted.filter((row) => row.changedAt < cutoff)], older: needle ? 0 : sorted.length - recent.length }
}

/** Recently viewed (the rehaul's rail): the reader's own last views in the past two weeks, newest first. */
export function recentlyViewed(rows: PatientRow[], now: Date = new Date(), limit = 4): PatientRow[] {
  const cutoff = new Date(now.getTime() - CLOSED_DAYS * 86_400_000).toISOString()
  return rows.filter((row) => row.viewedAt && row.viewedAt >= cutoff)
    .sort((a, b) => (b.viewedAt ?? '').localeCompare(a.viewedAt ?? '')).slice(0, limit)
}
