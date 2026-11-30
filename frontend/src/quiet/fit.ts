import type { HomeItem, ReferralSummary } from '../pilotApi.ts'
import type { Voice } from './needs.ts'

/* The grouped fit questions, in the words the pop-up shows (calm pass). Pure. */

/** Why the agent is asking about a referral, from the triage's fit (never invented). */
export function fitWhy(fit: string | null | undefined, physician: boolean): string {
  const your = physician ? 'your' : 'the physician’s'
  if (fit === 'outside_scope') return `It looks outside ${your} scope, but part of it matches what ${physician ? 'you' : 'they'} see, so I won’t guess.`
  if (fit === 'possible') return `It partly matches ${your} rules; I couldn’t confirm the fit from what was sent.`
  return `None of ${your} confirmed rules clearly covers this referral, so I can’t tell whether it fits.`
}

export type FitQuestion = {
  key: string; kind: 'learning' | 'referral'; item: HomeItem
  meta: string; name: string; question: string; why: string; path: string
}

/** Each grouped fit question, in the words the pop-up shows (from the Home item and the referral list). */
export function fitQuestions(items: HomeItem[], referrals: ReferralSummary[] | null, voice: Voice): FitQuestion[] {
  const byId = new Map((referrals ?? []).map((item) => [item.id, item]))
  return items.map((item) => {
    if (item.kind === 'learning_question') return {
      key: `q-${item.question_id}`, kind: 'learning', item, path: item.path,
      meta: item.detail ?? 'Based on your recent corrections', name: 'A pattern in your decisions', question: item.title,
      why: 'If you say yes, it becomes a confirmed rule your agent follows (you can change it later in Rules). “It depends” leaves your rules as they are.',
    }
    const summary = item.referral_id ? byId.get(item.referral_id) : undefined
    const name = summary?.patient_name ?? item.patient_name ?? 'This referral'
    return {
      key: `r-${item.referral_id}`, kind: 'referral', item, path: item.path,
      meta: summary ? `${summary.referral_type} · from ${summary.sender_name}` : item.detail ?? '',
      name: summary?.patient_age != null ? `${name}, ${summary.patient_age}` : name,
      question: summary?.reason ? `“${summary.reason.trim().replace(/[.\s]+$/, '')}.” Would you see this referral, and what would decide it?` : 'Would you see this referral, and what would decide it?',
      why: fitWhy(summary?.fit, voice.physician),
    }
  })
}
