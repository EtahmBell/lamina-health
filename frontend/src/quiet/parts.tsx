import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

type Navigate = (path: string) => void

export function QuietLink({ to, navigate, children, label }: { to: string; navigate: Navigate; children: ReactNode; label?: string }) {
  return <a className="quiet-link" href={to} aria-label={label} onClick={(event) => { event.preventDefault(); navigate(to) }}>{children}</a>
}

export const initialsOf = (name: string) => name.replace(/^dr\.?\s+/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('')

export { birthDateLabel, clockLabel, dateLabel, dateTimeLabel, dayIn, fullDateLabel, setPracticeTimeZone, timeLabel, timeStamp, whenLabel } from './dates.ts'

/** A section that's still loading, failed, or has nothing: each says what is true and what to do. */
export function SectionState({ loading, error, empty, onRetry }: { loading?: string | false; error?: string; empty?: ReactNode | false; onRetry?: () => void }) {
  if (error) return <div className="quiet-state error" role="alert"><p>Couldn’t load this. Nothing was changed.</p>
    <p className="quiet-state-detail">What went wrong: {error}</p>
    {onRetry && <button type="button" className="quiet-button" onClick={onRetry}>Try again</button>}</div>
  if (loading) return <p className="quiet-state" role="status" aria-live="polite">{loading}</p>
  if (empty) return <p className="quiet-state">{empty}</p>
  return null
}

/**
 * The "?" beside a heading (v3): help text that used to be a subtitle or a footnote, shown on hover,
 * focus or tap, with the text as the button's accessible name. Escape or a click elsewhere closes it.
 */
export function HelpTip({ text, label }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); setPinned(false) } }
    const onDown = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) { setOpen(false); setPinned(false) } }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown) }
  }, [open])
  return <span className="calm-help" ref={ref} onMouseEnter={() => setOpen(true)} onMouseLeave={() => { if (!pinned) setOpen(false) }}>
    <button type="button" className="calm-help-button" aria-label={label ?? text} aria-expanded={open} aria-describedby={open ? id : undefined}
      onClick={() => { setPinned(!pinned); setOpen(!pinned) }} onFocus={() => setOpen(true)} onBlur={() => { if (!pinned) setOpen(false) }}>?</button>
    {open && <span id={id} role="tooltip" className="calm-help-tip">{text}</span>}
  </span>
}
