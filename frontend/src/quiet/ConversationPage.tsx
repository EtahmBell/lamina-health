import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../api.ts'
import {
  confirmProposal, escalateReferral, getAssistant, getReferral, listReferrals, openReferralDocument, rejectProposal, requestInformation, sendAssistantMessage,
  type AgentCard, type AgentCardExecute, type AgentMessage, type PilotStatus, type ReferralDetail, type ReferralSummary, type RequirementAssessment,
} from '../pilotApi.ts'
import { physicianLabel, pilotErrorCopy, pilotPaths, REQUIREMENT_STATE_LABELS, setReferralPrefill } from '../pilotState.ts'
import { notifyPilotDataChanged } from '../pilotSync.ts'
import { SparkIcon } from './AskLamina.tsx'
import { PAGE_LABELS, takePendingAsk, type AskSubject } from './askState.ts'
import { QuietLink, SectionState } from './parts.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
type Turn = AgentMessage & { pendingReply?: boolean; failed?: string }
const RESOLVED = (card: AgentCard & { state?: string }) => !['ready', 'pending', undefined].includes(card.state)

/**
 * The one conversation (mockups 5 and 7). Every ask box continues this thread; each question shows
 * where it was asked from. The current subject's evidence sits beside the chat on web (inline on
 * phones), each line with its source. Inline actions call the SAME endpoints the pages use, only
 * when the person clicks; the chat gains no powers. A stated preference becomes a proposed change
 * to the representation (Confirm / Not now) through the existing proposal flow -- never auto-confirmed.
 */
export function ConversationPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  const [turns, setTurns] = useState<Turn[] | null>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [subject, setSubject] = useState<AskSubject | null>(null)
  const [from, setFrom] = useState<string>(pilotPaths.home)
  const [referrals, setReferrals] = useState<ReferralSummary[]>([])
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const started = useRef(false)

  const send = useCallback(async (value: string, page: AgentMessage['page'], about: AskSubject | null) => {
    const textValue = value.trim()
    if (!textValue) return
    const localId = `local-${Date.now()}`
    setTurns((current) => [...(current ?? []), { id: localId, role: 'user', text: textValue, intent: null, reply: null, interpreter: null, focus_referral_id: null,
      context_referral_id: about?.referralId ?? null, page, created_at: new Date().toISOString(), pendingReply: true }])
    setBusy(true)
    try {
      const { user_message, reply } = await sendAssistantMessage(textValue, about?.referralId ?? null, page)
      setTurns((current) => [...(current ?? []).filter((turn) => turn.id !== localId), user_message, reply])
      // The agent's focus becomes the subject when the person hadn't picked one.
      if (!about && reply.focus_referral_id) {
        const found = referrals.find((item) => item.id === reply.focus_referral_id)
        if (found) setSubject({ referralId: found.id, patientName: found.patient_name, referralType: found.referral_type })
      }
    } catch (err) {
      setTurns((current) => (current ?? []).map((turn) => turn.id === localId ? { ...turn, pendingReply: false, failed: errorText(err, 'I couldn’t take that in just now. Try again in a moment.') } : turn))
    } finally { setBusy(false) }
  }, [referrals])

  useEffect(() => {
    if (started.current) return
    started.current = true
    const pending = takePendingAsk()
    if (pending?.from) setFrom(pending.from)
    if (pending?.subject) setSubject(pending.subject)
    listReferrals().then(setReferrals).catch(() => setReferrals([]))
    getAssistant().then((data) => {
      setTurns(data.messages)
      if (pending?.text && pending.send) void send(pending.text, pending.page, pending.subject)
      else if (pending?.text) { setText(pending.text); window.setTimeout(() => input.current?.focus(), 50) }
    }).catch((err) => setError(errorText(err, 'Could not open your conversation')))
  }, [send])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }) }, [turns?.length])

  const names = useMemo(() => new Map(referrals.map((item) => [item.id, item])), [referrals])
  const contextOf = (turn: Turn) => {
    const about = turn.context_referral_id ? names.get(turn.context_referral_id) : null
    if (about) return `${about.patient_name} · ${about.referral_type}`
    return turn.page ? PAGE_LABELS[turn.page] : null
  }
  const submit = (event: FormEvent) => { event.preventDefault(); const value = text; setText(''); void send(value, 'conversation', subject) }

  return <div className="quiet-page quiet-conversation">
    <main className="quiet-main" aria-label="Conversation with Lamina">
      <h1 className="quiet-convo-title">Conversation</h1>
      <div className="quiet-convo-head">
        <QuietLink to={from} navigate={navigate}>← Back</QuietLink>
        <p className="quiet-convo-scope">{subject ? <>About <strong>{subject.patientName}</strong> · {subject.referralType}{' '}
          <button type="button" className="quiet-link-button" onClick={() => setSubject(null)}>Ask in general</button></>
          : <>{physician ? 'Your agent' : `${doctor}’s agent`} · one conversation, kept for your practice’s retention period</>}</p>
      </div>
      <SectionState loading={!turns && !error && 'Opening your conversation…'} error={error} />
      {turns && turns.length === 0 && <p className="quiet-state">Ask anything about your referrals, or give the agent a task. It answers from your practice’s records and {physician ? 'your' : `${doctor}’s`} confirmed rules, and says when it doesn’t know.</p>}
      <div className="quiet-thread" aria-live="polite">
        {(turns ?? []).map((turn) => turn.role === 'user'
          ? <div key={turn.id} className="quiet-turn-user">
            {contextOf(turn) && <span className="quiet-turn-context">Looking at: {contextOf(turn)}</span>}
            <div className="quiet-bubble">{turn.text}</div>
            {turn.pendingReply && <span className="quiet-typing" role="status" aria-label="Lamina is answering"><i /><i /><i /></span>}
            {turn.failed && <p className="quiet-state error" role="alert">{turn.failed}</p>}
          </div>
          : <AgentTurn key={turn.id} turn={turn} physician={physician} doctor={doctor} navigate={navigate} />)}
        <div ref={end} />
      </div>
      <form className="quiet-convo-input" onSubmit={submit}>
        <label htmlFor="quiet-convo-text" className="sr-only">Message Lamina</label>
        <SparkIcon />
        <input id="quiet-convo-text" ref={input} value={text} onChange={(event) => setText(event.target.value)} autoComplete="off"
          placeholder={subject ? `Reply about ${subject.patientName}, or give a task…` : 'Reply or give a task…'} />
        <button type="submit" className="quiet-send" aria-label="Send" disabled={busy || !text.trim()}>↑</button>
      </form>
    </main>
    {subject && <Evidence subject={subject} summary={names.get(subject.referralId) ?? null} physician={physician} doctor={doctor} navigate={navigate} />}
  </div>
}

function AgentTurn({ turn, physician, doctor, navigate }: { turn: Turn; physician: boolean; doctor: string; navigate: Navigate }) {
  const reply = turn.reply ?? { paragraphs: [turn.text] }
  return <div className="quiet-turn-agent">
    {reply.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
    {(reply.bullets ?? []).length > 0 && <ul>{reply.bullets!.map((bullet, index) => <li key={index}>{bullet}</li>)}</ul>}
    {(reply.cards ?? []).length > 0 && <div className="quiet-turn-actions">{reply.cards!.map((card, index) => card.kind === 'proposal'
      ? <ProposalCard key={index} card={card} physician={physician} doctor={doctor} />
      : <ActionCard key={index} card={card} navigate={navigate} />)}</div>}
  </div>
}

/** An action the agent prepared: it runs an existing endpoint only when the person clicks. */
function ActionCard({ card, navigate }: { card: AgentCard & { state?: string; state_label?: string }; navigate: Navigate }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle')
  const execute = card.execute as AgentCardExecute | undefined
  const run = async () => {
    if (!execute) { if (card.path) navigate(card.path); return }
    setState('busy')
    try {
      if (execute.type === 'create_information_request') await requestInformation(execute.referral_id, execute.items, '')
      else if (execute.type === 'escalate') await escalateReferral(execute.referral_id, '')
      else if (execute.type === 'open_referral_draft') { setReferralPrefill(execute.draft); navigate(pilotPaths.newReferral); return }
      setState('done')
    } catch (err) { setState(errorText(err, 'That didn’t work. Open the referral to try again.')) }
  }
  if (RESOLVED(card)) return <p className="quiet-card-note">{card.label} · <strong>{card.state_label ?? 'Done'}</strong></p>
  return <div className="quiet-action">
    <button type="button" className={`quiet-button ${execute ? 'primary' : ''}`} disabled={state === 'busy' || state === 'done'} onClick={() => void run()}
      aria-label={[card.action || card.label, card.label !== card.action ? card.label : '', card.detail].filter(Boolean).join(': ')}>
      {state === 'done' ? 'Done' : card.action || card.label}</button>
    {(card.label || card.detail) && <span className="quiet-action-detail">{[card.label !== card.action ? card.label : '', card.detail].filter(Boolean).join(' · ')}</span>}
    {state !== 'idle' && state !== 'busy' && state !== 'done' && <span className="quiet-state error" role="alert">{state}</span>}
  </div>
}

/** "Proposed change to how I represent you": the existing proposal → confirm flow. Never auto-confirmed. */
function ProposalCard({ card, physician, doctor }: { card: AgentCard & { state?: string; state_label?: string }; physician: boolean; doctor: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'confirmed' | 'declined' | string>('idle')
  const decide = async (confirm: boolean) => {
    if (!card.proposal_id) return
    setState('busy')
    try {
      if (confirm) await confirmProposal(card.proposal_id); else await rejectProposal(card.proposal_id)
      setState(confirm ? 'confirmed' : 'declined'); notifyPilotDataChanged()
    } catch (err) { setState(errorText(err, 'That didn’t work. Open Train to review it.')) }
  }
  const resolved = RESOLVED(card) || state === 'confirmed' || state === 'declined'
  return <div className="quiet-proposal">
    <div className="quiet-proposal-text">
      <span className="quiet-eyebrow">{physician ? 'Proposed change to how I represent you' : `Suggested change to how the agent represents ${doctor}`}</span>
      <span>{card.label}{card.detail ? ` — ${card.detail}` : ''}</span>
    </div>
    {resolved ? <strong className="quiet-proposal-state">{state === 'confirmed' ? 'Confirmed' : state === 'declined' ? 'Not now' : card.state_label ?? 'Done'}</strong>
      : physician ? <div className="quiet-proposal-actions">
        <button type="button" className="quiet-pill primary" disabled={state === 'busy'} onClick={() => void decide(true)}>Confirm</button>
        <button type="button" className="quiet-pill" disabled={state === 'busy'} onClick={() => void decide(false)}>Not now</button>
      </div> : <span className="quiet-quieter">Waiting for {doctor} to confirm. It changes nothing until then.</span>}
    {state !== 'idle' && !['busy', 'confirmed', 'declined'].includes(state) && <p className="quiet-state error" role="alert">{state}</p>}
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
    <span className="quiet-eyebrow">Referral{detail ? ` · ${new Date(detail.referral.received_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}</span>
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
