import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { AskPage } from '../pilotApi.ts'
import { pilotPaths } from '../pilotState.ts'
import { setPendingAsk, type AskSubject } from './askState.ts'

type Navigate = (path: string) => void

export const SparkIcon = () => <svg className="quiet-spark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /></svg>

/** Hand a question to the one conversation and open it. */
export function askLamina(navigate: Navigate, text: string, page: AskPage, subject: AskSubject | null = null, send = true) {
  const value = text.trim()
  if (!value) return
  setPendingAsk({ text: value, page, subject, send, from: typeof window === 'undefined' ? '' : window.location.pathname })
  navigate(pilotPaths.ask)
}

type AskProps = {
  page: AskPage; navigate: Navigate; label: string; placeholder: string; dockPlaceholder?: string
  /** 2-3 suggestions drawn from this page's real data. Each asks the agent when clicked. */
  chips?: string[]
  /** On a patient or referral page: questions are about this patient by default. */
  subject?: AskSubject | null
  /** Patients: plain names/problems filter the list as you type; questions go to the agent. */
  onFilter?: (text: string) => void
  isQuestion?: (text: string) => boolean
  icon?: ReactNode; autoFocus?: boolean; inputRef?: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>
}

/**
 * The large "Ask Lamina" box under a page heading (mockups 1-3). When it scrolls out of view a slim
 * bar docks at the bottom centre and stays (mockup 4); on phones that bar is always pinned above the
 * tab bar and the large box is hidden (mockups 6-9). Both continue the same conversation.
 */
export function AskBox({ page, navigate, label, placeholder, dockPlaceholder, chips = [], subject = null, onFilter, isQuestion, icon, autoFocus, inputRef }: AskProps) {
  const id = useId()
  const [text, setText] = useState('')
  const [general, setGeneral] = useState(false)
  const box = useRef<HTMLElement>(null)
  const [docked, setDocked] = useState(false)
  useEffect(() => {
    const node = box.current
    if (!node || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => setDocked(!entry.isIntersecting && entry.boundingClientRect.top < 0), { threshold: 0 })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const scoped = subject && !general ? subject : null
  const submit = (value: string) => {
    if (onFilter && isQuestion && !isQuestion(value)) { onFilter(value); return }
    askLamina(navigate, value, page, scoped)
  }
  const onSubmit = (event: FormEvent) => { event.preventDefault(); submit(text) }
  const change = (value: string) => { setText(value); if (onFilter) onFilter(isQuestion && isQuestion(value) ? '' : value) }
  const scopeLine = subject && <p className="quiet-ask-scope">
    {scoped ? <>About <strong>{subject.patientName}</strong> · {subject.referralType}</> : <>Asking in general</>}
    <button type="button" className="quiet-link-button" aria-pressed={!general} onClick={() => setGeneral((value) => !value)}>
      {scoped ? 'Ask in general' : `Ask about ${subject.patientName}`}</button>
  </p>
  return <>
    <section className="quiet-ask" ref={box} aria-label={label}>
      <form onSubmit={onSubmit}>
        <label htmlFor={id} className="quiet-ask-label">{icon ?? <SparkIcon />}{label}</label>
        {scopeLine}
        <div className="quiet-ask-row">
          <input id={id} ref={inputRef as React.RefObject<HTMLInputElement>} value={text} autoFocus={autoFocus} autoComplete="off"
            onChange={(event) => change(event.target.value)} placeholder={placeholder} />
          <button type="submit" className="quiet-send" aria-label={onFilter ? 'Find or ask' : 'Ask Lamina'} disabled={!text.trim()}>↑</button>
        </div>
        {chips.length > 0 && <div className="quiet-chips">{chips.slice(0, 3).map((chip) => <button key={chip} type="button" className="quiet-chip" onClick={() => askLamina(navigate, chip, page, scoped)}>{chip}</button>)}</div>}
      </form>
    </section>
    <DockedAsk page={page} navigate={navigate} placeholder={scoped ? 'Ask or give a task…' : dockPlaceholder ?? placeholder} subject={scoped} visible={docked} />
  </>
}

/** The slim bar: bottom centre once the large box is scrolled past (web); always on phones. */
export function DockedAsk({ page, navigate, placeholder, subject = null, visible }: { page: AskPage; navigate: Navigate; placeholder: string; subject?: AskSubject | null; visible: boolean }) {
  const [text, setText] = useState('')
  const id = useId()
  return <div className={`quiet-dock ${visible ? 'visible' : ''}`}>
    <form className="quiet-dock-bar" onSubmit={(event) => { event.preventDefault(); askLamina(navigate, text, page, subject) }}>
      {subject ? <span className="quiet-dock-scope" title={`About ${subject.patientName}`}>About {subject.patientName.split(/[\s,]+/)[0]}</span> : <SparkIcon />}
      <label htmlFor={id} className="sr-only">{placeholder}</label>
      <input id={id} value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} autoComplete="off" />
      <button type="submit" className="quiet-send small" aria-label="Ask Lamina" disabled={!text.trim()}>↑</button>
    </form>
  </div>
}
