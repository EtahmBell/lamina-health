import type { ReferralPhase, UrgentSource } from '../pilotApi.ts'

/**
 * Status chips (docs/QUIET_STYLE.md): colour only for what needs the physician. Few colours, each with a
 * meaning, and never the only signal: every chip carries the full words in its accessible name.
 *
 *   Urgent        copper  ONLY from the physician's confirmed rule or the referring office's own mark
 *   Your decision slate   ready for (or flagged for) the physician's decision
 *   Fit question  warm    a fit question for the physician
 *   Confirm       slate   a correction to resolve, a rule or evidence to confirm
 *
 * Waiting on others and closed get no chip: they stay plain Small grey words.
 */
export type ChipTone = 'urgent' | 'decision' | 'fit' | 'confirm'
export type StatusChip = { tone: ChipTone; text: string; label: string }

const URGENT_SOURCES = new Set<UrgentSource['kind']>(['physician_rule', 'referring_office'])

/** Urgent only from the two allowed sources, and only with who said so. A suggested priority never counts. */
export const urgentFrom = (urgent: boolean | undefined, source: UrgentSource | null | undefined): boolean =>
  urgent === true && Boolean(source?.text) && URGENT_SOURCES.has(source!.kind)

export const urgentChip = (source: UrgentSource): StatusChip => ({ tone: 'urgent', text: 'Urgent', label: `Urgent: ${source.text}` })

const PHASE_CHIPS: Record<string, { tone: ChipTone; text: string }> = {
  ready: { tone: 'decision', text: 'Your decision' },
  flagged: { tone: 'decision', text: 'Your decision' },
  fit_question: { tone: 'fit', text: 'Fit question' },
  conflict: { tone: 'confirm', text: 'Confirm' },
}

/**
 * A Patients row's status: the chips (Urgent first, then the reader's own step) and the words left over
 * ("1 item still open"). A row that doesn't need the reader -- waiting on others, closed -- gets no chip
 * and keeps its words.
 */
export function referralChips(phase: ReferralPhase | null | undefined, urgent: boolean | undefined, source: UrgentSource | null | undefined): { chips: StatusChip[]; rest: string } {
  const words = phase?.label ?? ''
  if (!phase?.needs_you) return { chips: [], rest: words }
  const chips: StatusChip[] = urgentFrom(urgent, source) ? [urgentChip(source!)] : []
  const own = PHASE_CHIPS[phase.key]
  if (!own) return { chips, rest: words }
  const [first, ...more] = words.split(' · ')
  return { chips: [...chips, { ...own, label: first }], rest: more.join(' · ') }
}

/** Home's rows: the step beside the name (decision, fit question, confirm), after "Urgent". */
export function homeStepChip(category: string, kind: string | undefined, status: string): StatusChip | null {
  if (category === 'decisions') return { tone: 'decision', text: 'Your decision', label: status || 'Ready for your decision' }
  if (category === 'fit') return { tone: 'fit', text: 'Fit question', label: status || 'Fit question for you' }
  if (category === 'rules' || kind === 'confirm_evidence') return { tone: 'confirm', text: 'Confirm', label: status || 'To confirm' }
  return null
}
