import { useCallback, useEffect, useState } from 'react'
import { getReferral, openReferralDocument, type PilotStatus, type ReferralDetail } from '../pilotApi.ts'
import { pilotPaths } from '../pilotState.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { useNextStep } from './NextStep.tsx'
import { errorText } from './referralParts.tsx'
import { ageOn, dayWord, firstName, practiceToday } from './referralView.ts'

type Navigate = (path: string) => void
const FACT_LABELS: Record<string, string> = { history: 'History', medications: 'Medications', results: 'Result', allergies: 'Allergies' }
const SEX: Record<string, string> = { f: 'Female', female: 'Female', m: 'Male', male: 'Male' }

/** "74 · Female · from Dr. Casey Placeholder · received today" (only what was recorded). */
export function reviewLine(detail: Pick<ReferralDetail, 'referral'>, today: string = practiceToday()): string {
  const { patient, sender, received_at: received } = detail.referral
  const age = ageOn(patient.date_of_birth, today)
  const sex = patient.sex ? SEX[patient.sex.trim().toLowerCase()] ?? patient.sex.trim() : null
  return [age !== null ? String(age) : null, sex, `from ${sender.name}`, `received ${dayWord(received)}`].filter(Boolean).join(' · ')
}

/**
 * Home → Review (agent_mockups 04): the referral's Next step as a pop-up over Home, so a decision
 * never takes the reader away. The name and one line; the SAME Next step card (same endpoints,
 * same pop-ups); the reason; up to three packet facts with their pages; and the full referral one
 * click away. Staff tasks open their staff card the same way. A pop-up the card opens (Why, Correct it,
 * Accept…) replaces this one while it is open and returns to it after, so dialogs never nest.
 */
export function ReviewPopup({ referralId, status, navigate, onClose }: { referralId: string; status: PilotStatus; navigate: Navigate; onClose: () => void }) {
  const [detail, setDetail] = useState<ReferralDetail | null>(null)
  const [loadError, setLoadError] = useState('')
  const load = useCallback(() => getReferral(referralId).then((next) => { setDetail(next); setLoadError('') })
    .catch((err) => setLoadError(errorText(err, 'Could not open this referral'))), [referralId])
  useEffect(() => { void load() }, [load])
  const kit = useNextStep({ detail, status, navigate, onDetail: setDetail, reload: load })
  const name = detail?.referral.patient.name ?? 'Referral'
  const full = () => { onClose(); navigate(pilotPaths.referral(referralId)) }

  if (kit.dialog !== null) return <>{kit.dialogs}</>
  const facts = (detail?.packet?.facts ?? []).filter((fact) => fact.category !== 'question').slice(0, 3)
  return <Dialog label={`${name}, next step`} onClose={onClose}>
    <DialogHead title={name} sub={detail ? reviewLine(detail) : undefined} onClose={onClose} />
    {!detail ? <p className="quiet-state" role={loadError ? 'alert' : 'status'}>{loadError || 'Opening the referral…'}</p> : <>
      {kit.error && <p className="quiet-state error" role="alert">{kit.error}</p>}
      {kit.notice && <p className="ref-notice review-notice" role="status">{kit.notice}</p>}
      <div className="review-card">{kit.card('popup', 'h3')}</div>
      <h3 className="calm-label review-label">Reason for referral</h3>
      <p className="review-reason">{detail.referral.reason}</p>
      {facts.length === 0 && <>
        <h3 className="calm-label review-label">From the packet</h3>
        <p className="review-empty">{detail.packet?.status === 'no_documents' ? 'No referral packet is attached yet.' : 'Nothing read from the packet yet. Open the full referral to see its documents.'}</p>
      </>}
      {facts.length > 0 && <>
        <h3 className="calm-label review-label">From the packet</h3>
        <ul className="ref-lines review-facts">{facts.map((fact, index) => <li key={`${fact.document_id}-${fact.page}-${index}`}><span><span className="review-fact-label">{FACT_LABELS[fact.category] ?? 'From the packet'}:</span> {fact.text}</span>
          <button type="button" className="ref-page-chip" aria-label={`Open page ${fact.page} of ${fact.filename}`}
            onClick={() => void openReferralDocument(fact.document_id, fact.page).catch((err) => kit.setError(errorText(err, 'Could not open the document.')))}>p.{fact.page}</button></li>)}</ul>
      </>}
      <a className="review-open" href={pilotPaths.referral(referralId)} onClick={(event) => { event.preventDefault(); full() }}>Open {firstName(name)}’s full referral →</a>
    </>}
  </Dialog>
}
