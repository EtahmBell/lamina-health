/* Referral follow-ups: the visit (scheduling hand-off) and the agent's line, as plain functions.
 *
 * TRUE-STAGE RULE: nothing here says sent, received or confirmed unless that event exists. A visit request is
 * "Requested · not confirmed" until a practice member recorded the booked time; a request for information is
 * "asked" only once it was sent (sent_at). Lamina books nothing: staff book the visit in the practice's EHR.
 * Everything is in the practice's time zone (dates.ts). */
import type { Modality, ReferralDetail, VisitRequest } from '../pilotApi.ts'
import { dateLabel, dayIn, practiceTimeZone } from './dates.ts'
import type { Reader } from './referralView.ts'

const ZONELESS_DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CLOSED = new Set(['accepted', 'redirected', 'declined'])
const space = (text: string) => text.replace(/ /g, ' ')

/**
 * A calendar day ("2027-01-04") as "Jan 4". The year shows only when it isn't this year AND the day isn't within
 * the next six months: a visit booked on Dec 30 for Jan 4 reads "Jan 4". Never shifted by a zone.
 */
export function calendarWords(day: string, now: Date = new Date()): string {
  const match = ZONELESS_DAY.exec(day)
  if (!match) return day
  const label = `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`
  const today = dayIn(now)
  const ahead = (Date.parse(day) - Date.parse(today)) / 86_400_000
  return match[1] === today.slice(0, 4) || (ahead >= 0 && ahead <= 183) ? label : `${label}, ${match[1]}`
}

/** A visit time's two parts: { day: "Jan 4" (with the year when it isn't this year), clock: "10:00 AM" }. */
export function visitParts(iso: string | null | undefined, now: Date = new Date()): { day: string; clock: string } | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return { day: calendarWords(dayIn(date), now),
    clock: space(date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: practiceTimeZone() })) }
}

/** A visit time: "Jan 4, 10:00 AM" (the year only when it isn't this year), in the practice's zone. */
export function visitTime(iso: string | null | undefined, now: Date = new Date()): string {
  const parts = visitParts(iso, now)
  return parts ? `${parts.day}, ${parts.clock}` : ''
}

/** What was asked: "Jan 4, 10:00 AM", "within 2 weeks", "within a month", "Jan 4 – Jan 15". */
export function visitWhen(visit: Pick<VisitRequest, 'when' | 'requested_time' | 'window' | 'window_start' | 'window_end'>, now: Date = new Date()): string {
  if (visit.when === 'specific') return visitTime(visit.requested_time, now)
  if (visit.window === 'range' && visit.window_start && visit.window_end) return `${calendarWords(visit.window_start, now)} – ${calendarWords(visit.window_end, now)}`
  return visit.window === 'within_month' ? 'within a month' : 'within 2 weeks'
}

/** The Schedule pop-up's visit type: the accepted visit type (eConsult reads as Telehealth), else In person. */
export function defaultVisitType(modality: Modality | null | undefined): 'in_person' | 'telehealth' {
  return modality === 'econsult' ? 'telehealth' : 'in_person'
}

/* ------------------------------------------------------------------ the Visit fact */

export type VisitChip =
  | { kind: 'unset'; text: string; tip: string }
  | { kind: 'schedule'; text: string; tip?: undefined }
  | { kind: 'requested'; text: string; tip: string }
  | { kind: 'confirmed'; text: string; tip: string }

/**
 * The fourth fact after Received. Before a decision: "Not set" (you can schedule after you accept). Accepted
 * with no visit (or one sent back): the physician's "Schedule" button. Requested: "Requested Jan 4, 10:00 AM"
 * (sent to Front desk · not confirmed yet). Confirmed: "Jan 4, 10:00 AM" (confirmed by Front desk, Dec 30).
 * Declined or redirected: no Visit fact (null).
 */
export function visitChip(detail: Pick<ReferralDetail, 'referral' | 'visit'>, reader: Reader, now: Date = new Date()): VisitChip | null {
  const status = detail.referral.status
  if (status === 'declined' || status === 'redirected') return null
  const visit = detail.visit ?? null
  if (status !== 'accepted') {
    return { kind: 'unset', text: 'Not set', tip: reader.physician ? 'You can schedule after you accept.' : `${reader.doctor} can schedule after accepting.` }
  }
  if (visit?.status === 'requested') {
    return { kind: 'requested', text: `Requested ${visitWhen(visit, now)}`, tip: `Sent to ${reader.physician ? visit.sent_to : 'you'} · not confirmed yet` }
  }
  if (visit?.status === 'confirmed' && visit.confirmed_time) {
    return { kind: 'confirmed', text: visitTime(visit.confirmed_time, now), tip: `Confirmed by ${visit.outcome_by_name ?? visit.sent_to}${visit.outcome_at ? `, ${dateLabel(visit.outcome_at)}` : ''}` }
  }
  if (reader.physician) return { kind: 'schedule', text: 'Schedule' }
  return { kind: 'unset', text: 'Not set', tip: visit?.status === 'returned' ? `Sent back to ${reader.doctor}` : `${reader.doctor} hasn’t asked for a visit yet.` }
}

/* ------------------------------------------------------------------ the agent's line */

/** "today", "yesterday", "Dec 27" -- a day the reader can place, for "I asked yesterday". */
function askedDay(iso: string, now: Date): string {
  const days = Math.round((Date.parse(dayIn(now)) - Date.parse(dayIn(new Date(iso)))) / 86_400_000)
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : dateLabel(iso)
}

/** "Dr. Cha’s office" from "Dr. Mina Cha"; else the practice ("Rivera Family Medicine"); else "the referring office". */
export function officeWords(sender: { name: string; practice: string | null }): string {
  const doctor = /^Dr\.?\s+(?:.*\s)?([A-Z][\w’'-]+)(?:\s*\(.*\))?$/.exec(sender.name.trim())
  if (doctor) return `Dr. ${doctor[1]}’s office`
  return sender.practice?.trim() || 'the referring office'
}

/** "diabetes" from "Diabetes management" (the rules' subject, in the reader's words). */
function ruleSubject(type: string): string {
  return type.trim().toLowerCase().replace(/\s+(management|care|consult|consultation|evaluation|referral)s?$/, '')
}

/**
 * The agent's line after the reason: a grey tail in the same Lead paragraph, built only from recorded state
 * and events, always true (see TRUE-STAGE RULE). The physician reads "I"; staff read "Dr. X’s agent". When no
 * template fits, there is no tail (null). One case, in this order:
 *  - a correction a newer rule disagrees with;
 *  - accepted: the visit (confirmed, requested, sent back, or not set yet);
 *  - waiting on the referring office for items asked for (a request that was sent);
 *  - a fit question (the rules don't clearly cover it);
 *  - ready for the decision: one thing differs from usual, or everything is in (and who marked it ready);
 *  - nothing pending (no one's move).
 */
export function agentLine(detail: ReferralDetail, reader: Reader, now: Date = new Date()): string | null {
  const { referral } = detail
  const you = reader.physician
  const agent = you ? 'I' : `${reader.doctor}’s agent`
  const your = you ? 'your' : `${reader.doctor}’s`
  const status = referral.status
  if (status === 'declined' || status === 'redirected') return null

  if (!CLOSED.has(status) && (detail.correction_conflicts ?? []).length > 0) {
    const conflict = detail.correction_conflicts![0]
    const whose = you && conflict.corrected_by_you ? 'your' : `${conflict.corrected_by_name ?? reader.doctor}’s`
    return you ? `This is here because ${whose} correction differs from a newer rule.`
      : `This is waiting on ${reader.doctor} because ${whose} correction differs from a newer rule.`
  }

  if (status === 'accepted') {
    const visit = detail.visit ?? null
    if (visit?.status === 'confirmed' && visit.confirmed_time) {
      const { day, clock } = visitParts(visit.confirmed_time, now)!
      return `The visit is ${day} at ${clock}. ${you ? 'I’ll' : `${agent} will`} flag anything new before then.`
    }
    if (visit?.status === 'requested') {
      return you ? `I sent your visit request to ${visit.sent_to}. They haven’t confirmed yet.`
        : `${agent} sent the visit request to you. It isn’t confirmed yet.`
    }
    if (visit?.status === 'returned') {
      const by = visit.outcome_by_name ?? visit.sent_to
      return you ? `${by} sent your visit request back${visit.outcome_note ? `: “${visit.outcome_note.replace(/[.\s]+$/, '')}.”` : '.'}`
        : `The visit request went back to ${reader.doctor}.`
    }
    const at = detail.signoff?.created_at ?? referral.disposition?.at
    if (!at) return null
    const when = askedDay(at, now)
    return `${you ? 'You' : reader.doctor} accepted it ${when}. Scheduling hasn’t been set yet.`
  }

  const asked = (detail.information_requests ?? []).filter((request) => (request.status === 'sent' || request.status === 'partially_resolved') && request.sent_at)
  if (asked.length > 0) {
    const latest = asked[asked.length - 1]
    const count = detail.standing?.open_items.length || latest.items.length
    if (count > 0) {
      const items = `${count} item${count === 1 ? '' : 's'}`
      const office = officeWords(referral.sender)
      return you ? `I’m waiting on ${items} from ${office}; I asked ${askedDay(latest.sent_at!, now)}.`
        : `${agent} is waiting on ${items} from ${office}; asked ${askedDay(latest.sent_at!, now)}.`
    }
  }

  const recommendation = detail.recommendation
  if (recommendation?.fit === 'unknown' && (status === 'ready_for_review' || recommendation.requires_physician)) {
    return you ? 'Your rules don’t clearly cover this one, so I brought it to you.'
      : `${reader.doctor}’s rules don’t clearly cover this one, so ${agent} brought it to them.`
  }

  if (status === 'ready_for_review' && recommendation && detail.standing?.complete && !detail.standing.no_requirements) {
    if (recommendation.fit === 'possible' || (recommendation.conflicts ?? []).length > 0) {
      return you ? 'I checked it against your rules; one thing differs from what you usually do. See Why.'
        : `${agent} checked it against ${your} rules; one thing differs from what ${reader.doctor} usually does. See Why.`
    }
    const subject = ruleSubject(referral.referral_type)
    const marked = referral.handoff?.kind === 'ready'
      ? [...detail.history].reverse().find((event) => event.event_type === 'referral_marked_ready') : undefined
    const who = marked ? (marked.actor_is_you ? 'you' : marked.actor_name) : null
    return `${agent} checked it against ${your} ${subject} rules: everything’s in${who ? `, and ${who} marked it ready` : ''}.`
  }

  if (detail.phase && detail.phase.owner === 'none' && !detail.phase.needs_you) {
    return you ? 'Nothing needs you here. I’m keeping an eye out for updates.'
      : `Nothing needs you here. ${agent} is keeping an eye out for updates.`
  }
  return null
}
