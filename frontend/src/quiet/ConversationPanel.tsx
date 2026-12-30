import { useCallback, useEffect, useRef, useState } from 'react'
import { getAssistantRecent, type RecentSubject } from '../pilotApi.ts'
import type { AskPage } from '../pilotApi.ts'
import { CloseIcon } from './Dialog.tsx'
import { PAGE_LABELS, subscribeAskDraft, type AskSubject, type PanelState } from './askState.ts'
import { FollowUp, Turns, useThread } from './conversation.tsx'
import { slotRef } from './slots.ts'
import { patientName } from './names.ts'

type Navigate = (path: string) => void

/**
 * The conversation panel (calm pass, mockup 2): the ONE Lamina thread, 440 px on the right; the
 * page column shrinks and shifts left (the shell animates the width). Phones: a full-screen
 * sheet that slides up. Answers stay short, evidence folded behind "Based on N sources". The
 * empty state holds the suggestions and your recent questions (the old "Continue" rail).
 * Escape or the close button closes it; the thread is kept.
 */
export function ConversationPanel({ state, onClose, onTaken, navigate, physician, doctor, page, chips, scopeSubject }: {
  state: PanelState; onClose: () => void; onTaken: () => void; navigate: Navigate; physician: boolean; doctor: string
  page: AskPage; chips: string[]; scopeSubject: AskSubject | null
}) {
  const thread = useThread(state.open)
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  // With the panel open (the ask bar is hidden), a teaching draft lands in this input instead; never sent for you.
  useEffect(() => {
    if (!state.open) return undefined
    return subscribeAskDraft((draft) => {
      if (draft) setText(draft)
      window.setTimeout(() => { const field = input.current; if (field) { field.focus(); const end = field.value.length; field.setSelectionRange(end, end) } }, 0)
    })
  }, [state.open])
  const end = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [recent, setRecent] = useState<RecentSubject[] | null>(null)
  const { take } = thread

  // A question handed over by the bar: send it (or prefill it) once.
  useEffect(() => {
    if (!state.open || !state.ask) return
    take(state.ask, (value) => setText(value))
    onTaken()
  }, [state.open, state.ask, take, onTaken])
  // Opening moves focus into the panel's input (the bar that had it is hidden now).
  useEffect(() => {
    if (!state.open) return undefined
    const timer = window.setTimeout(() => input.current?.focus({ preventScroll: true }), 60)
    return () => window.clearTimeout(timer)
  }, [state.open, state.opened])
  useEffect(() => { if (state.open) end.current?.scrollIntoView({ block: 'end' }) }, [thread.turns?.length, state.open])
  const empty = thread.turns !== null && thread.turns.length === 0
  useEffect(() => {
    if (!state.open || !empty || recent !== null) return
    getAssistantRecent().then((data) => setRecent(data.recent)).catch(() => setRecent([]))
  }, [state.open, empty, recent])

  const subject = thread.subject ?? null
  // Leaving a patient's page leaves their scope too (Home asks in general; another patient asks about them).
  const scopeId = scopeSubject?.referralId ?? null
  const { setSubject } = thread
  useEffect(() => { setSubject(scopeSubject) }, [scopeId]) // eslint-disable-line react-hooks/exhaustive-deps
  const ask = useCallback((value: string) => { setText(''); void thread.send(value, page, subject ?? scopeSubject) }, [thread, page, subject, scopeSubject])
  const onKey = (event: React.KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }

  return <aside ref={panel} className={`calm-panel ${state.open ? 'open' : ''}`} aria-label="Conversation with Lamina" aria-hidden={!state.open}
    inert={!state.open} onKeyDown={onKey}>
    <div className="calm-panel-inner">
      <div className="calm-panel-head">
        <div className="calm-panel-title">
          <h2>Lamina</h2>
          <p>{subject ? <>About {subject.patientName} · {subject.referralType}{' '}
            <button type="button" className="calm-text-button" onClick={() => thread.setSubject(null)}>Ask in general</button></>
            : physician ? 'One conversation, picked up from any page' : `${doctor}’s agent · one conversation, picked up from any page`}</p>
        </div>
        <button type="button" className="calm-close" aria-label="Close conversation" onClick={onClose}><CloseIcon /></button>
      </div>
      <div className="calm-panel-body">
        {thread.error && <p className="quiet-state error" role="alert">{thread.error}</p>}
        {thread.turns === null && !thread.error && <p className="quiet-state" role="status">Opening your conversation…</p>}
        {empty && <div className="calm-panel-empty">
          <p className="calm-panel-intro">Ask anything about your referrals, or give {physician ? 'your agent' : `${doctor}’s agent`} a task. It answers from your practice’s records and {physician ? 'your' : `${doctor}’s`} confirmed rules, and says when it doesn’t know.</p>
          {chips.length > 0 && <div className="calm-chips">{chips.slice(0, 3).map((chip) => <button key={chip} type="button" className="calm-chip" onClick={() => ask(chip)}>{chip}</button>)}</div>}
          {recent && recent.length > 0 && <section className="calm-recent" aria-labelledby="calm-recent-title">
            <h3 id="calm-recent-title" className="calm-label">Recent questions</h3>
            <ul>{recent.map((item) => <li key={item.key}><button type="button" className="calm-recent-item" onClick={() => {
              if (item.referral_id && item.patient_name) thread.setSubject({ referralId: item.referral_id, patientName: patientName(item.patient_name), referralType: item.referral_type ?? '' })
              setText(item.question); input.current?.focus()
            }}>
              <span className="calm-recent-q">“{item.question}”</span>
              <span className="calm-recent-meta">{item.patient_name ? `${patientName(item.patient_name)} · ${item.referral_type ?? ''}` : `Asked on ${PAGE_LABELS[item.page ?? 'home']}`}</span>
            </button></li>)}</ul>
          </section>}
        </div>}
        {thread.turns && thread.turns.length > 0 && <Turns turns={thread.turns} names={thread.names} physician={physician} doctor={doctor} navigate={navigate} compact endRef={end} />}
      </div>
      {/* ux-agent: the referral page's "Next step" tray sits here, directly above the input. */}
      <div className="calm-panel-tray" ref={slotRef('panel-tray')} />
      <div className="calm-panel-foot">
        <FollowUp id="calm-followup" value={text} onChange={setText} onSubmit={() => ask(text)} busy={thread.busy} inputRef={input}
          placeholder={empty ? (physician ? 'Ask Lamina or give it a task…' : `Ask ${doctor}’s agent…`) : subject ? `Ask about ${subject.patientName.split(/[\s,]+/)[0]}…` : 'Ask a follow-up…'}
          label={empty ? 'Ask Lamina' : 'Ask a follow-up'} />
      </div>
    </div>
  </aside>
}
