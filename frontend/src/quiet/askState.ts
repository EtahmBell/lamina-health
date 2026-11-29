import type { AskPage } from '../pilotApi.ts'

/**
 * The one conversation: every ask box hands its text here and opens the conversation view.
 * Held in memory only -- never in the URL, never in browser storage -- and taken exactly once.
 */
export type AskSubject = { referralId: string; patientName: string; referralType: string }
export type PendingAsk = { text: string; page: AskPage; subject: AskSubject | null; send: boolean; from: string }

let pending: PendingAsk | null = null

/** Ask now (`send`), or open the conversation with the text ready to edit (e.g. "Test your agent"). */
export function setPendingAsk(ask: PendingAsk): void { pending = ask }
export function takePendingAsk(): PendingAsk | null { const ask = pending; pending = null; return ask }

/** What each page is called in "Looking at: …". */
export const PAGE_LABELS: Record<AskPage, string> = {
  home: 'Home', patients: 'Patients', activity: 'Activity', agent: 'Your agent', network: 'Network',
  patient: 'Patient record', referral: 'Referral', conversation: 'Conversation',
}

/** A question goes to the agent; a plain name or problem filters the patient list. */
export function looksLikeQuestion(text: string): boolean {
  const value = text.trim().toLowerCase()
  if (!value) return false
  if (value.endsWith('?')) return true
  return /^(who|what|why|how|which|when|where|is|are|does|do|can|should|show|list|summari[sz]e|prepare|draft|tell|find me|give)\b/.test(value)
}

/* The top bar's Activity badge. Home and Activity already read the projection, so they publish the
 * inbox count here; the bar fetches the (read-only) counts itself only on pages that don't. */
let inboxCount: { value: number; at: number } | null = null
const inboxListeners = new Set<(value: number) => void>()
export function publishInboxCount(value: number): void {
  inboxCount = { value, at: Date.now() }
  inboxListeners.forEach((listener) => listener(value))
}
export function recentInboxCount(maxAgeMs = 5_000): number | null {
  return inboxCount && Date.now() - inboxCount.at < maxAgeMs ? inboxCount.value : null
}
export function subscribeInboxCount(listener: (value: number) => void): () => void {
  inboxListeners.add(listener)
  return () => { inboxListeners.delete(listener) }
}
