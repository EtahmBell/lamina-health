import { useState } from 'react'

/**
 * A row's two lines: the serif name and one short reason, clamped to one line. Tapping (or clicking,
 * or Enter/Space) shows the whole reason -- truncated text is never reachable by hover alone.
 */
export function RowText({ name, reason, tag }: { name: string; reason: string; tag?: string }) {
  const [open, setOpen] = useState(false)
  return <button type="button" className={`calm-row-text ${open ? 'open' : ''}`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
    <span className="calm-row-name">{name}{tag && <span className="calm-tag">{tag}</span>}</span>
    <span className="calm-row-reason">{reason}</span>
  </button>
}
