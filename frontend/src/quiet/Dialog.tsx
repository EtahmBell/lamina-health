import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { focusableIn, nextFocus } from './focus.ts'

/**
 * A real modal dialog over the page (calm pass: "See all", fit questions). The page stays visible
 * behind a dimmed backdrop. While open: focus moves into the dialog and is trapped there (Tab and
 * Shift+Tab wrap), Escape closes it, clicking the backdrop closes it, and the page behind is inert.
 * On close, focus returns to the element that opened it. `aria-modal` and a label are always set.
 */
export function Dialog({ label, onClose, children, wide = false, className = '' }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const node = box.current
    // Focus the first control (the close button comes first, so a stray Enter never answers).
    const first = node ? focusableIn(node)[0] : null
    ;(first ?? node)?.focus()
    const root = document.getElementById('root')
    root?.setAttribute('inert', '')
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return }
      if (event.key !== 'Tab' || !box.current) return
      const target = nextFocus(focusableIn(box.current), document.activeElement, event.shiftKey)
      if (target) { event.preventDefault(); target.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      root?.removeAttribute('inert')
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [])
  return createPortal(<div className="calm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={box} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`calm-dialog ${wide ? 'wide' : ''} ${className}`.trim()}>
      {children}
    </div>
  </div>, document.body)
}

/** The dialog's heading row: a serif title, an optional quiet line, and the close button. */
export function DialogHead({ title, sub, onClose }: { title: string; sub?: ReactNode; onClose: () => void }) {
  return <div className="calm-dialog-head">
    <div><h2>{title}</h2>{sub && <div className="calm-dialog-sub">{sub}</div>}</div>
    <button type="button" className="calm-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
  </div>
}

export const CloseIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
