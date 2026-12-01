import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { getReferral, openReferralDocument, type PilotStatus, type ReferralDetail, type ReferralSummary, type RequirementAssessment } from '../pilotApi.ts'
import { physicianLabel, pilotErrorCopy, pilotPaths, REQUIREMENT_STATE_LABELS } from '../pilotState.ts'
import { takePendingAsk, type AskSubject } from './askState.ts'
import { FollowUp, Turns, useThread } from './conversation.tsx'
import { dateLabel, QuietLink, SectionState } from './parts.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/**
 * The one conversation as a full page: the deep link /me/ask (calm pass: the default experience
 * is the panel beside any page; this route stays for links and bookmarks). The same thread, full
 * answers, and the current subject's evidence beside it (inline on phones), each line with its
 * source. Inline actions call the SAME endpoints the pages use, only when the person clicks.
 */
export function ConversationPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  const thread = useThread(true)
  const [text, setText] = useState('')
  const [from, setFrom] = useState<string>(pilotPaths.home)
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const started = useRef(false)
  const { take } = thread
  useEffect(() => {
    if (started.current) return
    started.current = true
    const pending = takePendingAsk()
    if (pending?.from) setFrom(pending.from)
    take(pending, (value) => { setText(value); window.setTimeout(() => input.current?.focus(), 50) })
  }, [take])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }) }, [thread.turns?.length])
  const subject = thread.subject

  return <div className="calm-page calm-conversation">
    <main className="calm-main" aria-label="Conversation with Lamina">
      <h1 className="calm-h1">Conversation</h1>
      <div className="calm-convo-head">
        <QuietLink to={from} navigate={navigate}>← Back</QuietLink>
        <p className="calm-sub">{subject ? <>About <strong>{subject.patientName}</strong> · {subject.referralType}{' '}
          <button type="button" className="calm-text-button" onClick={() => thread.setSubject(null)}>Ask in general</button></>
          : <>{physician ? 'Your agent' : `${doctor}’s agent`} · one conversation, kept for your practice’s retention period</>}</p>
      </div>
      <SectionState loading={!thread.turns && !thread.error && 'Opening your conversation…'} error={thread.error} />
      {thread.turns && thread.turns.length === 0 && <p className="quiet-state">Ask anything about your referrals, or give the agent a task. It answers from your practice’s records and {physician ? 'your' : `${doctor}’s`} confirmed rules, and says when it doesn’t know.</p>}
      {thread.turns && <Turns turns={thread.turns} names={thread.names} physician={physician} doctor={doctor} navigate={navigate} compact={false} endRef={end} />}
      <FollowUp id="quiet-convo-text" value={text} onChange={setText} busy={thread.busy} inputRef={input} label="Message Lamina"
        onSubmit={() => { const value = text; setText(''); void thread.send(value, 'conversation', subject) }}
        placeholder={subject ? `Reply about ${subject.patientName}, or give a task…` : 'Reply or give a task…'} />
    </main>
    {subject && <Evidence subject={subject} summary={thread.names.get(subject.referralId) ?? null} physician={physician} doctor={doctor} navigate={navigate} />}
  </div>
}

const sourceOf = (item: RequirementAssessment): string => {
  if (item.state === 'sender_reported') return 'Reported by the referring office · not yet verified'
  if (item.state === 'missing' || item.state === 'optional_missing') return item.required ? 'Missing' : 'Not provided (helpful)'
  const evidence = item.evidence
  if (evidence?.kind === 'document') return `Document${evidence.page ? `, p. ${evidence.page}` : ''}${item.state === 'proposed_from_document' ? ' · confirm' : ''}`
  if (evidence?.kind === 'submitted_item') return 'Submitted with the referral'
  return REQUIREMENT_STATE_LABELS[item.state]
}

/** The current subject's evidence: each line with where it came from. Nothing here is sent anywhere. */
function Evidence({ subject, summary, physician, doctor, navigate }: { subject: AskSubject; summary: ReferralSummary | null; physician: boolean; doctor: string; navigate: Navigate }) {
  const [detail, setDetail] = useState<ReferralDetail | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setDetail(null); setError('')
    getReferral(subject.referralId).then((next) => { if (live) setDetail(next) }).catch((err) => { if (live) setError(errorText(err, 'Couldn’t load this referral')) })
    return () => { live = false }
  }, [subject.referralId])
  const requirements = detail?.recommendation?.requirements ?? []
  const rule = requirements[0] ? `${detail?.referral.referral_type} rule, v${requirements[0].rule_version}` : null
  const open = async (documentId: string) => { try { await openReferralDocument(documentId) } catch { /* the referral page has the documents */ } }
  return <aside className="quiet-evidence" aria-label="Referral evidence">
    <span className="quiet-eyebrow">Referral{detail ? ` · ${dateLabel(detail.referral.received_at)}` : ''}</span>
    <h2>{subject.patientName}{summary?.patient_age != null ? `, ${summary.patient_age}` : ''}</h2>
    <SectionState loading={!detail && !error && 'Loading the evidence…'} error={error} />
    {detail && <>
      <p className="quiet-quieter">From {detail.referral.sender.name}{detail.referral.sender.practice ? `, ${detail.referral.sender.practice}` : ''} · “{detail.referral.reason}”</p>
      {summary?.phase && <p className="quiet-evidence-status">{summary.phase.label}</p>}
      {requirements.length === 0 ? <p className="quiet-state">No requirements are set for this referral type, so completeness isn’t checked.</p>
        : <ul className="quiet-evidence-list">{requirements.map((item) => <li key={item.key} className={item.state === 'satisfied' ? '' : 'open'}>
          <span>{item.label}</span>
          {item.evidence?.kind === 'document' && item.evidence.document_id
            ? <button type="button" className="quiet-link-button" onClick={() => void open(item.evidence!.document_id!)}>{sourceOf(item)} ↗</button>
            : <span className="quiet-quieter">{sourceOf(item)}</span>}
        </li>)}</ul>}
      <p className="quiet-footnote">{rule ? `Checked against ${physician ? 'your' : `${doctor}’s`} rule “${rule}”. ` : ''}Nothing here is sent anywhere until {physician ? 'you or your staff act' : `you or ${doctor} act`}. The chart stays in your EHR.</p>
      <QuietLink to={pilotPaths.referral(subject.referralId)} navigate={navigate}>Open the referral to decide →</QuietLink>
    </>}
  </aside>
}
