import { useEffect, useId, useState, useSyncExternalStore, type FormEvent, type RefObject } from 'react'
import type { AskPage } from '../pilotApi.ts'
import { pilotPaths } from '../pilotState.ts'
import { getAskScope, openPanel, setAskScope, setPendingAsk, subscribeAskDraft, subscribeAskScope, type AskScope, type AskSubject } from './askState.ts'
import { SendIcon, SparkIcon } from './conversation.tsx'
import { slotRef } from './slots.ts'

type Navigate = (path: string) => void
export { SparkIcon }

/**
 * Hand a question to the one conversation. Inside the shell it opens the conversation panel and
 * sends there; without a shell (or before one mounts) it falls back to the /me/ask deep link.
 */
export function askLamina(navigate: Navigate, text: string, page: AskPage, subject: AskSubject | null = null, send = true) {
  const value = text.trim()
  if (!value) return
  const ask = { text: value, page, subject, send, from: typeof window === 'undefined' ? '' : window.location.pathname }
  if (openPanel(ask)) return
  setPendingAsk(ask)
  navigate(pilotPaths.ask)
}

/**
 * A page says what the one ask bar is about: its page (for "Looking at: …") and, on a referral
 * or patient page, the patient a question is about by default. Cleared when the page unmounts.
 */
export function useAskScope(page: AskPage, subject: AskSubject | null = null, placeholder?: string, chips?: string[]) {
  const key = JSON.stringify([page, subject, placeholder, chips])
  useEffect(() => {
    const next: AskScope = { page, subject, placeholder, chips }
    setAskScope(next)
    return () => { if (getAskScope() === next) setAskScope(null) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

export function useCurrentAskScope(): AskScope | null {
  return useSyncExternalStore(subscribeAskScope, getAskScope, getAskScope)
}

/**
 * The ask bar (calm pass): one small pill, always at the bottom of every page, in the layout's
 * flow (never over content). Serif placeholder, a send button. Sending opens the conversation
 * panel; the bar hides while the panel is open (the panel has its own input).
 */
export function AskBar({ onAsk, placeholder, subject, onClearSubject, inputRef }: {
  onAsk: (text: string) => void; placeholder: string; subject: AskSubject | null; onClearSubject: () => void
  inputRef?: RefObject<HTMLInputElement | null>
}) {
  const id = useId()
  const [text, setText] = useState('')
  // "+ Teach it a rule" / "Yes, teach it": the text lands here, focused, cursor at the end. Never sent for you.
  useEffect(() => subscribeAskDraft((draft) => {
    if (draft) setText(draft)
    window.setTimeout(() => { const input = inputRef?.current; if (input) { input.focus(); const end = input.value.length; input.setSelectionRange(end, end) } }, 0)
  }), [inputRef])
  const submit = (event: FormEvent) => { event.preventDefault(); const value = text.trim(); if (!value) return; setText(''); onAsk(value) }
  return <div className="calm-askbar-row">
    {/* ux-agent: phones put the referral page's "Next step" chip here, on the left of the bar. */}
    <div className="calm-askbar-lead" ref={slotRef('askbar-lead')} />
    <form className="calm-askbar" onSubmit={submit} aria-label="Ask Lamina">
      {subject ? <button type="button" className="calm-askbar-scope" onClick={onClearSubject} title={`Questions are about ${subject.patientName}. Click to ask in general.`}
        aria-label={`About ${subject.patientName}. Ask in general instead`}>About {subject.patientName.split(/[\s,]+/)[0]} ×</button> : <SparkIcon />}
      <label htmlFor={id} className="sr-only">Ask Lamina</label>
      <input id={id} ref={inputRef} value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} autoComplete="off" />
      <button type="submit" className="calm-send" aria-label="Send to Lamina" disabled={!text.trim()}><SendIcon /></button>
    </form>
  </div>
}

/** The same as `useAskScope`, as an element: for pages that know their subject only after loading. */
export function AskScopeFor({ page, subject = null, placeholder, chips }: { page: AskPage; subject?: AskSubject | null; placeholder?: string; chips?: string[] }) {
  useAskScope(page, subject, placeholder, chips)
  return null
}
