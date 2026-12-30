import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { ApiError } from '../api.ts'
import {
  confirmProposal, escalateReferral, getAssistant, listReferrals, rejectProposal, requestInformation, sendAssistantMessage,
  type AgentCard, type AgentCardExecute, type AgentMessage, type ReferralSummary,
} from '../pilotApi.ts'
import { pilotErrorCopy, pilotPaths, setReferralPrefill } from '../pilotState.ts'
import { notifyPilotDataChanged } from '../pilotSync.ts'
import { foldLabel, PAGE_LABELS, shortAnswer, type AskSubject, type PendingAsk } from './askState.ts'
import { sentenceCase } from './agentView.ts'
import { patientName } from './names.ts'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
export type Turn = AgentMessage & { pendingReply?: boolean; failed?: string }
const RESOLVED = (card: AgentCard & { state?: string }) => !['ready', 'pending', undefined].includes(card.state)

/**
 * The ONE Lamina thread (server-side, the practice's retention period). The panel and the
 * /me/ask deep link both use this: load the thread once, send, and keep the subject (who a
 * question is about) when asked from a referral or patient page.
 */
export function useThread(active: boolean) {
  const [turns, setTurns] = useState<Turn[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [subject, setSubject] = useState<AskSubject | null>(null)
  const [referrals, setReferrals] = useState<ReferralSummary[]>([])
  const loading = useRef<Promise<void> | null>(null)
  const referralsRef = useRef(referrals)
  referralsRef.current = referrals

  const load = useCallback(() => {
    if (!loading.current) {
      listReferrals().then(setReferrals).catch(() => setReferrals([]))
      loading.current = getAssistant().then((data) => { setTurns(data.messages); setError('') })
        .catch((err) => { setError(errorText(err, 'Could not open your conversation')); loading.current = null })
    }
    return loading.current ?? Promise.resolve()
  }, [])
  useEffect(() => { if (active) void load() }, [active, load])

  const send = useCallback(async (value: string, page: AgentMessage['page'], about: AskSubject | null) => {
    const text = value.trim()
    if (!text) return
    await load()
    const localId = `local-${Date.now()}`
    setTurns((current) => [...(current ?? []), { id: localId, role: 'user', text, intent: null, reply: null, interpreter: null, focus_referral_id: null,
      context_referral_id: about?.referralId ?? null, page, created_at: new Date().toISOString(), pendingReply: true }])
    setBusy(true)
    try {
      const { user_message, reply } = await sendAssistantMessage(text, about?.referralId ?? null, page)
      setTurns((current) => [...(current ?? []).filter((turn) => turn.id !== localId), user_message, reply])
      // The agent's focus becomes the subject when the person hadn't picked one.
      if (!about && reply.focus_referral_id) {
        const found = referralsRef.current.find((item) => item.id === reply.focus_referral_id)
        if (found) setSubject({ referralId: found.id, patientName: patientName(found.patient_name), referralType: found.referral_type })
      }
    } catch (err) {
      setTurns((current) => (current ?? []).map((turn) => turn.id === localId ? { ...turn, pendingReply: false, failed: errorText(err, 'I couldn’t take that in just now. Try again in a moment.') } : turn))
    } finally { setBusy(false) }
  }, [load])

  /** Take a question handed over by the ask bar (or "Test your agent"): send it, or prefill it. */
  const take = useCallback((ask: PendingAsk | null, prefill: (text: string) => void) => {
    if (!ask) return
    if (ask.subject !== undefined) setSubject(ask.subject)
    if (ask.text && ask.send) void send(ask.text, ask.page, ask.subject)
    else if (ask.text) prefill(ask.text)
  }, [send])

  const names = useMemo(() => new Map(referrals.map((item) => [item.id, item])), [referrals])
  return { turns, error, busy, subject, setSubject, send, take, names, load }
}

/** The thread's turns. `compact` (the panel): short answers, evidence folded behind "Based on N sources". */
export function Turns({ turns, names, physician, doctor, navigate, compact, endRef }: {
  turns: Turn[]; names: Map<string, ReferralSummary>; physician: boolean; doctor: string; navigate: Navigate; compact: boolean; endRef?: RefObject<HTMLDivElement | null>
}) {
  const contextOf = (turn: Turn) => {
    const about = turn.context_referral_id ? names.get(turn.context_referral_id) : null
    if (about) return `${patientName(about.patient_name)} · ${about.referral_type}`
    return turn.page ? PAGE_LABELS[turn.page] : null
  }
  return <div className="calm-thread" aria-live="polite">
    {turns.map((turn) => turn.role === 'user'
      ? <div key={turn.id} className="calm-turn-user">
        {!compact && contextOf(turn) && <span className="calm-turn-context">Looking at: {contextOf(turn)}</span>}
        <div className="calm-bubble">{turn.text}</div>
        {turn.pendingReply && <span className="calm-typing" role="status" aria-label="Lamina is answering"><i /><i /><i /></span>}
        {turn.failed && <p className="quiet-state error" role="alert">{turn.failed}</p>}
      </div>
      : <AgentTurn key={turn.id} turn={turn} physician={physician} doctor={doctor} navigate={navigate} compact={compact}
        about={turn.focus_referral_id ? names.get(turn.focus_referral_id) ?? null : null} />)}
    <div ref={endRef} />
  </div>
}

function AgentTurn({ turn, physician, doctor, navigate, compact, about }: { turn: Turn; physician: boolean; doctor: string; navigate: Navigate; compact: boolean; about: ReferralSummary | null }) {
  const reply = turn.reply ?? { paragraphs: [turn.text] }
  const [open, setOpen] = useState(false)
  const answer = shortAnswer(reply)
  const paragraphs = compact ? answer.shown : reply.paragraphs
  const bullets = compact ? answer.list : reply.bullets ?? []
  const folded = compact && answer.sources > 0
  // The panel links the answer's patient once ("Open X's referral"); a card to the same page isn't repeated.
  const aboutPath = about ? pilotPaths.referral(about.id) : null
  const cards = (reply.cards ?? []).filter((card) => !(compact && aboutPath && card.kind === 'link' && card.path === aboutPath))
  return <div className="calm-turn-agent">
    {paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
    {bullets.length > 0 && <ul>{bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}</ul>}
    {folded && <>
      <button type="button" className="calm-sources" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? (answer.listAnswer ? 'Show fewer' : 'Hide sources') : `${foldLabel(answer)} ›`}</button>
      {open && <div className="calm-sources-list">
        {answer.foldedParagraphs.map((paragraph, index) => <p key={`p${index}`}>{paragraph}</p>)}
        {answer.foldedBullets.length > 0 && <ul>{answer.foldedBullets.map((bullet, index) => <li key={index}>{bullet}</li>)}</ul>}
      </div>}
    </>}
    {cards.length > 0 && <div className="calm-turn-actions">{cards.map((card, index) => card.kind === 'proposal'
      ? <ProposalCard key={index} card={card} physician={physician} doctor={doctor} navigate={navigate} />
      : <ActionCard key={index} card={card} navigate={navigate} compact={compact} />)}</div>}
    {compact && about && (typeof window === 'undefined' || window.location.pathname !== pilotPaths.referral(about.id)) && <a className="calm-open-link" href={pilotPaths.referral(about.id)} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.referral(about.id)) }}>
      Open {patientName(about.patient_name).split(/[\s,]+/)[0]}’s referral →</a>}
  </div>
}

/** An action the agent prepared: it runs an existing endpoint only when the person clicks. */
function ActionCard({ card, navigate, compact = false }: { card: AgentCard & { state?: string; state_label?: string }; navigate: Navigate; compact?: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle')
  const execute = card.execute as AgentCardExecute | undefined
  // In the panel a plain link stays a quiet link (the answer already names who it is): no row of "Open" buttons.
  if (compact && !execute && card.path && card.kind === 'link') {
    return <a className="calm-card-link" href={card.path} onClick={(event) => { event.preventDefault(); navigate(card.path!) }}>{card.label} →</a>
  }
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
  if (RESOLVED(card)) return <p className="calm-card-note">{card.label} · <strong>{card.state_label ?? 'Done'}</strong></p>
  return <div className="calm-action">
    <button type="button" className={`calm-pill ${execute ? 'primary' : ''}`} disabled={state === 'busy' || state === 'done'} onClick={() => void run()}
      aria-label={[card.action || card.label, card.label !== card.action ? card.label : '', card.detail].filter(Boolean).join(': ')}>
      {state === 'done' ? 'Done' : card.action || card.label}</button>
    {(card.label || card.detail) && <span className="calm-action-detail">{[card.label !== card.action ? card.label : '', card.detail].filter(Boolean).join(' · ')}</span>}
    {state !== 'idle' && state !== 'busy' && state !== 'done' && <span className="quiet-state error" role="alert">{state}</span>}
  </div>
}

/** "Proposed change to how I represent you": the existing proposal → confirm flow. Never auto-confirmed. */
function ProposalCard({ card, physician, doctor, navigate }: { card: AgentCard & { state?: string; state_label?: string }; physician: boolean; doctor: string; navigate: Navigate }) {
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
  const rule = card.rule
  if (rule) {
    // agent_mockups 14: the proposed rule as one card -- type · section, the rule in serif, Confirm rule / Edit.
    const eyebrow = [physician ? 'New rule' : 'Suggested rule', rule.referral_type, rule.section].filter(Boolean).join(' · ')
    const edit = () => { if (card.path) navigate(card.path) }
    return <div className="calm-proposal calm-rule-card">
      <span className="calm-eyebrow">{eyebrow}</span>
      <p className="calm-rule-text">{sentenceCase(rule.text)}</p>
      {resolved ? <strong className="calm-proposal-state">{state === 'confirmed' ? 'Confirmed' : state === 'declined' ? 'Not now' : card.state_label ?? 'Done'}</strong>
        : physician ? <>
          <div className="calm-proposal-actions">
            {rule.structured !== false && <button type="button" className="calm-pill primary" disabled={state === 'busy'} onClick={() => void decide(true)}>Confirm rule</button>}
            <button type="button" className={`calm-pill ${rule.structured === false ? 'primary' : ''}`} disabled={state === 'busy'} onClick={edit}>Edit</button>
          </div>
          <p className="calm-rule-note">{rule.structured === false ? 'Kept as a note: edit it into a rule to use it. ' : ''}Not used until you confirm.</p>
        </> : <p className="calm-rule-note">Waiting for {doctor} to confirm. It changes nothing until then.</p>}
      {state !== 'idle' && !['busy', 'confirmed', 'declined'].includes(state) && <p className="quiet-state error" role="alert">{state}</p>}
    </div>
  }
  return <div className="calm-proposal">
    <div className="calm-proposal-text">
      <span className="calm-eyebrow">{physician ? 'Proposed change to how I represent you' : `Suggested change to how the agent represents ${doctor}`}</span>
      <span>{card.label}{card.detail ? ` — ${card.detail}` : ''}</span>
    </div>
    {resolved ? <strong className="calm-proposal-state">{state === 'confirmed' ? 'Confirmed' : state === 'declined' ? 'Not now' : card.state_label ?? 'Done'}</strong>
      : physician ? <div className="calm-proposal-actions">
        <button type="button" className="calm-pill" disabled={state === 'busy'} onClick={() => void decide(false)}>Not now</button>
        <button type="button" className="calm-pill primary" disabled={state === 'busy'} onClick={() => void decide(true)}>Confirm</button>
      </div> : <span className="calm-quiet">Waiting for {doctor} to confirm. It changes nothing until then.</span>}
    {state !== 'idle' && !['busy', 'confirmed', 'declined'].includes(state) && <p className="quiet-state error" role="alert">{state}</p>}
  </div>
}

/** The serif follow-up input (the panel and the deep link). */
export function FollowUp({ id, value, onChange, onSubmit, busy, placeholder, inputRef, label = 'Ask a follow-up' }: {
  id: string; value: string; onChange: (value: string) => void; onSubmit: () => void; busy: boolean; placeholder: string
  inputRef?: RefObject<HTMLInputElement | null>; label?: string
}) {
  const submit = (event: FormEvent) => { event.preventDefault(); if (value.trim()) onSubmit() }
  return <form className="calm-followup" onSubmit={submit}>
    <label htmlFor={id} className="sr-only">{label}</label>
    <input id={id} ref={inputRef} value={value} onChange={(event) => onChange(event.target.value)} autoComplete="off" placeholder={placeholder} />
    <button type="submit" className="calm-send" aria-label="Send" disabled={busy || !value.trim()}><SendIcon /></button>
  </form>
}

export const SendIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
export const SparkIcon = () => <svg className="calm-spark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /></svg>
