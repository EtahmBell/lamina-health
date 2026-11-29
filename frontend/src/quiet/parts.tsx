import type { ReactNode } from 'react'

type Navigate = (path: string) => void

/** Newsreader heading + one narrative sentence (the second half quieter). */
export function PageHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return <div className="quiet-head"><h1>{title}</h1>{children && <p className="quiet-narrative">{children}</p>}</div>
}

/** A small uppercase section label with an optional count on the right. */
export function SectionHead({ id, title, count }: { id?: string; title: string; count?: string }) {
  return <div className="quiet-section-head"><h2 id={id}>{title}</h2>{count && <span>{count}</span>}</div>
}

/** One row: title, quiet detail, optional status words, and its actions (real buttons). */
export function Row({ title, detail, status, children }: { title: ReactNode; detail?: ReactNode; status?: string; children?: ReactNode }) {
  return <div className="quiet-row">
    <div className="quiet-row-text"><div className="quiet-row-title">{title}</div>
      {detail && <div className="quiet-row-detail">{detail}</div>}
      {status && <div className="quiet-row-status">{status}</div>}</div>
    {children && <div className="quiet-row-actions">{children}</div>}
  </div>
}

/** A stage in the agent's work (Proposed / Prepared / Approved / Sent / Received / Confirmed). Slate, never copper. */
export function StagePill({ label }: { label: string }) {
  return <span className="quiet-stage">{label}</span>
}

export function Rail({ label, children }: { label: string; children: ReactNode }) {
  return <aside className="quiet-rail" aria-label={label}>{children}</aside>
}

export function RailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="quiet-rail-section"><h2>{title}</h2>{children}</section>
}

export function QuietLink({ to, navigate, children, label }: { to: string; navigate: Navigate; children: ReactNode; label?: string }) {
  return <a className="quiet-link" href={to} aria-label={label} onClick={(event) => { event.preventDefault(); navigate(to) }}>{children}</a>
}

export const initialsOf = (name: string) => name.replace(/^dr\.?\s+/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('')

export function timeLabel(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((today.getTime() - date.getTime()) / 86_400_000)
  return days < 7 ? date.toLocaleDateString(undefined, { weekday: 'short' }) : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** A section that's still loading, failed, or has nothing: each says what is true and what to do. */
export function SectionState({ loading, error, empty, onRetry }: { loading?: string | false; error?: string; empty?: ReactNode | false; onRetry?: () => void }) {
  if (error) return <div className="quiet-state error" role="alert"><p>Couldn’t load this. Nothing was changed.</p>
    <p className="quiet-state-detail">What went wrong: {error}</p>
    {onRetry && <button type="button" className="quiet-button" onClick={onRetry}>Try again</button>}</div>
  if (loading) return <p className="quiet-state" role="status" aria-live="polite">{loading}</p>
  if (empty) return <p className="quiet-state">{empty}</p>
  return null
}
