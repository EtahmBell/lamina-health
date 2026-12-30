import { Fragment, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import {
  confirmVisit, correctTriage, decideReferral, requestVisit, returnVisit, escalateReferral, getPracticeRules, markOfficeNotified, markReferralReady, requestInformation,
  resolveCorrectionConflict, resolveInformationRequest, retriageReferral, setReferralType, verifyReferralItem,
  type CorrectionConflict, type EffectiveTriage, type Fit, type Modality, type PilotStatus, type Priority, type ReferralDetail,
} from '../pilotApi.ts'
import { canUse, conflictDecider, FIT_LABELS, MODALITY_LABELS, physicianLabel, PRIORITY_LABELS, readyAnywayLine, readyCheck, shortDoctor, withShortDoctor } from '../pilotState.ts'
import { DemoShellContext } from '../demoContext.ts'
import { notifyPilotDataChanged } from '../pilotSync.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { ConfirmVisitDialog, ScheduleDialog } from './Schedule.tsx'
import { errorText } from './referralParts.tsx'
import { fieldWord, firstName, nextStepModel, valueWord, whyModel, type ActionId, type NextStepModel, type Reader, noPacket } from './referralView.ts'

/**
 * The Next step card (design_references/agent_mockups, the same component everywhere): on the
 * referral page (right, 300 px, sticky), in the conversation panel's tray, in Home's Review pop-up
 * and as a phone bottom sheet. In order: the stage with its dot; ONE question in serif; ONE Lamina
 * line with "Why"; the conflict as one line (only when there is one) with "Correct it"; the main button
 * at full width; the secondary buttons side by side. Footnotes and "Then:" live in the pop-ups and
 * confirmations, never on the card.
 */
export function NextStepCard({ model, busy, variant, onAction, onWhy, onSettle, heading = 'h2' }: {
  model: NextStepModel; busy: boolean; variant: 'page' | 'tray' | 'popup' | 'sheet'
  onAction: (id: ActionId) => void; onWhy: () => void; onSettle: () => void; heading?: 'h2' | 'h3'
}) {
  const main = model.actions.find((action) => action.primary) ?? model.actions[0]
  const rest = model.actions.filter((action) => action !== main)
  const Heading = heading
  if (variant === 'page') return <DecisionColumn model={model} busy={busy} onAction={onAction} onWhy={onWhy} onSettle={onSettle} heading={heading} />
  return <div className={`ref-next-card ns-card ${variant}`}>
    <div className="ref-stage"><span className={`calm-dot ${model.dot}`} aria-hidden="true" />{model.stage}</div>
    <Heading className="ref-question" tabIndex={-1}>{model.question}</Heading>
    {(model.line || model.why) && <p className="ns-line">{model.line}{model.why && <>{model.line ? ' ' : ''}<button type="button" className="ns-link" onClick={onWhy}
      aria-label={`Why: how Lamina triaged this`}>Why</button></>}</p>}
    {model.note && !model.settle && <p className="ns-note">{model.note}</p>}
    {model.settle && <p className="ns-conflict"><span className="calm-dot prepared" aria-hidden="true" />{model.settle.full}{' '}
      <button type="button" className="ns-link strong" onClick={onSettle}>{model.settle.canResolve ? 'Correct it' : 'See both'}</button></p>}
    {main && <div className="ref-actions ns-actions" role="group" aria-label="Next step actions">
      <button type="button" className="calm-pill primary ns-main" disabled={busy} onClick={() => onAction(main.id)}>{main.label}</button>
      {rest.length > 0 && <div className="ns-secondary">{rest.map((action) => <button key={action.id} type="button" className="calm-pill" disabled={busy}
        onClick={() => onAction(action.id)}>{action.label}</button>)}</div>}
    </div>}
  </div>
}

/**
 * The referral page's decision column (board 46): light, no card -- a 1px line on its left. The stage as a
 * Label (the shared phase words), the question as a Row title, "Lamina suggests" and its choices (or the
 * step's one line) with Why, the conflict line, boxy buttons in one row (they wrap), and the footnote:
 * what happens and what doesn't, in the system's own words.
 */
function DecisionColumn({ model, busy, onAction, onWhy, onSettle, heading }: {
  model: NextStepModel; busy: boolean; onAction: (id: ActionId) => void; onWhy: () => void; onSettle: () => void; heading: 'h2' | 'h3'
}) {
  const main = model.actions.find((action) => action.primary) ?? model.actions[0]
  const ordered = main ? [main, ...model.actions.filter((action) => action !== main)] : []
  const Heading = heading
  const why = model.why ? <button type="button" className="qs-link ns-link ns-why" onClick={onWhy} aria-label="Why: how Lamina triaged this">Why</button> : null
  return <div className="ref-next-card ns-column">
    <div className="qs-label ref-stage">{model.stage}</div>
    <Heading className="qs-row-title ref-question" tabIndex={-1}>{model.question}</Heading>
    {model.choices?.length ? <>
      <p className="qs-small ns-suggests">Lamina suggests</p>
      <p className="qs-body ns-line">{model.choices.map((choice, index) => <Fragment key={choice}>{index > 0 && <span className="ns-sep" aria-hidden="true"> · </span>}
        <span className="ns-choice">{choice}</span>{index < model.choices!.length - 1 && <span className="sr-only">,</span>}</Fragment>)}{why && <> {why}</>}</p>
    </> : (model.line || why) && <p className="qs-body ns-line">{model.line}{why && <>{model.line ? ' ' : ''}{why}</>}</p>}
    {model.note && !model.settle && <p className="qs-small ns-note">{model.note}</p>}
    {model.settle && <p className="qs-small ns-conflict">{model.settle.full}{' '}
      <button type="button" className="qs-link ns-link strong" onClick={onSettle}>{model.settle.canResolve ? 'Correct it' : 'See both'}</button></p>}
    {ordered.length > 0 && <div className="ns-actions ns-row" role="group" aria-label="Next step actions">
      {ordered.map((action) => <button key={action.id} type="button" className={`qs-button${action === main ? ' primary ns-main' : ''}`} disabled={busy}
        onClick={() => onAction(action.id)}>{action.label}</button>)}
    </div>}
    {model.footnote && <p className="qs-foot ns-foot">{model.footnote}</p>}
  </div>
}

/** The conversation panel's tray (chat open): one line collapsed, the same card expanded. */
export function NextStepTray({ model, open, onToggle, children }: { model: NextStepModel; open: boolean; onToggle: () => void; children: ReactNode }) {
  return <section className={`ns-tray ${open ? 'open' : ''}`} aria-label="Next step">
    <button type="button" className="ns-tray-toggle" aria-expanded={open} onClick={onToggle} aria-label={`Next step · ${model.question}`}>
      {!open && <span className={`calm-dot ${model.dot}`} aria-hidden="true" />}
      {/* Collapsed: one line with the question. Open: the card below says it (once). */}
      <span className="ns-tray-line"><strong>Next step</strong>{open ? '' : ` · ${model.question}`}</span>
      <span className="ns-tray-icon" aria-hidden="true">{open ? 'Hide ▾' : 'Show ▴'}</span>
    </button>
    {open && <div className="ns-tray-body calm-in">{children}</div>}
  </section>
}

export type DialogKind = null | 'why' | 'settle' | 'accept' | 'redirect' | 'decline' | 'ready' | 'flag' | 'request' | 'ask_again' | 'request_packet' | 'type' | 'correct' | 'tell'
  | 'schedule' | 'schedule_now' | 'confirm_visit' | 'return_visit'

/**
 * Everything the card's buttons do, for any surface: the same endpoints as the referral page always
 * used, the same pop-ups (Why, Correct it, accept/redirect/decline, ready, flag, request, type, correct,
 * tell the office). `onPageAction` handles what only the full page can show (open a request or a
 * reply in Requests, the patient record); without it those open the full referral.
 */
export function useNextStep({ detail, status, navigate, onDetail, reload, onPageAction, onChanged }: {
  detail: ReferralDetail | null; status: PilotStatus; navigate: (path: string) => void
  onDetail: (detail: ReferralDetail) => void; reload: () => Promise<unknown> | void
  onPageAction?: (action: 'open_reply' | 'open_request' | 'check_records' | 'attach') => void; onChanged?: () => void
}) {
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [practiceTypes, setPracticeTypes] = useState<string[]>([])
  useEffect(() => { getPracticeRules().then((rules) => setPracticeTypes([...new Set(rules.map((rule) => rule.referral_type))].sort())).catch(() => setPracticeTypes([])) }, [])
  const physician = status.role === 'physician'
  const fullName = detail?.physician_name ?? status.physician_name
  // Staff: the full name once (the page header), then the short one ("Dr. Testwell") on the card and its pop-ups.
  const doctor = physician ? physicianLabel(fullName) : shortDoctor(fullName)
  const reader: Reader = { physician, doctor }
  const base = detail ? nextStepModel(detail, reader) : null
  const short = (text: string) => physician ? text : withShortDoctor(text, fullName)
  const model = base ? { ...base, stage: short(base.stage), question: short(base.question), line: base.line ? short(base.line) : base.line,
    settle: base.settle ? { ...base.settle, full: short(base.settle.full) } : null } : null

  const demo = useContext(DemoShellContext)
  const act = useCallback(async (action: () => Promise<ReferralDetail | unknown>, done = ''): Promise<boolean> => {
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await action()
      if (result && typeof result === 'object' && 'referral' in result) onDetail(result as ReferralDetail)
      else await reload()
      setDialog(null)
      if (done) setNotice(done)
      onChanged?.()
      return true
    } catch (err) {
      setError(errorText(err, 'That action could not be completed.'))
      if (err instanceof ApiError && (err.code === 'stale_referral' || err.code === 'referral_closed')) void reload()
      return false
    } finally { setBusy(false) }
  }, [onDetail, reload, onChanged])
  // Send the visit request to staff (a hand-off inside the practice). In the demo, the synthetic Front desk
  // confirms it about a minute later.
  const sendVisit = (referralId: string, value: Parameters<typeof requestVisit>[1], scheduler: string) => void act(() => requestVisit(referralId, value),
    `Visit request sent to ${scheduler} · not confirmed yet.`).then((ok) => {
    if (ok && demo?.afterVisitRequest) demo.afterVisitRequest(referralId, () => { void reload(); notifyPilotDataChanged() })
  })

  const onAction = (action: ActionId) => {
    if (!detail) return
    const { referral } = detail
    const requests = (detail.information_requests ?? []).filter((request) => request.status !== 'cancelled')
    if (action.startsWith('verify:')) { void act(() => verifyReferralItem(referral.id, action.slice('verify:'.length))); return }
    switch (action) {
      case 'accept': case 'redirect': case 'decline': case 'ready': case 'flag': case 'request': case 'ask_again': case 'type': case 'tell':
      case 'schedule': case 'confirm_visit': case 'return_visit':
        setDialog(action); return
      case 'mark_complete': {
        const partial = requests.find((request) => request.status === 'partially_resolved')
        if (partial) void act(() => resolveInformationRequest(partial.id), 'Marked complete. Nothing was sent.')
        return
      }
      case 'request_packet': setDialog('request_packet'); return
      case 'attach':
        if (onPageAction) { setDialog(null); onPageAction('attach'); return }
        navigate(`/me/referrals/${encodeURIComponent(referral.id)}?open=attach`); return
      case 'open_reply': case 'open_request': case 'check_records':
        if (onPageAction) { setDialog(null); onPageAction(action); return }
        if (action === 'check_records' && referral.patient_id) { navigate(`/me/patients/${encodeURIComponent(referral.patient_id)}`); return }
        navigate(`/me/referrals/${encodeURIComponent(referral.id)}?open=${action === 'open_reply' ? 'reply' : 'request'}`)
    }
  }

  const actions = detail?.allowed_actions ?? []
  const closed = detail ? ['accepted', 'redirected', 'declined'].includes(detail.referral.status) : true
  // Adjust the triage (physician) or fix intake details (staff): in the Why pop-up, next to the reasons.
  const adjust = detail && !closed && ((physician && canUse(actions, 'correct') && detail.effective_triage) || canUse(actions, 'retriage') || (canUse(actions, 'set_referral_type') && practiceTypes.length > 0))
    ? <details className="ref-adjust">
      <summary>{physician ? 'Adjust triage' : 'Fix intake details'}</summary>
      <div className="ref-adjust-actions" role="group" aria-label={physician ? 'Adjust triage' : 'Fix intake details'}>
        {physician && canUse(actions, 'correct') && detail.effective_triage && <button type="button" className="calm-text-button" disabled={busy} onClick={() => setDialog('correct')}>Correct fit, priority or visit type</button>}
        {canUse(actions, 'retriage') && <button type="button" className="calm-text-button" disabled={busy} onClick={() => void act(() => retriageReferral(detail.referral.id), 'Lamina re-checked the referral.')}>Re-run triage</button>}
        {canUse(actions, 'set_referral_type') && practiceTypes.length > 0 && <button type="button" className="calm-text-button" disabled={busy} onClick={() => setDialog('type')}>Change referral type</button>}
      </div>
    </details> : null

  const close = () => setDialog(null)
  const dialogs = detail && model ? <>
    {dialog === 'why' && <WhyDialog detail={detail} reader={reader} onClose={close} adjust={adjust} />}
    {dialog === 'settle' && <SettleDialog detail={detail} reader={reader} busy={busy} onClose={close}
      onChoose={(conflict, choice) => void act(() => resolveCorrectionConflict(detail.referral.id, conflict.field, choice), choice === 'keep_correction' ? 'Kept your correction for this referral.' : 'Applied the rule to this referral.')} />}
    {(dialog === 'accept' || dialog === 'redirect' || dialog === 'decline') && <DecisionDialog kind={dialog} detail={detail} reader={reader} model={model} busy={busy} onClose={close}
      onConfirm={(note, redirectTo) => {
        const kind = dialog
        void act(() => decideReferral(detail.referral.id, kind, note, redirectTo)).then((ok) => {
          // Accept's optional second step: "Schedule now" (skipping leaves the Visit fact as "Schedule").
          if (ok && kind === 'accept' && physician) setDialog('schedule_now')
        })
      }} />}
    {(dialog === 'schedule' || dialog === 'schedule_now') && <ScheduleDialog detail={detail} busy={busy} accepted={dialog === 'schedule_now'} onClose={close}
      onSend={(value) => sendVisit(detail.referral.id, value, detail.scheduler && detail.scheduler !== 'staff' ? detail.scheduler : 'Front desk')} />}
    {dialog === 'confirm_visit' && <ConfirmVisitDialog detail={detail} busy={busy} onClose={close}
      onConfirm={(date, time, note) => void act(() => confirmVisit(detail.referral.id, date, time, note), 'Visit confirmed.')} />}
    {dialog === 'return_visit' && <NoteDialog title={`Send back to ${doctor}`} label="Why can’t it be booked as asked?" confirm="Send back" busy={busy} onClose={close}
      note={`${doctor} sees it on Home and can ask again.`}
      onConfirm={(note) => void act(() => returnVisit(detail.referral.id, note), `Sent back to ${doctor}.`)} />}
    {dialog === 'ready' && <ReadyDialog detail={detail} doctor={doctor} model={model} busy={busy} onClose={close}
      onConfirm={(note, confirm) => void act(() => markReferralReady(detail.referral.id, note, confirm), `Marked ready for ${doctor}.`)} />}
    {dialog === 'flag' && <NoteDialog title={`Flag for ${doctor}`} label={`What should ${doctor} look at?`} confirm="Flag" busy={busy} onClose={close}
      note={`${doctor} sees it as flagged and still decides.`}
      onConfirm={(note) => void act(() => escalateReferral(detail.referral.id, note), `Flagged for ${doctor}.`)} />}
    {(dialog === 'request' || dialog === 'ask_again' || dialog === 'request_packet') && <RequestDialog detail={detail} again={dialog === 'ask_again'} packet={dialog === 'request_packet'} busy={busy} onClose={close}
      onConfirm={(items, note) => void act(() => requestInformation(detail.referral.id, items, note), 'Request prepared · not sent. Open it under Requests to check and send it.')} />}
    {dialog === 'type' && <TypeDialog detail={detail} types={practiceTypes} busy={busy} onClose={close}
      onConfirm={(type) => void act(() => setReferralType(detail.referral.id, type))} />}
    {dialog === 'correct' && detail.effective_triage && <CorrectDialog triage={detail.effective_triage} busy={busy} onClose={close}
      onConfirm={(edit, note) => void act(() => correctTriage(detail.referral.id, { ...edit, reason: note || null }), 'Correction saved. Your decision is still the sign-off.')} />}
    {dialog === 'tell' && <TellDialog detail={detail} busy={busy} onClose={close} onMarked={() => void act(() => markOfficeNotified(detail.referral.id), 'Marked as sent to the referring office.')} />}
  </> : null

  const card = (variant: 'page' | 'tray' | 'popup' | 'sheet', heading: 'h2' | 'h3' = 'h2', before?: () => void) => model
    ? <NextStepCard model={model} busy={busy} variant={variant} heading={heading}
      onAction={(id) => { before?.(); onAction(id) }} onWhy={() => { before?.(); setDialog('why') }} onSettle={() => { before?.(); setDialog('settle') }} />
    : null
  return { model, reader, busy, error, notice, setError, setNotice, dialog, setDialog, onAction, dialogs, card, adjust, act }
}

/* ------------------------------------------------------------------ pop-ups */

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function DialogActions({ children }: { children: ReactNode }) { return <div className="ref-dialog-actions">{children}</div> }

const CLOSED_STATUSES = new Set(['accepted', 'redirected', 'declined', 'closed'])

export function WhyDialog({ detail, reader, onClose, adjust }: { detail: ReferralDetail; reader: Reader; onClose: () => void; adjust: ReactNode }) {
  const why = whyModel(detail, reader)
  return <Dialog label="How Lamina triaged this" onClose={onClose}>
    <DialogHead title="How Lamina triaged this" onClose={onClose} />
    {noPacket(detail) && !CLOSED_STATUSES.has(detail.referral.status) ? <>
      <p className="ref-dialog-lead">No referral packet yet, so Lamina has no triage to suggest.</p>
      <p className="ref-dialog-text">Nothing came with this referral: no document and no information from the referring office. Lamina reads the packet against the rule once it arrives.</p>
      {adjust}
    </> : !why ? <p className="ref-dialog-text">Lamina hasn’t triaged this referral yet.</p> : <>
      <p className="ref-dialog-lead">{why.headline}</p>
      <h3 className="calm-label ref-dialog-label">Why</h3>
      <ul className="ref-why">{why.why.map((sentence) => <li key={sentence}>{sentence}</li>)}</ul>
      <h3 className="calm-label ref-dialog-label">What it relied on</h3>
      <ul className="ref-relied">{why.reliedOn.map((line) => <li key={line}>{line}</li>)}</ul>
      {adjust}
      <details className="ref-technical"><summary>Technical details</summary><p>{why.technical}</p></details>
    </>}
  </Dialog>
}

export function SettleDialog({ detail, reader, busy, onClose, onChoose }: { detail: ReferralDetail; reader: Reader; busy: boolean; onClose: () => void; onChoose: (conflict: CorrectionConflict, choice: 'keep_correction' | 'apply_rule') => void }) {
  const first = firstName(detail.referral.patient.name)
  const conflicts = detail.correction_conflicts ?? []
  const title = conflicts.length === 1 ? `Correct the ${fieldWord(conflicts[0].field)} for ${first}` : `Correct ${conflicts.length} things for ${first}`
  return <Dialog label={title} onClose={onClose} wide>
    <DialogHead title={title} onClose={onClose} />
    {conflicts.map((conflict) => {
      const mine = reader.physician && conflict.corrected_by_you
      const corrector = mine ? 'you' : conflict.corrected_by_name ?? reader.doctor
      const ruleBy = reader.physician && conflict.rule_by_you ? 'you' : conflict.rule_by_name ?? 'the practice'
      const correction = (detail.corrections ?? []).filter((item) => item.field === conflict.field).pop()
      const field = fieldWord(conflict.field)
      const canChoose = reader.physician && conflict.can_resolve !== false
      return <div key={`${conflict.field}-${conflict.rule_version}`} className="ref-settle-block">
        <p className="ref-dialog-text">{correction ? <>When {corrector === 'you' ? 'you' : corrector} corrected {first}’s {field}, Lamina had suggested <strong>{valueWord(correction.agent_value)}</strong>; {corrector === 'you' ? 'you' : corrector} changed it to <strong>{valueWord(conflict.corrected_value)}</strong>.</>
          : <>{capital(corrector)} changed {first}’s {field} to <strong>{valueWord(conflict.corrected_value)}</strong>.</>}{' '}
          Afterwards {ruleBy} updated the {conflict.referral_type} rule (version {conflict.rule_version}), which now says <strong>{valueWord(conflict.rule_value)}</strong>.</p>
        <div className="ref-choices">
          <div className="ref-choice">
            <div className="calm-field">{mine ? 'Your correction' : `${conflict.corrected_by_name ?? 'The'} correction`}</div>
            <div className="ref-choice-value">{capital(valueWord(conflict.corrected_value))}</div>
            <p>Keeps what {mine ? 'you' : corrector} chose for {first}. The correction still applies until someone chooses.</p>
            {canChoose && <button type="button" className="calm-pill primary" disabled={busy} onClick={() => onChoose(conflict, 'keep_correction')}>Keep {valueWord(conflict.corrected_value)}</button>}
          </div>
          <div className="ref-choice">
            <div className="calm-field">{reader.physician && conflict.rule_by_you ? 'Your newer rule' : 'The newer rule'}</div>
            <div className="ref-choice-value">{capital(valueWord(conflict.rule_value))}</div>
            <p>What the {conflict.referral_type} rule says now (version {conflict.rule_version}).</p>
            {canChoose && <button type="button" className="calm-pill" disabled={busy} onClick={() => onChoose(conflict, 'apply_rule')}>Follow the rule</button>}
          </div>
        </div>
        {!canChoose && <p className="ref-sub">{reader.physician ? conflictDecider(conflict) : `Only ${reader.doctor} can correct this.`}</p>}
      </div>
    })}
    <p className="ref-sub ref-dialog-note">This only changes {first}’s referral. The rule stays as it is, and the choice is recorded in the history.</p>
  </Dialog>
}

/** What happens and what doesn't (the card's old footnote and "Then:"), said where the choice is made. */
function Consequence({ model }: { model: NextStepModel }) {
  if (!model.footnote && !model.then) return null
  return <p className="ref-sub ref-consequence">{[model.footnote, model.then].filter(Boolean).join(' ')}</p>
}

function DecisionDialog({ kind, detail, reader, model, busy, onClose, onConfirm }: { kind: 'accept' | 'redirect' | 'decline'; detail: ReferralDetail; reader: Reader; model: NextStepModel; busy: boolean; onClose: () => void; onConfirm: (note: string, redirectTo: string) => void }) {
  const [note, setNote] = useState('')
  const [redirectTo, setRedirectTo] = useState('')
  const first = firstName(detail.referral.patient.name)
  const title = kind === 'accept' ? `Accept ${first}’s referral?` : kind === 'redirect' ? `Redirect ${first}’s referral` : `Decline ${first}’s referral`
  const missing = detail.recommendation?.missing_items ?? []
  const conflicts = detail.correction_conflicts ?? []
  const corrections = detail.corrections ?? []
  return <Dialog label={title} onClose={onClose}>
    <DialogHead title={title} onClose={onClose} />
    <p className="ref-dialog-text">Your {kind} signs off this triage{corrections.length ? ', including its corrections' : ''}. There’s no separate approval.{kind !== 'accept' ? ' Lamina doesn’t tell the referring office; you’ll get a draft to send yourself.' : ' Nothing goes to the referring office from Lamina.'}</p>
    {conflicts.length > 0 && <p className="ref-caution">Deciding now uses {reader.physician && conflicts[0].corrected_by_you ? 'your' : `${conflicts[0].corrected_by_name ?? reader.doctor}’s`} correction ({fieldWord(conflicts[0].field)}: {valueWord(conflicts[0].corrected_value)}).</p>}
    {missing.length > 0 && <p className="ref-caution">Still missing: {missing.join(', ')}. Accepting doesn’t request it.</p>}
    {kind === 'redirect' && <label className="ref-field"><span>Redirect to</span><input value={redirectTo} onChange={(event) => setRedirectTo(event.target.value)} placeholder="e.g. Nephrology — Dr. Lee" /></label>}
    <label className="ref-field"><span>{kind === 'accept' ? 'Note (optional)' : 'Reason'}</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    {kind === 'accept' && model.then && <p className="ref-sub ref-consequence">{model.then}</p>}
    {kind === 'accept' && reader.physician && <p className="ref-sub ref-consequence">Next, you can ask {detail.scheduler && detail.scheduler !== 'staff' ? detail.scheduler : 'Front desk'} to schedule the visit, or skip that for now.</p>}
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy || (kind !== 'accept' && !note.trim()) || (kind === 'redirect' && !redirectTo.trim())} onClick={() => onConfirm(note, redirectTo)}>Confirm {kind}</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function ReadyDialog({ detail, doctor, model, busy, onClose, onConfirm }: { detail: ReferralDetail; doctor: string; model: NextStepModel; busy: boolean; onClose: () => void; onConfirm: (note: string, confirm?: string[]) => void }) {
  const [note, setNote] = useState('')
  const [anyway, setAnyway] = useState(false)
  const open = readyCheck(detail.recommendation?.requirements ?? [])
  const hasDraft = (detail.information_requests ?? []).some((request) => request.status === 'draft')
  return <Dialog label={`Ready for ${doctor}`} onClose={onClose}>
    <DialogHead title={`Ready for ${doctor}`} onClose={onClose} />
    <p className="ref-dialog-text">Says the paperwork is done. {doctor} still decides fit, priority and visit type.</p>
    {open.all.length > 0 && <div className="pilot-ready-missing" role="group" aria-label="Required items not yet verified">
      {open.missing.length > 0 && <p><strong>Still missing:</strong> {open.missing.join(', ')}.{hasDraft ? ` A request for ${open.missing.length === 1 ? 'it' : 'them'} is prepared but not sent.` : ''}</p>}
      {open.unverified.length > 0 && <p><strong>Received, not verified:</strong> {open.unverified.join(', ')}. Verify {open.unverified.length === 1 ? 'it' : 'them'} in the Checklist first, or confirm below.</p>}
      <label className="pilot-check"><input type="checkbox" checked={anyway} onChange={(event) => setAnyway(event.target.checked)} /> {readyAnywayLine(open, doctor)}</label>
    </div>}
    <label className="ref-field"><span>Note for {doctor} (optional)</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <Consequence model={{ ...model, footnote: null }} />
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy || (open.all.length > 0 && !anyway)} onClick={() => onConfirm(note, open.all.length ? open.all : undefined)}>Mark ready</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function NoteDialog({ title, label, confirm, note: explanation, busy, onClose, onConfirm }: { title: string; label: string; confirm: string; note?: string; busy: boolean; onClose: () => void; onConfirm: (note: string) => void }) {
  const [note, setNote] = useState('')
  return <Dialog label={title} onClose={onClose}>
    <DialogHead title={title} onClose={onClose} />
    {explanation && <p className="ref-dialog-text">{explanation}</p>}
    <label className="ref-field"><span>{label}</span><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy} onClick={() => onConfirm(note)}>{confirm}</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function RequestDialog({ detail, again, packet = false, busy, onClose, onConfirm }: { detail: ReferralDetail; again: boolean; packet?: boolean; busy: boolean; onClose: () => void; onConfirm: (items: string[], note: string) => void }) {
  const missing = detail.recommendation?.missing_items ?? []
  const [items, setItems] = useState<string[]>(missing)
  const [note, setNote] = useState(packet ? 'Please send the referral packet: the referral letter, recent clinical notes and results.' : '')
  const title = again ? 'Ask again' : packet ? 'Ask for the packet' : 'Prepare a request'
  return <Dialog label={title} onClose={onClose}>
    <DialogHead title={title} onClose={onClose} />
    <p className="ref-dialog-text">Lamina prepares the request for {detail.referral.sender.name}. Nothing is sent until you check it and send it.</p>
    {missing.map((item) => <label key={item} className="pilot-check"><input type="checkbox" checked={items.includes(item)} onChange={(event) => setItems(event.target.checked ? [...items, item] : items.filter((value) => value !== item))} /> {item}</label>)}
    <label className="ref-field"><span>Other item or note</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy || (items.length === 0 && !note.trim())} onClick={() => onConfirm(items, note)}>Prepare request</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function TypeDialog({ detail, types, busy, onClose, onConfirm }: { detail: ReferralDetail; types: string[]; busy: boolean; onClose: () => void; onConfirm: (type: string) => void }) {
  const suggestions = detail.recommendation?.type_match?.suggestions ?? []
  const [chosen, setChosen] = useState(suggestions[0] ?? types.find((type) => type === detail.referral.referral_type) ?? '')
  return <Dialog label="Which referral type is this?" onClose={onClose}>
    <DialogHead title="Which referral type is this?" onClose={onClose} />
    <p className="ref-dialog-text">Submitted as “{detail.referral.submitted_referral_type ?? detail.referral.referral_type}”. The original wording is kept, and Lamina re-checks the referral against that rule.{suggestions.length ? ` Shares words with: ${suggestions.join(', ')}.` : ''}</p>
    <label className="ref-field"><span>Referral type</span><select value={chosen} onChange={(event) => setChosen(event.target.value)}>
      <option value="">Choose…</option>{types.map((type) => <option key={type} value={type}>{type}</option>)}
    </select></label>
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy || !chosen} onClick={() => onConfirm(chosen)}>Use this type</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function CorrectDialog({ triage, busy, onClose, onConfirm }: { triage: EffectiveTriage; busy: boolean; onClose: () => void; onConfirm: (edit: Partial<Pick<EffectiveTriage, 'fit' | 'suggested_priority' | 'suggested_modality'>>, note: string) => void }) {
  const [edit, setEdit] = useState<Partial<EffectiveTriage>>({})
  const [note, setNote] = useState('')
  return <Dialog label="Correct the triage" onClose={onClose}>
    <DialogHead title="Correct the triage" onClose={onClose} />
    <p className="ref-dialog-text">Recorded as your correction, with Lamina’s original kept. Your accept, redirect or decline is still the sign-off.</p>
    <label className="ref-field"><span>Fit</span><select value={edit.fit ?? triage.fit} onChange={(event) => setEdit({ ...edit, fit: event.target.value as Fit })}>{(Object.keys(FIT_LABELS) as Fit[]).map((value) => <option key={value} value={value}>{FIT_LABELS[value]}</option>)}</select></label>
    <label className="ref-field"><span>Priority</span><select value={edit.suggested_priority ?? triage.suggested_priority} onChange={(event) => setEdit({ ...edit, suggested_priority: event.target.value as Priority })}>{(Object.keys(PRIORITY_LABELS) as Priority[]).map((value) => <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>)}</select></label>
    <label className="ref-field"><span>Visit type</span><select value={edit.suggested_modality ?? triage.suggested_modality} onChange={(event) => setEdit({ ...edit, suggested_modality: event.target.value as Modality })}>{(Object.keys(MODALITY_LABELS) as Modality[]).map((value) => <option key={value} value={value}>{MODALITY_LABELS[value]}</option>)}</select></label>
    <label className="ref-field"><span>Why (helps Lamina learn)</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy} onClick={() => onConfirm({ fit: edit.fit, suggested_priority: edit.suggested_priority, suggested_modality: edit.suggested_modality }, note)}>Save correction</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

/** Decline / redirect: Lamina never sends this. A person sends the draft outside Lamina and marks it sent. */
function TellDialog({ detail, busy, onClose, onMarked }: { detail: ReferralDetail; busy: boolean; onClose: () => void; onMarked: () => void }) {
  const [copied, setCopied] = useState(false)
  const draft = detail.office_notification?.draft ?? ''
  return <Dialog label="Tell the referring office" onClose={onClose}>
    <DialogHead title="Tell the referring office" onClose={onClose} />
    <p className="ref-dialog-text">Lamina doesn’t send this. Copy the draft, send it the usual way (fax, phone or email), then mark it sent.</p>
    {draft && <pre className="pilot-message">{draft}</pre>}
    <DialogActions>
      {draft && <button type="button" className="calm-pill" onClick={() => { void navigator.clipboard?.writeText(draft); setCopied(true) }}>{copied ? 'Copied' : 'Copy the draft'}</button>}
      <button type="button" className="calm-pill primary" disabled={busy} onClick={onMarked}>I sent it — mark as sent</button>
    </DialogActions>
  </Dialog>
}
