import type { HomeProjection, LearningSummary } from '../pilotApi.ts'
import { dayIn } from './dates.ts'
import { joinPhrases, type Voice } from './needs.ts'

/* Home's two sentences below the rows (calm pass). Pure: tested without a browser. */

/**
 * "Moving without you": one paragraph about what staff or the referring office have today --
 * from the same lists (waiting, today's replies, requests prepared for someone else to send).
 */
export function movingLine(home: HomeProjection, voice: Voice, now: Date = new Date()): string {
  const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
  const word = (n: number) => (n < words.length ? words[n] : String(n))
  const lower = (n: number) => word(n).toLowerCase()
  const staff = home.waiting.filter((item) => item.kind === 'waiting_staff').length
  const office = home.waiting.filter((item) => item.kind === 'waiting_sender').length
  const physician = home.waiting.filter((item) => item.kind === 'waiting_physician').length
  const today = dayIn(now)
  const replies = home.done.filter((item) => item.kind === 'sender_response_received' && item.at && dayIn(new Date(item.at)) === today).length
  const packets = home.waiting.filter((item) => /request to send/i.test(item.title)).length
  const parts: string[] = []
  const total = staff + office + physician
  if (total === 0) parts.push('Nothing is with anyone else right now.')
  else {
    const who = [
      voice.physician ? (staff ? `${lower(staff)} with staff` : '') : (physician ? `${lower(physician)} waiting on ${voice.doctor}` : ''),
      !voice.physician && staff ? `${lower(staff)} with other staff` : '',
      office ? `${lower(office)} waiting on the referring office` : '',
    ].filter(Boolean)
    parts.push(`${word(total)} ${total === 1 ? 'referral is' : 'referrals are'} moving without you: ${joinPhrases(who)}.`)
  }
  const news = [replies ? `${lower(replies)} ${replies === 1 ? 'reply' : 'replies'} came in today` : '', packets ? `${lower(packets)} ${packets === 1 ? 'request is' : 'requests are'} prepared for staff to send, not sent yet` : ''].filter(Boolean)
  if (news.length) parts.push(`${news.join(', and ').replace(/^./, (c) => c.toUpperCase())}.`)
  return parts.join(' ')
}

/** The footer line: the agent's mode, in words ("Shadow mode: it recommends, you decide"). */
export function agentModeLine(summary: LearningSummary | null | undefined, voice: Voice): string {
  if (summary === undefined) return voice.physician ? 'Your agent: checking its status…' : `${voice.doctor}’s agent: checking its status…`
  const state = summary?.lifecycle?.state
  const whose = voice.physician ? 'Your agent' : `${voice.doctor}’s agent`
  const decides = voice.physician ? 'you decide' : `${voice.doctor} decides`
  const partly = summary?.lifecycle?.capabilities_line
  if (partly) return `${whose}: ${partly.replace(/^./, (c) => c.toLowerCase())}. It prepares drafts for review; ${decides}.`
  if (state === 'shadow') return `${whose} is in shadow mode: it recommends, ${decides}.`
  if (state === 'initializing') return `${whose} is still being set up: it records referrals but doesn’t represent ${voice.physician ? 'you' : voice.doctor} yet.`
  if (summary?.lifecycle?.label) return `${whose}: ${summary.lifecycle.label.replace(/^./, (c) => c.toLowerCase())}`
  return `${whose}’s status isn’t available right now.`
}
