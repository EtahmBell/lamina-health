import type { AgentReplyBody, AskPage } from '../pilotApi.ts'

/**
 * The one conversation: the ask bar hands its text here and the conversation panel opens with it.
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

/** A question goes to the agent; a plain name or problem is a search. */
export function looksLikeQuestion(text: string): boolean {
  const value = text.trim().toLowerCase()
  if (!value) return false
  if (value.endsWith('?')) return true
  return /^(who|what|why|how|which|when|where|is|are|does|do|can|should|show|list|summari[sz]e|prepare|draft|tell|find me|give)\b/.test(value)
}

/* ------------------------------------------------------------------ the conversation panel
 * Calm pass: sending from the ask bar opens the ONE thread as a 440 px panel on the right (a
 * full-screen sheet on phones) instead of navigating away. The shell owns the panel; anything
 * that asks (the bar, "Test your agent", a chip) goes through `askLamina`, which opens it. */

export type PanelState = { open: boolean; ask: PendingAsk | null; opened: number }
export type PanelAction = { type: 'open'; ask?: PendingAsk | null } | { type: 'close' } | { type: 'taken' }
export const PANEL_CLOSED: PanelState = { open: false, ask: null, opened: 0 }

/** Opening carries the question to send (taken once by the thread); closing keeps the thread. */
export function panelReducer(state: PanelState, action: PanelAction): PanelState {
  if (action.type === 'open') return { open: true, ask: action.ask ?? null, opened: state.opened + 1 }
  if (action.type === 'close') return state.open ? { ...state, open: false, ask: null } : state
  return state.ask ? { ...state, ask: null } : state
}

type PanelHost = (ask: PendingAsk | null) => void
let panelHost: PanelHost | null = null
/** The shell registers itself; without a shell (tests, a bare page) asks fall back to /me/ask. */
export function registerPanelHost(host: PanelHost): () => void {
  panelHost = host
  return () => { if (panelHost === host) panelHost = null }
}
export function openPanel(ask: PendingAsk | null): boolean {
  if (!panelHost) return false
  panelHost(ask)
  return true
}

/* Whether the conversation panel is open, for pages that adapt to it (the referral page's Next step
 * slims to ~228 px instead of disappearing). The shell publishes it; pages subscribe. */
let panelIsOpen = false
const panelOpenListeners = new Set<() => void>()
export function setPanelOpen(open: boolean): void {
  if (panelIsOpen === open) return
  panelIsOpen = open
  panelOpenListeners.forEach((listener) => listener())
}
export function getPanelOpen(): boolean { return panelIsOpen }
export function subscribePanelOpen(listener: () => void): () => void {
  panelOpenListeners.add(listener)
  return () => { panelOpenListeners.delete(listener) }
}

/* ------------------------------------------------------------------ what the bar is about
 * Each page tells the shell what it is (and, on a referral or patient page, who it is about), so
 * the one bar asks in the right context. A plain store: pages set it, the shell reads it. */
export type AskScope = { page: AskPage; subject: AskSubject | null; placeholder?: string; chips?: string[] }
let scope: AskScope | null = null
const scopeListeners = new Set<() => void>()
export function setAskScope(next: AskScope | null): void {
  scope = next
  scopeListeners.forEach((listener) => listener())
}
export function getAskScope(): AskScope | null { return scope }
export function subscribeAskScope(listener: () => void): () => void {
  scopeListeners.add(listener)
  return () => { scopeListeners.delete(listener) }
}

/* ------------------------------------------------------------------ short answers
 * Answers stay short: the first one or two sentences-worth of paragraphs show; everything else
 * (the facts the answer rests on, extra paragraphs) folds behind "Based on N sources". A list
 * answer ("Two are waiting on the referring office:") keeps its first five lines visible. */
export type ShortAnswer = { shown: string[]; list: string[]; foldedParagraphs: string[]; foldedBullets: string[]; sources: number; listAnswer: boolean }
const SHORT_LIMIT = 320
const LIST_VISIBLE = 5

export function shortAnswer(reply: AgentReplyBody): ShortAnswer {
  const paragraphs = reply.paragraphs.filter((text) => text.trim())
  const bullets = (reply.bullets ?? []).filter((text) => text.trim())
  const listAnswer = Boolean(paragraphs[0]?.trim().endsWith(':')) && bullets.length > 0
  if (listAnswer) {
    const foldedParagraphs = paragraphs.slice(1)
    const foldedBullets = bullets.slice(LIST_VISIBLE)
    return { shown: paragraphs.slice(0, 1), list: bullets.slice(0, LIST_VISIBLE), foldedParagraphs, foldedBullets, sources: foldedParagraphs.length + foldedBullets.length, listAnswer: true }
  }
  const two = paragraphs.slice(0, 2)
  const shown = two.join(' ').length <= SHORT_LIMIT ? two : paragraphs.slice(0, 1)
  const foldedParagraphs = paragraphs.slice(shown.length)
  return { shown, list: [], foldedParagraphs, foldedBullets: bullets, sources: foldedParagraphs.length + bullets.length, listAnswer: false }
}

export const sourcesLabel = (count: number) => `Based on ${count} ${count === 1 ? 'source' : 'sources'}`
/** A list answer's overflow is more of the same list, not its sources. */
export const foldLabel = (answer: ShortAnswer) => answer.listAnswer ? `Show ${answer.sources} more` : sourcesLabel(answer.sources)

/* ------------------------------------------------------------------ the top bar's badge
 * Calm pass: everything waiting on the reader is on Home (Activity is the log), so the badge sits
 * on Home. Home publishes the count from the projection it already read; other pages ask for the
 * read-only counts (GET /home/counts records no visit). */
let waitingCount: { value: number; at: number } | null = null
const waitingListeners = new Set<(value: number) => void>()
export function publishWaitingCount(value: number): void {
  waitingCount = { value, at: Date.now() }
  waitingListeners.forEach((listener) => listener(value))
}
export function recentWaitingCount(maxAgeMs = 5_000): number | null {
  return waitingCount && Date.now() - waitingCount.at < maxAgeMs ? waitingCount.value : null
}
export function subscribeWaitingCount(listener: (value: number) => void): () => void {
  waitingListeners.add(listener)
  return () => { waitingListeners.delete(listener) }
}

/* ------------------------------------------------------------------ a draft for the ask bar
 * "+ Teach it a rule" and "Yes, teach it" put text in the ask bar (or the open panel's input) and focus it.
 * Nothing is sent: the person edits it and sends it themselves. */
type DraftListener = (text: string) => void
const draftListeners = new Set<DraftListener>()
export function setAskDraft(text: string): boolean {
  if (draftListeners.size === 0) return false
  draftListeners.forEach((listener) => listener(text))
  return true
}
export function subscribeAskDraft(listener: DraftListener): () => void {
  draftListeners.add(listener)
  return () => { draftListeners.delete(listener) }
}
