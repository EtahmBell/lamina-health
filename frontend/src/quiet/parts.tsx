import type { ReactNode } from 'react'

type Navigate = (path: string) => void

export function QuietLink({ to, navigate, children, label }: { to: string; navigate: Navigate; children: ReactNode; label?: string }) {
  return <a className="quiet-link" href={to} aria-label={label} onClick={(event) => { event.preventDefault(); navigate(to) }}>{children}</a>
}

export const initialsOf = (name: string) => name.replace(/^dr\.?\s+/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('')

export { birthDateLabel, clockLabel, dateLabel, dateTimeLabel, dayIn, fullDateLabel, setPracticeTimeZone, timeLabel, whenLabel } from './dates.ts'

/** A section that's still loading, failed, or has nothing: each says what is true and what to do. */
export function SectionState({ loading, error, empty, onRetry }: { loading?: string | false; error?: string; empty?: ReactNode | false; onRetry?: () => void }) {
  if (error) return <div className="quiet-state error" role="alert"><p>Couldn’t load this. Nothing was changed.</p>
    <p className="quiet-state-detail">What went wrong: {error}</p>
    {onRetry && <button type="button" className="quiet-button" onClick={onRetry}>Try again</button>}</div>
  if (loading) return <p className="quiet-state" role="status" aria-live="polite">{loading}</p>
  if (empty) return <p className="quiet-state">{empty}</p>
  return null
}
