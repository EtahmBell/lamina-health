import { useState } from 'react'

type Navigate = (path: string) => void

/**
 * A row's two lines: the serif name and one short reason, clamped to one line. When the row is about a
 * referral, the name links to the referral page (v3: names open the page; the row's Review / Resolve
 * button still opens the pop-up). Tapping the reason (or Enter/Space on it) shows the whole reason --
 * truncated text is never reachable by hover alone.
 */
export function RowText({ name, reason, tag, href, navigate }: { name: string; reason: string; tag?: string; href?: string | null; navigate?: Navigate }) {
  const [open, setOpen] = useState(false)
  return <div className={`calm-row-text ${open ? 'open' : ''}`}>
    <span className="calm-row-name">{href && navigate
      ? <a className="calm-row-link" href={href} onClick={(event) => { event.preventDefault(); navigate(href) }}>{name}</a>
      : name}{tag && <span className="calm-tag">{tag}</span>}</span>
    <button type="button" className="calm-row-reason" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{reason}</button>
  </div>
}
