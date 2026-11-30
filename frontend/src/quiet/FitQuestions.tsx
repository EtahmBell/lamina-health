import { useId, useState } from 'react'
import { ApiError } from '../api.ts'
import { answerLearningQuestion, teachAgent, type HomeItem, type ReferralSummary } from '../pilotApi.ts'
import { pilotErrorCopy } from '../pilotState.ts'
import { notifyPilotDataChanged } from '../pilotSync.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { fitQuestions } from './fit.ts'
import { countWord, type Voice } from './needs.ts'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/**
 * Fit questions (calm pass, mockup 3): a pop-up over Home, one question at a time, with progress
 * dashes and "Question n of N". A learning question uses its real answer endpoint (Yes → confirms
 * the proposed rule; No → not a rule; It depends + your note → leaves rules unchanged). A referral
 * the agent isn't sure about has no structured answer, so it falls back to a short free-text note
 * that goes to the agent as a suggestion to confirm later (nothing is decided or sent), plus a link
 * to the referral to decide it there. Skip leaves it waiting on Home. Ends with "All answered".
 */
export function FitQuestions({ items, start, referrals, voice, navigate, onClose }: {
  items: HomeItem[]; start: number; referrals: ReferralSummary[] | null; voice: Voice; navigate: Navigate; onClose: () => void
}) {
  // A snapshot taken when the pop-up opened: answering refreshes Home behind it without moving the questions.
  const [questions] = useState(() => items)
  const list = fitQuestions(questions, referrals, voice)
  const [index, setIndex] = useState(Math.min(start, Math.max(0, list.length - 1)))
  const [answered, setAnswered] = useState(0)
  const [skipped, setSkipped] = useState(0)
  const [explain, setExplain] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const noteId = useId()
  const done = index >= list.length
  const current = done ? null : list[index]
  const freeText = explain

  const next = (wasAnswered: boolean) => {
    if (wasAnswered) setAnswered((n) => n + 1); else setSkipped((n) => n + 1)
    setExplain(false); setNote(''); setError(''); setIndex((n) => n + 1)
  }
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await action(); notifyPilotDataChanged(); next(true) } catch (err) { setError(errorText(err, 'That didn’t save. Nothing changed; try again.')) } finally { setBusy(false) }
  }
  const sendNote = () => {
    if (!current || !note.trim()) return
    if (current.kind === 'learning' && current.item.question_id) void run(() => answerLearningQuestion(current.item.question_id!, 'depends', note.trim()))
    else teach(note.trim())
  }
  const progress = done ? 'Done' : `Question ${index + 1} of ${list.length}`
  const teach = (text: string) => void run(() => teachAgent(`For ${current?.item.referral_type ?? 'referrals'} referrals like this: ${text}`))

  return <Dialog label="Fit questions" onClose={onClose}>
    <DialogHead title="Fit questions" sub={progress} onClose={onClose} />
    {!done && current && <>
      <div className="calm-dashes" aria-hidden="true">{list.map((entry, k) => <span key={entry.key} className={k <= index ? 'on' : ''} />)}</div>
      <div className="calm-fit-meta">{current.meta}</div>
      <div className="calm-fit-name">{current.name}</div>
      <p className="calm-fit-question">{current.question}</p>
      <p className="calm-fit-why">{current.why}</p>
      {freeText ? <div className="calm-fit-explain">
        <label htmlFor={noteId} className="calm-fit-label">{current.kind === 'learning' ? 'When does it depend? A sentence is enough.' : `How would ${voice.physician ? 'you' : voice.doctor} handle referrals like this? A sentence is enough.`}</label>
        <textarea id={noteId} value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={1000} disabled={busy} />
        <p className="calm-fit-hint">{current.kind === 'learning' ? 'Your rules stay as they are; the note is kept with the question.' : 'This goes to your agent as a suggestion for you to confirm later. Nothing is decided or sent.'}</p>
        <div className="calm-fit-actions">
          <button type="button" className="calm-pill primary" disabled={busy || !note.trim()} onClick={sendNote}>{current.kind === 'learning' ? 'Save my answer' : 'Send to your agent'}</button>
          {current.kind === 'referral'
            ? <button type="button" className="calm-pill" onClick={() => { onClose(); navigate(current.path) }}>Open the referral to decide</button>
            : null}
          <button type="button" className="calm-pill" disabled={busy} onClick={() => { setExplain(false); setNote('') }}>Back</button>
        </div>
      </div> : current.kind === 'learning' ? <div className="calm-fit-actions">
        <button type="button" className="calm-pill primary" disabled={busy} onClick={() => void run(() => answerLearningQuestion(current.item.question_id!, 'yes'))}>Yes, make it a rule</button>
        <button type="button" className="calm-pill" disabled={busy} onClick={() => void run(() => answerLearningQuestion(current.item.question_id!, 'ignore'))}>No</button>
        <button type="button" className="calm-pill" disabled={busy} onClick={() => setExplain(true)}>It depends, let me explain</button>
      </div> : <>
        <div className="calm-fit-actions">
          <button type="button" className="calm-pill" disabled={busy} onClick={() => teach('I’d see these.')}>I’d see this</button>
          <button type="button" className="calm-pill" disabled={busy} onClick={() => teach('I’d send these back to the referring office.')}>I’d send it back</button>
          <button type="button" className="calm-pill" disabled={busy} onClick={() => setExplain(true)}>It depends, let me explain</button>
        </div>
        <p className="calm-fit-hint calm-fit-note">Your answer goes to your agent as a suggestion to confirm later. It doesn’t decide this referral; <button type="button" className="calm-inline-link" onClick={() => { onClose(); navigate(current.path) }}>open it to decide</button>.</p>
      </>}
      {error && <p className="quiet-state error" role="alert">{error}</p>}
      <button type="button" className="calm-skip" disabled={busy} onClick={() => next(false)}>Skip for now</button>
    </>}
    {done && <div className="calm-fit-done" role="status">
      <p>{skipped === 0 ? (list.length === 1 ? 'All answered.' : `All ${countWord(list.length).toLowerCase()} answered.`) : `Done for now: ${answered} answered, ${skipped} skipped. Skipped questions stay in Needs you.`}
        {' '}{voice.physician ? 'Your agent uses confirmed answers on similar referrals, and will ask again if a case doesn’t fit them.' : ''}</p>
      <button type="button" className="calm-pill primary" onClick={onClose}>Done</button>
    </div>}
  </Dialog>
}
