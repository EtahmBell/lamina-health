import type { HomeItem, HomeProjection } from '../pilotApi.ts'
import { patientName } from './names.ts'

/**
 * What waits on the reader, and the words for each item (Home, the fit-question pop-up). Home's list
 * rules -- order, paging, "Also waiting", the narrative -- are in homeList.ts (boards 44-45).
 * Everything waiting on the reader lives in exactly one place: the Home list (which now includes
 * what the rehaul put in the Activity inbox: drafts, replies, offices to tell, received documents).
 */
export type GroupId = 'decisions' | 'fit' | 'agent' | 'paperwork' | 'checks' | 'requests' | 'replies' | 'duplicates' | 'office' | 'intake'
export type Voice = { physician: boolean; doctor: string }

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
  const patient = patientName(item.patient_name ?? (item.kind === 'draft_request' ? between(item.title, 'Information request for ', '')
    : item.kind === 'verify_sender_information' ? between(item.title, 'Verify what the referring office sent for ', '')
    : item.kind === 'confirm_evidence' ? between(item.title, 'Confirm what ', '’s documents show') : null))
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
    // Scheduling hand-offs (inside the practice): staff's "Schedule Tonjit Askarov · Jan 4, 10:00 AM requested by Dr. Saruhashi";
    // the physician's request sent back.
    case 'schedule_visit': return { name: patient ? `Schedule ${patient}` : item.title, reason: item.detail ? item.detail.charAt(0).toUpperCase() + item.detail.slice(1) : 'Visit requested' }
    case 'visit_returned': return { name: patient ?? item.title, reason: `Visit request sent back${item.detail ? ` · ${item.detail}` : ''}` }
    case 'learning_question': return { name: 'A question from your agent', reason: item.title }
    case 'capability_returned': case 'capability_notice':
      if (/ went back to shadow$/.test(item.title)) return { name: item.title.replace(/ went back to shadow$/, ': paused'), reason: 'Your agent stopped after “this was wrong” flags · review them to turn it back on' }
      return { name: item.title, reason: item.detail ?? '' }
    case 'intake_waiting': return { name: 'Received documents', reason: `${item.title.replace(/ waiting in Intake$/, '')} waiting in Intake` }
    default: return patient ? { name: patient, reason: item.status ?? item.detail ?? item.title } : { name: item.title, reason: item.detail ?? '' }
  }
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
export const countWord = (n: number) => (n < WORDS.length ? WORDS[n] : String(n))

/** "Also waiting: 4 fit questions and your agent’s readiness review." */
export function joinPhrases(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}
