import type { ActivityEntry, ActivitySummary } from '../pilotApi.ts'
import { dayIn } from './dates.ts'

/* Activity (calm pass): stage words and dots, filters, and the practice-day grouping. Pure. */
export type ActivityFilter = 'all' | 'lamina' | 'people' | 'sent' | 'received' | 'documents'
/** ux-agent: received documents (fax, email, upload, the referring office's files) -- Activity's way into Intake. */
export const DOCUMENT_EVENTS = new Set(['intake_document_received', 'intake_extracted', 'sender_document_received', 'referral_document_uploaded', 'document_uploaded'])
export type Dot = 'prepared' | 'done' | 'received'
export const TODAY_ROWS = 6

const DECISIONS: Record<string, string> = {
  referral_accepted: 'Accepted', referral_redirected: 'Redirected', referral_declined: 'Declined',
  referral_marked_ready: 'Done', referral_escalated: 'Flagged', referring_office_notified: 'Done',
}

/**
 * The stage in words, and its dot: hollow for prepared or proposed (nothing sent or confirmed),
 * filled for sent / approved / confirmed / done, copper for received. The words always carry
 * the meaning, so the dot is never the only signal. A drafted request says "not sent".
 */
export function stageOf(entry: Pick<ActivityEntry, 'stage' | 'event_type'>): { words: string; dot: Dot } {
  if (entry.event_type === 'missing_information_request_created') return { words: 'Prepared · not sent', dot: 'prepared' }
  switch (entry.stage) {
    case 'Prepared': return { words: 'Prepared', dot: 'prepared' }
    case 'Proposed': return { words: 'Proposed · not confirmed', dot: 'prepared' }
    case 'Received': return { words: 'Received', dot: 'received' }
    case 'Read': return { words: 'Read by Lamina', dot: 'done' }
    case 'Sent': case 'Approved': case 'Confirmed': return { words: entry.stage, dot: 'done' }
    default: return { words: DECISIONS[entry.event_type] ?? 'Done', dot: 'done' }
  }
}

export function matchesFilter(entry: ActivityEntry, filter: ActivityFilter): boolean {
  if (filter === 'lamina') return entry.by_agent
  if (filter === 'people') return !entry.by_agent && entry.actor_role !== 'channel' && entry.actor_role !== 'referring_office'
  if (filter === 'sent') return entry.stage === 'Sent'
  if (filter === 'received') return entry.stage === 'Received'
  if (filter === 'documents') return DOCUMENT_EVENTS.has(entry.event_type) || /document/i.test(entry.event_type)
  return true
}

/** Today / Yesterday / Earlier, by the practice's calendar day (from the server; else the practice zone here). */
export function byDay(entries: ActivityEntry[], summary: Pick<ActivitySummary, 'today' | 'yesterday'> | null, now: Date = new Date()) {
  const today = summary?.today ?? dayIn(now)
  const yesterday = summary?.yesterday ?? dayIn(new Date(now.getTime() - 86_400_000))
  const dayOf = (entry: ActivityEntry) => entry.day ?? dayIn(new Date(entry.at))
  return {
    today: entries.filter((entry) => dayOf(entry) === today),
    yesterday: entries.filter((entry) => dayOf(entry) === yesterday),
    earlier: entries.filter((entry) => dayOf(entry) < yesterday),
  }
}


export function weekStart(summary: ActivitySummary | null): string {
  const today = summary?.today ?? dayIn(new Date())
  const date = new Date(`${today}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 6)
  return date.toISOString().slice(0, 10)
}
