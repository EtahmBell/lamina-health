import { useEffect, useRef, useState } from 'react'
import { getDocumentPages, openReferralDocument, type DocumentPages, type ReferralDetail } from '../pilotApi.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { errorText } from './referralParts.tsx'
import { documentLine } from './referralView.ts'

/** Where the packet opens: a document, a page, and (from a clinical-summary fact) the line to highlight. */
export type PacketTarget = { documentId: string; page?: number; line?: number; fact?: string }

/**
 * "View packet" (v3 mockup 2): the referral's documents inside Lamina, as extracted, one page at a
 * time with page tabs. Opened from a clinical-summary fact it starts on that fact's page with its
 * source line highlighted and says which fact it is. Nothing is downloaded; a document whose text
 * couldn't be read offers the original file instead. Opening a document is recorded as a view.
 */
export function PacketViewer({ detail, target, onClose }: { detail: ReferralDetail; target: PacketTarget; onClose: () => void }) {
  const documents = detail.referral.documents
  const [documentId, setDocumentId] = useState(target.documentId)
  const [loaded, setLoaded] = useState<DocumentPages | null>(null)
  const [error, setError] = useState('')
  const [page, setPage] = useState(Math.max(1, target.page ?? 1))
  const highlight = documentId === target.documentId && target.line !== undefined ? { page: target.page ?? 1, line: target.line } : null
  const marked = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    setLoaded(null); setError('')
    getDocumentPages(documentId).then((next) => { if (live) setLoaded(next) })
      .catch((err) => { if (live) setError(errorText(err, 'Could not open the document.')) })
    return () => { live = false }
  }, [documentId])
  useEffect(() => { marked.current?.scrollIntoView({ block: 'center' }) }, [loaded, page])

  const document = documents.find((item) => item.id === documentId) ?? documents[0]
  const pages = loaded?.pages ?? []
  const count = Math.max(pages.length, document?.page_count ?? 0)
  const current = pages[page - 1] ?? ''
  const title = document?.filename ?? 'Referral packet'
  const sender = detail.referral.sender.practice || detail.referral.sender.name
  const sub = document ? `From ${sender} · ${documentLine(document, detail)}` : undefined

  return <Dialog label={title} onClose={onClose} wide>
    <DialogHead title={title} sub={sub} onClose={onClose} />
    {documents.length > 1 && <div className="packet-docs" role="group" aria-label="Documents">
      {documents.map((item) => <button key={item.id} type="button" className={`calm-filter ${item.id === documentId ? 'on' : ''}`} aria-pressed={item.id === documentId}
        onClick={() => { setDocumentId(item.id); setPage(1) }}>{item.filename}</button>)}
    </div>}
    {count > 1 && <div className="packet-tabs" role="tablist" aria-label="Pages">
      {Array.from({ length: count }, (_, index) => index + 1).map((number) => <button key={number} type="button" role="tab" id={`packet-tab-${number}`}
        aria-selected={number === page} aria-controls="packet-page" className={`packet-tab ${number === page ? 'on' : ''}`} onClick={() => setPage(number)}>Page {number}</button>)}
    </div>}
    {error ? <p className="quiet-state error" role="alert">{error}</p>
      : !loaded ? <p className="quiet-state" role="status">Opening the document…</p>
      : loaded.status !== 'extracted' || pages.length === 0 ? <div className="packet-page packet-unread">
        <p>Lamina couldn’t read this document’s text, so it can’t be shown here. Review the original yourself.</p>
        <button type="button" className="calm-pill" onClick={() => void openReferralDocument(documentId, page).catch((err) => setError(errorText(err, 'Could not open the document.')))}>Open the original</button>
      </div>
      : <div className="packet-page" id="packet-page" role={count > 1 ? 'tabpanel' : undefined} aria-labelledby={count > 1 ? `packet-tab-${page}` : undefined} tabIndex={0}>
        {current.split(/\r?\n/).map((text, index) => {
          const on = highlight && highlight.page === page && highlight.line === index
          return <div key={index} ref={on ? marked : undefined} className={`packet-line ${on ? 'on' : ''} ${text.trim() ? '' : 'blank'}`} data-line={index}>{text || ' '}</div>
        })}
      </div>}
    {highlight && target.fact && loaded?.status === 'extracted' && <p className="packet-note">
      {page === highlight.page ? <>Highlighted: the line behind “{target.fact}” in the clinical summary.</>
        : <>The line behind “{target.fact}” is on <button type="button" className="calm-inline-link" onClick={() => setPage(highlight.page)}>page {highlight.page}</button>.</>}</p>}
    <p className="packet-note">As extracted from the document. Context for this referral, not verified evidence.</p>
  </Dialog>
}
