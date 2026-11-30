import { useState } from 'react'
import { ApiError } from '../api.ts'
import {
  cancelInformationRequest, editInformationRequest, flagAgentItem, recordReferralItem, reissueRequestLink, resolveInformationRequest,
  sendInformationRequest, verifyReferralItem, type AgentItem, type InformationRequest, type ReferralDetail, type RequirementAssessment,
} from '../pilotApi.ts'
import { displayTemplate, pilotErrorCopy, REQUIREMENT_STATE_LABELS } from '../pilotState.ts'
import { shortDateTimeLabel } from './dates.ts'

/* The referral page's working parts, moved unchanged from Pilot.tsx (ux-referral): recording and
 * verifying a required item, and an information request with its approval-gated send. Same
 * endpoints, same permissions, same truthfulness labels. */

export const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
const formatDateTime = (iso: string) => shortDateTimeLabel(iso)

export function RequirementRow({ requirement, referralId, canRecord, canVerify, onDetail }: { requirement: RequirementAssessment; referralId: string; canRecord: boolean; canVerify: boolean; onDetail: (detail: ReferralDetail) => void }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(requirement.evidence?.quote ?? '')
  // A proposed document item's own date (when the quote has one) starts the confirm form.
  const [date, setDate] = useState(requirement.evidence_date ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fromDocument = requirement.state === 'proposed_from_document' && requirement.evidence?.document_id
  const save = async () => {
    if (!value.trim()) { setError('Enter the value or a short summary.'); return }
    setBusy(true); setError('')
    try {
      onDetail(await recordReferralItem(referralId, {
        key: requirement.key, value: value.trim(), observed_date: date || null,
        document_id: fromDocument ? requirement.evidence?.document_id : null, page: fromDocument ? requirement.evidence?.page : null,
      }))
      setOpen(false)
    } catch (err) { setError(errorText(err, 'Could not record this item.')) } finally { setBusy(false) }
  }
  // The referring office typed a value: received, not verified. Verifying keeps the sender's
  // value and provenance and adds who checked it; only then can the requirement be satisfied.
  const reported = requirement.state === 'sender_reported'
  const verify = async () => {
    setBusy(true); setError('')
    try { onDetail(await verifyReferralItem(referralId, requirement.key)) }
    catch (err) { setError(errorText(err, 'Could not verify this item.')) } finally { setBusy(false) }
  }
  return <li className={`pilot-requirement state-${requirement.state}`}>
    <div className="pilot-requirement-main">
      <strong>{requirement.label}{requirement.required ? '' : ' (helpful)'}</strong>
      <span className="pilot-requirement-state">{REQUIREMENT_STATE_LABELS[requirement.state]}</span>
      <span className="muted-note">{requirement.detail}{requirement.freshness_days ? ` · needed within ${requirement.freshness_days} days` : ''}</span>
      {requirement.evidence?.quote && <blockquote>“{requirement.evidence.quote}”{requirement.evidence.page ? ` — page ${requirement.evidence.page}` : ''}</blockquote>}
      {requirement.state === 'proposed_from_document' && requirement.window_status === 'outside' && <p className="pilot-window-flag" role="note"><strong>Outside the window.</strong> This result is older than the rule allows — a person still decides whether it counts.</p>}
      {requirement.state === 'proposed_from_document' && requirement.window_status === 'undated' && <p className="pilot-window-flag undated" role="note">{requirement.window_note}.</p>}
    </div>
    {reported && canVerify && !open && <div className="pilot-actions">
      <button className="button-secondary" disabled={busy} onClick={() => void verify()}>{busy ? 'Verifying…' : 'Verify'}</button>
      <button className="text-button" disabled={busy} onClick={() => setOpen(true)}>Record a different value</button>
    </div>}
    {!open && error && <p className="error-banner" role="alert">{error}</p>}
    {canRecord && !reported && requirement.state !== 'satisfied' && !open && <button className="button-secondary pilot-requirement-action" aria-label={`${fromDocument ? 'Confirm from document' : 'Record received'}: ${requirement.label}`} onClick={() => setOpen(true)}>{fromDocument ? 'Confirm from document…' : 'Record received…'}</button>}
    {open && <div className="pilot-inline-form">
      <label><span>Value</span><input value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} /></label>
      <label><span>Date of result</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} disabled={busy} /></label>
      {error && <p className="error-banner" role="alert">{error}</p>}
      <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button><button className="text-button" onClick={() => setOpen(false)}>Cancel</button></div>
    </div>}
  </li>
}

const REQUEST_STATUS: Record<InformationRequest['status'], string> = {
  draft: 'Draft — needs your approval', approved: 'Approved', sent: 'Sent — waiting on the referring office',
  partially_resolved: 'Partly answered', resolved: 'Resolved', cancelled: 'Cancelled',
}

/** Approval-gated missing-information request. Nothing leaves Lamina until a person
 * clicks "Approve & email" (dev outbox / configured adapter) or "Mark as sent". */
/** How a request left Lamina. The dev adapter only writes a local outbox row; saying "sent via
 * dev_outbox" read as if the office had been emailed. */
const sentViaText = (via: string | null | undefined, at: string, by: string) =>
  via === 'manual' ? `marked sent ${at} by ${by} — sent outside Lamina by fax/email`
    : via === 'dev_outbox' ? `approved ${at} by ${by} — saved to Lamina’s local test outbox, not delivered to anyone`
    : `sent ${at} by ${by} via ${via ?? 'email'}`

/** "This was wrong" on something the agent prepared. Anyone can flag; only a physician can mark it
 * serious, which returns that capability to shadow at once. Nothing is silently ignored. */
export function AgentItemFlag({ item, physician, onChanged }: { item: AgentItem; physician: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [serious, setSerious] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const result = await flagAgentItem(item.item_id, serious, note)
      setDone(result.state === 'shadow' && serious ? 'Flagged as serious — drafting went back to shadow.' : 'Flagged. It appears in the readiness review.')
      setOpen(false); onChanged()
    } catch (err) { setError(errorText(err, 'Could not flag this.')) } finally { setBusy(false) }
  }
  const earlier = item.flags.length
  return <div className="pilot-agent-flag">
    {done && <p className="pilot-decision" role="status">{done}</p>}
    {!open ? <button type="button" className="button-quiet" onClick={() => setOpen(true)}>Flag this draft as wrong{earlier ? ` · flagged ${earlier}×` : ''}</button>
      : <div className="pilot-inline-form">
        <label><span>What was wrong? (optional)</span><input value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} disabled={busy} /></label>
        {physician && <label className="pilot-check"><input type="checkbox" checked={serious} onChange={(event) => setSerious(event.target.checked)} disabled={busy} /> Serious — return drafting to shadow now</label>}
        {error && <p className="error-banner" role="alert">{error}</p>}
        <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void submit()}>Flag it</button><button className="text-button" onClick={() => setOpen(false)}>Cancel</button></div>
      </div>}
  </div>
}

export function InformationRequestPanel({ request, senderName, onChanged, agentItem, physician = false }: { request: InformationRequest; senderName: string; onChanged: () => void; agentItem?: AgentItem; physician?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [message, setMessage] = useState(request.draft_message)
  const [recipient, setRecipient] = useState(request.recipient ?? '')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: () => Promise<InformationRequest>, keepLink = false) => {
    setBusy(true); setError('')
    try { const result = await action(); if (keepLink && result.status_link) setLink(result.status_link); setEditing(false); onChanged() }
    catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(false) }
  }
  const draft = request.status === 'draft'
  // Cancelling is destructive: it sits apart from the other actions and asks once more.
  const [confirmCancel, setConfirmCancel] = useState(false)
  return <div className={`pilot-panel pilot-request status-${request.status}`}>
    <div className="pilot-section-head"><h3>Information request</h3><span className={`pilot-status-pill request-${request.status}`}>{REQUEST_STATUS[request.status]}</span></div>
    <p className="muted-note">Asks {senderName} for: {request.items.map((item) => item.label).join(', ')}{request.created_by_name ? ` · drafted by ${request.created_by_name}` : ''}{request.sent_at ? ` · ${sentViaText(request.sent_via, formatDateTime(request.sent_at), request.approved_by_name ?? 'a practice member')}` : ''}</p>
    {editing ? <div className="pilot-inline-form">
      <label><span>Recipient email (leave blank to send it yourself)</span><input value={recipient} onChange={(event) => setRecipient(event.target.value)} disabled={busy} /></label>
      <label><span>Message — keep {'{status_link}'} where the secure link should go</span><textarea rows={8} value={message} onChange={(event) => setMessage(event.target.value)} disabled={busy} /></label>
      <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void run(() => editInformationRequest(request.id, { message, recipient }))}>Save draft</button><button className="text-button" onClick={() => setEditing(false)}>Cancel</button></div>
    </div> : <pre className="pilot-message">{displayTemplate(request.draft_message)}</pre>}
    {link && <div className="pilot-panel"><p><strong>Secure link for the referring office</strong> — goes where the message says “secure link”. Shown once; Lamina doesn’t keep a copy. Any earlier link for this request no longer works.</p><code className="pilot-link">{link}</code><button className="text-button" onClick={() => void navigator.clipboard?.writeText(link)}>Copy link</button></div>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="pilot-actions">
      {draft && !editing && <button className="button-secondary" disabled={busy} onClick={() => setEditing(true)}>Edit</button>}
      {draft && request.channel === 'email' && request.recipient && <button className="button-primary" disabled={busy} onClick={() => void run(() => sendInformationRequest(request.id, 'send'), true)}>Approve &amp; email {request.recipient}</button>}
      {draft && <button className={request.channel === 'email' ? 'text-button' : 'button-primary'} disabled={busy} onClick={() => void run(() => sendInformationRequest(request.id, 'mark_sent'), true)}>{request.channel === 'email' ? 'I’ll send it myself' : 'Approve — I’ll fax/send it'}</button>}
      {/* Lost or exposed link: revoke it and issue a fresh one (shown once here, never stored). */}
      {(request.status === 'sent' || request.status === 'partially_resolved') && <button className="text-button" disabled={busy} onClick={() => void run(() => reissueRequestLink(request.id, request.channel === 'email' && request.recipient ? 'send' : 'mark_sent'), true)}>{request.channel === 'email' && request.recipient ? `Email a new secure link` : 'New secure link'}</button>}
      {(request.status === 'sent' || request.status === 'partially_resolved') && <button className="text-button" disabled={busy} onClick={() => void run(() => resolveInformationRequest(request.id))}>Mark resolved</button>}
    </div>
    {agentItem && <AgentItemFlag item={agentItem} physician={physician} onChanged={onChanged} />}
    {request.status !== 'resolved' && <div className="pilot-actions pilot-request-cancel">
      {!confirmCancel
        ? <button className="text-button pilot-danger-link" disabled={busy} onClick={() => setConfirmCancel(true)}>Cancel request…</button>
        : <><span className="muted-note">Cancel this request? Any secure link for it stops working.</span>
          <button className="button-secondary pilot-danger" disabled={busy} onClick={() => void run(() => cancelInformationRequest(request.id))}>Cancel request</button>
          <button className="text-button" disabled={busy} onClick={() => setConfirmCancel(false)}>Keep it</button></>}
    </div>}
  </div>
}

