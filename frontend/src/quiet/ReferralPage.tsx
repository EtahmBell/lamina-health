import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import {
  correctTriage, decideReferral, escalateReferral, getPracticeRules, getReferral, markOfficeNotified, markReferralReady, markReferralSeen,
  openReferralDocument, requestInformation, resolveCorrectionConflict, resolveInformationRequest, retriageReferral, setReferralType,
  uploadReferralDocument, verifyReferralItem, type CorrectionConflict, type EffectiveTriage, type Fit, type Modality, type PilotStatus,
  type Priority, type ReferralDetail, type TriageChange,
} from '../pilotApi.ts'
import {
  actorText, canUse, changeText, conflictDecider, eventLabel, FIT_LABELS, isClosed, itemLabel, MODALITY_LABELS, physicianLabel, pilotPaths,
  PRIORITY_LABELS, readyAnywayLine, readyCheck,
} from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { PageError, PageLoading } from '../pilotUi.tsx'
import { AskScopeFor } from './AskLamina.tsx'
import { getPanelOpen, subscribePanelOpen } from './askState.ts'
import { shortDateTimeLabel, whenLabel } from './dates.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { errorText, InformationRequestPanel, RequirementRow } from './referralParts.tsx'
import {
  checklistRows, fieldWord, firstName, HISTORY_VISIBLE, historyRows, identityLine, nextStepModel, packetGroups, practiceToday, receivedDetail,
  referredLine, referrerQuestion, requestRows, urgencyText, valueWord, whyModel, type ActionId, type NextStepModel, type PacketFact, type Reader,
} from './referralView.ts'

type Navigate = (path: string) => void
type DialogKind = null | 'why' | 'settle' | 'details' | 'accept' | 'redirect' | 'decline' | 'ready' | 'flag' | 'request' | 'ask_again' | 'type' | 'correct' | 'tell'

const SECTIONS = [
  { id: 'ref-reason', label: 'Reason' }, { id: 'ref-clinical', label: 'Clinical summary' }, { id: 'ref-checklist', label: 'Checklist' },
  { id: 'ref-requests', label: 'Requests' }, { id: 'ref-documents', label: 'Documents' }, { id: 'ref-contacts', label: 'Contacts' },
  { id: 'ref-history', label: 'History' },
] as const

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
/** Scroll a section into view inside the shell's page column and move focus to its heading. */
function jumpTo(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  target.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })
  const heading = target.querySelector<HTMLElement>('h2, [data-jump-focus]')
  heading?.focus({ preventScroll: true })
}

/**
 * The referral page (design_references/referral_mockups): the header, then two columns -- ONE
 * clear Next step on the left (320 px, sticky while the sections scroll) and the organised
 * referral on the right (Reason, Clinical summary, Checklist, Requests, Documents, Contacts,
 * History; the same order for every role). Corrections, conflicts and reasoning never sit inside
 * Next step: they open as pop-ups. With the conversation open, Next step slims (~228 px) instead
 * of disappearing; "Show details" opens it whole as a pop-up without closing the chat. Phones: Next
 * step above the sections, reachable from a pinned "Next step" button above the ask bar.
 * Lamina is not an EHR: this page holds context for this referral only.
 */
export function ReferralPage({ id, status, navigate }: { id: string; status: PilotStatus; navigate: Navigate }) {
  const [detail, setDetail] = useState<ReferralDetail | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [notice, setNotice] = useState('')
  const [openRequest, setOpenRequest] = useState<string | null>(null)
  const [practiceTypes, setPracticeTypes] = useState<string[]>([])
  const panelOpen = useSyncExternalStore(subscribePanelOpen, getPanelOpen, getPanelOpen)
  const nextRef = useRef<HTMLElement>(null)
  const [nextInView, setNextInView] = useState(true)
  useEffect(() => { getPracticeRules().then((rules) => setPracticeTypes([...new Set(rules.map((rule) => rule.referral_type))].sort())).catch(() => setPracticeTypes([])) }, [])
  // "Changed since you last looked" is taken from the FIRST load of this visit, then the visit is recorded.
  const seen = useRef('')
  const [visitChanges, setVisitChanges] = useState<TriageChange[]>([])
  const load = useCallback(() => getReferral(id).then((next) => {
    setDetail(next); setError('')
    if (seen.current !== id) {
      seen.current = id
      setVisitChanges(next.changes_since_seen ?? [])
      void markReferralSeen(id).catch(() => undefined)
    }
  }).catch((err) => setError(errorText(err, 'Could not load this referral'))), [id])
  useEffect(() => { void load() }, [load])
  useOnPilotDataChange(() => void load())
  // Phones: the pinned "Next step" button shows once Next step has scrolled out of view.
  useEffect(() => {
    const node = nextRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => setNextInView(entry.isIntersecting), { root: node.closest('.calm-scroll'), threshold: 0.05 })
    observer.observe(node)
    return () => observer.disconnect()
  }, [detail !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (action: () => Promise<ReferralDetail | unknown>, done = '') => {
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await action()
      if (result && typeof result === 'object' && 'referral' in result) setDetail(result as ReferralDetail)
      else await load()
      setDialog(null)
      if (done) setNotice(done)
    } catch (err) {
      setError(errorText(err, 'That action could not be completed.'))
      if (err instanceof ApiError && (err.code === 'stale_referral' || err.code === 'referral_closed')) void load()
    } finally { setBusy(false) }
  }

  const back = <a className="ref-back" href={pilotPaths.patients} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.patients) }}>← Patients</a>
  if (error && !detail) return <main className="ref-page">{back}<PageError title="Couldn’t open this referral" detail={error} onRetry={() => { setError(''); void load() }}>
    <button className="calm-pill" onClick={() => navigate(pilotPaths.patients)}>Back to patients</button></PageError></main>
  if (!detail) return <main className="ref-page">{back}<PageLoading label="Opening referral…" /></main>

  const { referral, allowed_actions: actions } = detail
  const physician = status.role === 'physician'
  const doctor = physicianLabel(detail.physician_name ?? status.physician_name)
  const reader: Reader = { physician, doctor }
  const first = firstName(referral.patient.name)
  const model = nextStepModel(detail, reader)
  const closed = isClosed(referral.status)
  const requests = (detail.information_requests ?? []).filter((request) => request.status !== 'cancelled')

  const onAction = (action: ActionId) => {
    if (action.startsWith('verify:')) {
      const key = action.slice('verify:'.length)
      void act(() => verifyReferralItem(referral.id, key))
      return
    }
    switch (action) {
      case 'accept': case 'redirect': case 'decline': case 'ready': case 'flag': case 'request': case 'ask_again': case 'type': case 'tell':
        setDialog(action); return
      case 'mark_complete': {
        const partial = requests.find((request) => request.status === 'partially_resolved')
        if (partial) void act(() => resolveInformationRequest(partial.id), 'Marked complete.')
        return
      }
      case 'open_reply': {
        setDialog(null)
        const reply = [...(detail.sender_responses ?? [])].pop()
        setOpenRequest(reply ? reply.id : null)
        window.setTimeout(() => jumpTo('ref-requests'), 30)
        return
      }
      case 'open_request': {
        setDialog(null)
        const target = requests.find((request) => request.status === 'draft') ?? requests.find((request) => ['sent', 'approved', 'partially_resolved'].includes(request.status))
        setOpenRequest(target?.id ?? null)
        window.setTimeout(() => jumpTo('ref-requests'), 30)
        return
      }
      case 'check_records':
        if (referral.patient_id) navigate(pilotPaths.patient(referral.patient_id))
        return
    }
  }

  // Quiet context lines under the suggestion: what changed since you looked, the hand-off, what's still open.
  const notes: ReactNode[] = []
  if (!closed && visitChanges.length > 0) notes.push(<p key="changes" className="pilot-change-note ref-note" role="status">Changed since you last looked: {visitChanges.map(changeText).join('; ')}</p>)
  const handoff = referral.handoff
  if (!closed && handoff) {
    const event = [...detail.history].reverse().find((item) => item.event_type === 'referral_marked_ready' || item.event_type === 'referral_escalated')
    notes.push(<p key="handoff" className="ref-note">{handoff.kind === 'ready' ? `Marked ready for ${doctor}` : `Flagged for ${doctor}`} by {event ? actorText(event) : 'a practice member'} · {whenLabel(handoff.at)}{handoff.note ? ` — “${handoff.note}”` : ''}</p>)
  } else if (!closed && referral.escalated_at) {
    notes.push(<p key="flag" className="ref-note">Flagged for {doctor}{referral.escalation_note ? ` — “${referral.escalation_note}”` : ''}</p>)
  }
  // "Still open" unless the task above already names what is missing (said once).
  if (!closed && detail.standing?.still_open && !/still missing|^Missing:/.test(model.suggestion?.lead ?? '')) notes.push(<p key="open" className="pilot-still-open ref-note">{detail.standing.still_open}</p>)

  const adjust = !closed && ((physician && canUse(actions, 'correct') && detail.effective_triage) || canUse(actions, 'retriage') || (canUse(actions, 'set_referral_type') && practiceTypes.length > 0))
    ? <details className="ref-adjust">
      <summary>{physician ? 'Adjust triage' : 'Fix intake details'}</summary>
      <div className="ref-adjust-actions" role="group" aria-label={physician ? 'Adjust triage' : 'Fix intake details'}>
        {physician && canUse(actions, 'correct') && detail.effective_triage && <button type="button" className="calm-text-button" disabled={busy} onClick={() => setDialog('correct')}>Correct fit, priority or visit type</button>}
        {canUse(actions, 'retriage') && <button type="button" className="calm-text-button" disabled={busy} onClick={() => void act(() => retriageReferral(referral.id), 'Lamina re-checked the referral.')}>Re-run triage</button>}
        {canUse(actions, 'set_referral_type') && practiceTypes.length > 0 && <button type="button" className="calm-text-button" disabled={busy} onClick={() => setDialog('type')}>Change referral type</button>}
      </div>
    </details> : null

  // Physicians adjust the triage from the Why pop-up (next to the reasons); staff keep "Fix intake details" under Next step.
  const nextStep = (mode: 'full' | 'slim' | 'dialog') => <NextStep model={model} mode={mode} busy={busy} notes={notes} adjust={mode === 'full' && !physician ? adjust : null}
    onAction={onAction} onWhy={() => setDialog('why')} onSettle={() => setDialog('settle')} onShowDetails={() => setDialog('details')} />

  return <main className="ref-page">
    {back}
    <header className="ref-head calm-in">
      <h1 className="calm-h1">{referral.patient.name}</h1>
      {identityLine(referral.patient, practiceToday()) && <p className="ref-identity">{identityLine(referral.patient, practiceToday())}</p>}
      <p className="ref-referred">{(() => {
        // The practice name drops out on phones so the header stays two lines.
        const line = referredLine(detail)
        const practice = referral.sender.practice ? `, ${referral.sender.practice}` : ''
        const at = practice ? line.indexOf(practice) : -1
        return at < 0 ? line : <>{line.slice(0, at)}<span className="ref-referred-practice">{practice}</span>{line.slice(at + practice.length)}</>
      })()}</p>
    </header>
    <AskScopeFor page="referral" placeholder={`Ask about ${first}…`}
      subject={{ referralId: referral.id, patientName: referral.patient.name, referralType: referral.referral_type }}
      chips={closed ? ['Summarize what happened.', 'Why this recommendation?']
        : (requests.length === 0 && (detail.recommendation?.missing_items.length ?? 0) > 0) ? ['What’s missing for this referral?', 'Why this recommendation?', 'Prepare a request for the missing information.']
        : ['Why this recommendation?', 'Summarize what happened.', 'What’s missing for this referral?']} />
    {error && <p className="quiet-state error ref-banner" role="alert">{error}</p>}
    {notice && <p className="ref-banner ref-notice" role="status">{notice}</p>}

    <div className={`ref-layout ${panelOpen ? 'slim' : ''}`}>
      <aside className="ref-next" aria-label="Next step" ref={nextRef}>{nextStep(panelOpen ? 'slim' : 'full')}</aside>
      <div className="ref-sections">
        <nav className="ref-onpage" aria-label="On this page">
          {SECTIONS.map((section) => <a key={section.id} href={`#${section.id}`} onClick={(event) => { event.preventDefault(); jumpTo(section.id) }}>{section.label}</a>)}
        </nav>
        <ReasonSection detail={detail} />
        <ClinicalSection detail={detail} onError={setError} />
        <ChecklistSection detail={detail} reader={reader} navigate={navigate} onDetail={setDetail} />
        <RequestsSection detail={detail} physician={physician} openId={openRequest} onToggle={setOpenRequest} onChanged={() => void load()} />
        <DocumentsSection detail={detail} busy={busy} onUpload={(file) => void act(() => uploadReferralDocument(referral.id, file), 'Document attached.')} onError={setError} />
        <ContactsSection detail={detail} navigate={navigate} />
        <HistorySection detail={detail} reader={reader} />
      </div>
    </div>
    {/* Phones: Next step stays one tap away while the sections scroll. */}
    {!nextInView && <div className="ref-pinned"><button type="button" className="calm-pill" onClick={() => { nextRef.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }); nextRef.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true }) }}>
      Next step · {model.question}</button></div>}

    {dialog === 'details' && <Dialog label={`Next step for ${first}`} onClose={() => setDialog(null)}>
      <DialogHead title={`Next step for ${first}`} onClose={() => setDialog(null)} />
      {nextStep('dialog')}
    </Dialog>}
    {dialog === 'why' && <WhyDialog detail={detail} reader={reader} onClose={() => setDialog(null)} adjust={physician ? adjust : null} />}
    {dialog === 'settle' && <SettleDialog detail={detail} reader={reader} busy={busy} onClose={() => setDialog(null)}
      onChoose={(conflict, choice) => void act(() => resolveCorrectionConflict(referral.id, conflict.field, choice), choice === 'keep_correction' ? 'Kept your correction for this referral.' : 'Applied the rule to this referral.')} />}
    {(dialog === 'accept' || dialog === 'redirect' || dialog === 'decline') && <DecisionDialog kind={dialog} detail={detail} reader={reader} busy={busy} onClose={() => setDialog(null)}
      onConfirm={(note, redirectTo) => void act(() => decideReferral(referral.id, dialog, note, redirectTo))} />}
    {dialog === 'ready' && <ReadyDialog detail={detail} doctor={doctor} busy={busy} onClose={() => setDialog(null)}
      onConfirm={(note, confirm) => void act(() => markReferralReady(referral.id, note, confirm), `Marked ready for ${doctor}.`)} />}
    {dialog === 'flag' && <NoteDialog title={`Flag for ${doctor}`} label={`What should ${doctor} look at?`} confirm="Flag" busy={busy} onClose={() => setDialog(null)}
      onConfirm={(note) => void act(() => escalateReferral(referral.id, note), `Flagged for ${doctor}.`)} />}
    {(dialog === 'request' || dialog === 'ask_again') && <RequestDialog detail={detail} again={dialog === 'ask_again'} busy={busy} onClose={() => setDialog(null)}
      onConfirm={(items, note) => void act(() => requestInformation(referral.id, items, note), 'Request prepared · not sent. Open it under Requests to check and send it.')} />}
    {dialog === 'type' && <TypeDialog detail={detail} types={practiceTypes} busy={busy} onClose={() => setDialog(null)}
      onConfirm={(type) => void act(() => setReferralType(referral.id, type))} />}
    {dialog === 'correct' && detail.effective_triage && <CorrectDialog triage={detail.effective_triage} busy={busy} onClose={() => setDialog(null)}
      onConfirm={(edit, note) => void act(() => correctTriage(referral.id, { ...edit, reason: note || null }), 'Correction saved. Your decision is still the sign-off.')} />}
    {dialog === 'tell' && <TellDialog detail={detail} busy={busy} onClose={() => setDialog(null)} onMarked={() => void act(() => markOfficeNotified(referral.id), 'Marked as sent to the referring office.')} />}
  </main>
}

/* ------------------------------------------------------------------ Next step */

function NextStep({ model, mode, busy, notes, adjust, onAction, onWhy, onSettle, onShowDetails }: {
  model: NextStepModel; mode: 'full' | 'slim' | 'dialog'; busy: boolean; notes: ReactNode[]; adjust: ReactNode
  onAction: (id: ActionId) => void; onWhy: () => void; onSettle: () => void; onShowDetails: () => void
}) {
  const full = mode !== 'slim'
  return <>
    <div className={`ref-next-card ${mode}`}>
      {mode !== 'dialog' && <div className="calm-label ref-next-label">Next step</div>}
      <div className="ref-stage"><span className={`calm-dot ${model.dot}`} aria-hidden="true" />{model.stage}</div>
      <h2 className="ref-question" tabIndex={-1}>{model.question}</h2>
      {full && model.suggestion && <p className="ref-suggestion">{model.suggestion.lead}{model.suggestion.strong && <strong>{model.suggestion.strong}</strong>}{model.suggestion.rest}</p>}
      {full && model.why && <button type="button" className="ref-link" onClick={onWhy}>Why Lamina suggests this</button>}
      {full && notes}
      {model.settle && <div className="ref-settle pilot-conflict" role="note">
        <p><span className="calm-dot received" aria-hidden="true" />{full ? model.settle.full : model.settle.slim}</p>
        <button type="button" className="ref-link strong" onClick={onSettle}>{model.settle.canResolve ? 'Settle it' : 'See both'}</button>
      </div>}
      {model.actions.length > 0 && <div className="ref-actions" role="group" aria-label="Next step actions">
        {model.actions.map((action) => <button key={action.id} type="button" className={`calm-pill ${action.primary ? 'primary' : ''}`} disabled={busy} onClick={() => onAction(action.id)}>{action.label}</button>)}
      </div>}
      {mode === 'slim' && <button type="button" className="ref-link ref-show" onClick={onShowDetails}>Show details</button>}
      {full && model.footnote && <p className="ref-footnote">{model.footnote}</p>}
    </div>
    {full && model.then && <p className="ref-then">{model.then}</p>}
    {adjust}
  </>
}

/* ------------------------------------------------------------------ sections */

function Section({ id, title, sub, action, children }: { id: string; title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="ref-section" id={id} aria-labelledby={`${id}-h`}>
    <div className="ref-section-head"><h2 id={`${id}-h`} tabIndex={-1}>{title}</h2>{action}</div>
    {sub && <p className="ref-sub">{sub}</p>}
    {children}
  </section>
}

function PageChip({ fact, onError }: { fact: { page: number; document_id: string; filename: string }; onError: (message: string) => void }) {
  return <button type="button" className="ref-page-chip" aria-label={`Open page ${fact.page} of ${fact.filename}`}
    onClick={() => void openReferralDocument(fact.document_id, fact.page).catch((err) => onError(errorText(err, 'Could not open the document.')))}>p.{fact.page}</button>
}

function ReasonSection({ detail }: { detail: ReferralDetail }) {
  const { referral } = detail
  const question = referrerQuestion(detail.packet?.facts ?? [])
  return <Section id="ref-reason" title="Reason for referral">
    <p className="ref-reason">{referral.reason}</p>
    {question && <p className="ref-quote">“{question.text}” <span className="ref-page-note">p.{question.page}</span></p>}
    {referral.submitted_referral_type && referral.submitted_referral_type !== referral.referral_type && <p className="ref-sub">Submitted as “{referral.submitted_referral_type}” · {referral.referral_type} in your practice’s types</p>}
    {referral.clinical_context && <p className="ref-context"><span className="calm-label">Clinical context, as entered</span>{referral.clinical_context}</p>}
    <dl className="ref-facts">
      <div><dt className="calm-label">Urgency</dt><dd>{urgencyText(referral.sender_priority)}</dd></div>
      <div><dt className="calm-label">Received</dt><dd>{receivedDetail(detail)}</dd></div>
      <div><dt className="calm-label">Referral type</dt><dd>{referral.referral_type}</dd></div>
    </dl>
  </Section>
}

function ClinicalSection({ detail, onError }: { detail: ReferralDetail; onError: (message: string) => void }) {
  const packet = detail.packet ?? { status: 'no_documents' as const, facts: [] }
  const groups = packetGroups(packet.facts as PacketFact[])
  const toDocuments = <a href="#ref-documents" onClick={(event) => { event.preventDefault(); jumpTo('ref-documents') }}>Documents</a>
  return <Section id="ref-clinical" title="Clinical summary" sub="From the referral packet, with the page each line came from. Context for this referral, not a chart: check your EHR before acting.">
    {groups.length === 0 ? <p className="ref-empty">Not extracted yet{packet.status === 'not_extracted' ? ': the packet’s text couldn’t be read automatically. Open it under ' : packet.status === 'no_documents' ? ': no referral packet is attached. Attach one under ' : ': nothing under history, medications, results or allergies. See '}{toDocuments}.</p>
      : groups.map((group) => <div className="ref-group" key={group.label}>
        <h3 className="calm-label">{group.label}</h3>
        <ul className="ref-lines">{group.facts.map((fact, index) => <li key={`${fact.document_id}-${fact.page}-${index}`}><span>{fact.text}</span><PageChip fact={fact} onError={onError} /></li>)}</ul>
      </div>)}
  </Section>
}

function ChecklistSection({ detail, reader, navigate, onDetail }: { detail: ReferralDetail; reader: Reader; navigate: Navigate; onDetail: (detail: ReferralDetail) => void }) {
  const rows = checklistRows(detail)
  const [open, setOpen] = useState<string | null>(null)
  const type = detail.referral.referral_type
  const lower = type.charAt(0).toLowerCase() + type.slice(1)
  const actions = detail.allowed_actions
  const rule = detail.recommendation?.requirements[0]
  const whose = reader.physician ? 'Your' : `${reader.doctor}’s`
  return <Section id="ref-checklist" title="Checklist" sub={`What ${reader.physician ? 'you need' : `${reader.doctor} needs`} before deciding`}>
    {!detail.recommendation ? <p className="ref-empty">Not triaged yet, so nothing has been checked.</p>
      : rows.length === 0 ? <p className="ref-empty">{whose} {lower} rule doesn’t list any required items yet, so Lamina hasn’t checked completeness.{' '}
        {reader.physician ? <a href={pilotPaths.rules} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.rules) }}>Add what you need for {lower} referrals</a>
          : <>{reader.doctor} can add them in their rules.</>}</p>
      : <>
        <ul className="ref-checklist">{rows.map((row) => {
          const canAct = row.requirement.state !== 'satisfied' && (canUse(actions, 'record_item') || (row.requirement.state === 'sender_reported' && canUse(actions, 'verify_item')))
          const detailText = row.requirement.state === 'missing' || row.requirement.state === 'optional_missing' || row.requirement.state === 'proposed_from_document' ? row.detail
            : (row.requirement.detail ? row.requirement.detail.charAt(0).toUpperCase() + row.requirement.detail.slice(1) : row.detail)
          return <li key={row.key} className={`ref-check tone-${row.tone}`}>
            <div className="ref-check-line">
              <span className="ref-check-label">{row.label}</span>
              <span className={`ref-check-word tone-${row.tone}`}><span className={`calm-dot ${row.tone === 'done' ? 'done' : row.tone === 'received' ? 'received' : 'prepared'}`} aria-hidden="true" />{row.word}</span>
            </div>
            <div className="ref-check-detail">{detailText}{canAct && <> · <button type="button" className="ref-link" aria-expanded={open === row.key} onClick={() => setOpen(open === row.key ? null : row.key)}>
              {row.requirement.state === 'sender_reported' ? 'Verify…' : row.requirement.state === 'proposed_from_document' ? 'Confirm…' : 'Record…'}</button></>}</div>
            {open === row.key && <ul className="ref-check-form"><RequirementRow requirement={row.requirement} referralId={detail.referral.id}
              canRecord={canUse(actions, 'record_item')} canVerify={canUse(actions, 'verify_item')} onDetail={(next) => { onDetail(next); setOpen(null) }} /></ul>}
          </li>
        })}</ul>
        {rule && <p className="ref-sub ref-rule-note">From {reader.physician ? 'your' : `${reader.doctor}’s`} {lower} rule, version {rule.rule_version}.</p>}
      </>}
  </Section>
}

function RequestsSection({ detail, physician, openId, onToggle, onChanged }: { detail: ReferralDetail; physician: boolean; openId: string | null; onToggle: (id: string | null) => void; onChanged: () => void }) {
  const rows = requestRows(detail, (key, label) => itemLabel(key, detail, label ?? undefined))
  const drafts = new Set((detail.information_requests ?? []).filter((request) => request.status === 'draft').map((request) => request.id))
  // Rows start folded (one line each, true stage); a request prepared on this visit opens so it can be checked and sent.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  // A request prepared while the page is open (e.g. "Prepare a request") opens so it can be checked and sent.
  const known = useRef(new Set(drafts))
  const draftKey = [...drafts].join(',')
  useEffect(() => {
    const fresh = [...drafts].filter((id) => !known.current.has(id))
    fresh.forEach((id) => known.current.add(id))
    if (fresh.length) setExpanded((current) => new Set([...current, ...fresh]))
  }, [draftKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (openId) setExpanded((current) => new Set([...current, openId])) }, [openId])
  const toggle = (id: string) => setExpanded((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); onToggle(null); return next })
  const responses = new Map((detail.sender_responses ?? []).map((response) => [response.id, response]))
  return <Section id="ref-requests" title="Requests" sub="What was asked of the referring office, and what came back">
    {rows.length === 0 ? <p className="ref-empty">No requests sent for {firstName(detail.referral.patient.name)}.</p>
      : <ul className="ref-rows">{rows.map((row) => {
        const isOpen = expanded.has(row.id)
        const response = responses.get(row.id)
        return <li key={row.id} className="ref-request-row">
          <button type="button" className="ref-row-button" aria-expanded={isOpen} onClick={() => toggle(row.id)}>
            <span className="ref-when">{row.when.charAt(0).toUpperCase() + row.when.slice(1)}</span>
            <span className="ref-row-text">{row.text}</span>
            <span className="ref-stage-word"><span className={`calm-dot ${row.dot}`} aria-hidden="true" />{row.stage}</span>
          </button>
          {isOpen && row.request && <InformationRequestPanel request={row.request} senderName={detail.referral.sender.name} onChanged={onChanged}
            agentItem={detail.agent_items?.[row.request.id]} physician={physician} />}
          {isOpen && response && <div className="ref-reply">
            {response.message && <p>{response.message}</p>}
            <ul>{response.items.map((item) => <li key={item.key}>{itemLabel(item.key, detail, item.label ?? undefined)}: {item.value}{item.observed_date ? ` (${item.observed_date})` : ''}</li>)}</ul>
            <p className="ref-sub">Received {shortDateTimeLabel(response.created_at)} · as sent by the referring office, not verified until someone checks it</p>
          </div>}
        </li>
      })}</ul>}
  </Section>
}

function DocumentsSection({ detail, busy, onUpload, onError }: { detail: ReferralDetail; busy: boolean; onUpload: (file: File) => void; onError: (message: string) => void }) {
  const { referral } = detail
  const canAttach = canUse(detail.allowed_actions, 'upload_document')
  const open = (id: string, page?: number) => void openReferralDocument(id, page).catch((err) => onError(errorText(err, 'Could not open the document.')))
  return <Section id="ref-documents" title="Documents" action={canAttach ? <label className="ref-attach">+ Attach<input type="file" className="sr-only" disabled={busy}
    accept="application/pdf,image/png,image/jpeg,image/tiff,text/plain" onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.target.value = '' }} /></label> : undefined}>
    {referral.documents.length === 0 ? <p className="ref-empty">No documents attached.</p>
      : <ul className="ref-docs">{referral.documents.map((document) => {
        const count = document.page_count ?? 0
        return <li key={document.id}>
          <div className="ref-doc-line">
            <button type="button" className="ref-doc-name" onClick={() => open(document.id)}>{document.filename}</button>
            <span className="ref-sub">{count ? `${count} page${count === 1 ? '' : 's'}` : `${Math.max(1, Math.round(document.size_bytes / 1024))} KB`} · {document.extraction_status === 'extracted' ? 'text read' : 'not read automatically, review it yourself'} · {whenLabel(document.uploaded_at)}</span>
          </div>
          {count > 1 && <div className="ref-doc-pages" aria-label={`Pages of ${document.filename}`}>{Array.from({ length: Math.min(count, 12) }, (_, index) => index + 1).map((page) =>
            <button key={page} type="button" className="ref-page-chip" aria-label={`Open page ${page} of ${document.filename}`} onClick={() => open(document.id, page)}>p.{page}</button>)}
            {count > 12 && <span className="ref-sub">+{count - 12} more in the document</span>}</div>}
        </li>
      })}</ul>}
  </Section>
}

function ContactsSection({ detail, navigate }: { detail: ReferralDetail; navigate: Navigate }) {
  const { referral } = detail
  type Item = { label: string; value: ReactNode }
  const items = ([
    { label: 'Referring clinician', value: <>{referral.sender.name}{referral.sender.practice && <><br />{referral.sender.practice}</>}</> },
    referral.sender.contact && { label: 'Contact', value: referral.sender.contact },
    referral.sender.npi && { label: 'Referring NPI', value: referral.sender.npi },
    referral.patient.phone && { label: 'Patient phone', value: referral.patient.phone },
    referral.patient.insurance && { label: 'Insurance', value: referral.patient.insurance },
    referral.patient.external_id && { label: 'Chart / MRN', value: referral.patient.external_id },
  ] as Array<Item | null | '' | undefined>).filter((item): item is Item => Boolean(item))
  return <Section id="ref-contacts" title="Contacts" sub="As written on the referral.">
    <dl className="ref-facts">{items.map((item) => <div key={item.label}><dt className="calm-label">{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
    <p className="ref-sub ref-entered">{referral.patient_id && <><a href={pilotPaths.patient(referral.patient_id)} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.patient(referral.patient_id ?? '')) }}>Patient record</a></>}</p>
  </Section>
}

function HistorySection({ detail, reader }: { detail: ReferralDetail; reader: Reader }) {
  const [all, setAll] = useState(false)
  const labels = new Map((detail.recommendation?.requirements ?? []).map((item) => [item.key, item.label]))
  const rows = historyRows(detail.history, reader, undefined, (key) => labels.get(key) ?? itemLabel(key, detail))
  const shown = all ? rows : rows.slice(0, HISTORY_VISIBLE)
  // "Show all" whenever there is more than the three rows: more history, or the full audit log behind it.
  const more = rows.length > HISTORY_VISIBLE || detail.history.length > rows.length
  return <Section id="ref-history" title="History" action={more ? <button type="button" className="calm-text-button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : rows.length > HISTORY_VISIBLE ? `Show all ${rows.length}` : 'Show all'}</button> : undefined}>
    {rows.length === 0 ? <p className="ref-empty">Received from {detail.referral.sender.name} · {shortDateTimeLabel(detail.referral.received_at)}</p>
      : <ul className="ref-history">{shown.map((row) => <li key={row.key} className="ref-history-row"><span className="ref-when">{row.when}</span>
        <span className="ref-history-text">{row.sentence} <span className="ref-who">· {row.event.event_type === 'recommendation_changed' ? 'Lamina' : row.who}</span></span></li>)}</ul>}
    {all && <details className="source-record ref-audit"><summary>Full audit log <span>Every recorded event for this referral, newest first</span></summary>
      <ul className="record-rows">{[...detail.history].reverse().map((event, index) => <li key={index}>{shortDateTimeLabel(event.created_at)} · {eventLabel(event)} · by {actorText(event)}</li>)}</ul>
    </details>}
  </Section>
}

/* ------------------------------------------------------------------ pop-ups */

function WhyDialog({ detail, reader, onClose, adjust }: { detail: ReferralDetail; reader: Reader; onClose: () => void; adjust: ReactNode }) {
  const why = whyModel(detail, reader)
  return <Dialog label="How Lamina triaged this" onClose={onClose}>
    <DialogHead title="How Lamina triaged this" onClose={onClose} />
    {!why ? <p className="ref-dialog-text">Lamina hasn’t triaged this referral yet.</p> : <>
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

function SettleDialog({ detail, reader, busy, onClose, onChoose }: { detail: ReferralDetail; reader: Reader; busy: boolean; onClose: () => void; onChoose: (conflict: CorrectionConflict, choice: 'keep_correction' | 'apply_rule') => void }) {
  const first = firstName(detail.referral.patient.name)
  const conflicts = detail.correction_conflicts ?? []
  const title = conflicts.length === 1 ? `Settle the ${fieldWord(conflicts[0].field)} for ${first}` : `Settle ${conflicts.length} things for ${first}`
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
        <p className="ref-dialog-text">Earlier, {corrector} changed {first}’s {field}{correction ? ` from ${valueWord(correction.agent_value)}` : ''} to <strong>{valueWord(conflict.corrected_value)}</strong>.
          Afterwards {ruleBy} updated the {conflict.referral_type} rule (version {conflict.rule_version}), which now says <strong>{valueWord(conflict.rule_value)}</strong>.</p>
        <div className="ref-choices">
          <div className="ref-choice">
            <div className="calm-label">{mine ? 'Your correction' : `${conflict.corrected_by_name ?? 'The'} correction`}</div>
            <div className="ref-choice-value">{capital(valueWord(conflict.corrected_value))}</div>
            <p>Keeps what {mine ? 'you' : corrector} chose for {first}. The correction still applies until someone chooses.</p>
            {canChoose && <button type="button" className="calm-pill primary" disabled={busy} onClick={() => onChoose(conflict, 'keep_correction')}>Keep {valueWord(conflict.corrected_value)}</button>}
          </div>
          <div className="ref-choice">
            <div className="calm-label">{reader.physician && conflict.rule_by_you ? 'Your newer rule' : 'The newer rule'}</div>
            <div className="ref-choice-value">{capital(valueWord(conflict.rule_value))}</div>
            <p>What the {conflict.referral_type} rule says now (version {conflict.rule_version}).</p>
            {canChoose && <button type="button" className="calm-pill" disabled={busy} onClick={() => onChoose(conflict, 'apply_rule')}>Follow the rule</button>}
          </div>
        </div>
        {!canChoose && <p className="ref-sub">{reader.physician ? conflictDecider(conflict) : `Only ${reader.doctor} can settle this.`}</p>}
      </div>
    })}
    <p className="ref-sub ref-dialog-note">This only changes {first}’s referral. The rule stays as it is, and the choice is recorded in the history.</p>
  </Dialog>
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function DialogActions({ children }: { children: ReactNode }) { return <div className="ref-dialog-actions">{children}</div> }

function DecisionDialog({ kind, detail, reader, busy, onClose, onConfirm }: { kind: 'accept' | 'redirect' | 'decline'; detail: ReferralDetail; reader: Reader; busy: boolean; onClose: () => void; onConfirm: (note: string, redirectTo: string) => void }) {
  const [note, setNote] = useState('')
  const [redirectTo, setRedirectTo] = useState('')
  const first = firstName(detail.referral.patient.name)
  const title = kind === 'accept' ? `Accept ${first}’s referral?` : kind === 'redirect' ? `Redirect ${first}’s referral` : `Decline ${first}’s referral`
  const missing = detail.recommendation?.missing_items ?? []
  const conflicts = detail.correction_conflicts ?? []
  const corrections = detail.corrections ?? []
  return <Dialog label={title} onClose={onClose}>
    <DialogHead title={title} onClose={onClose} />
    <p className="ref-dialog-text">Your {kind} signs off this triage{corrections.length ? ', including its corrections' : ''}. There’s no separate approval.{kind !== 'accept' ? ' Lamina doesn’t tell the referring office; you’ll get a draft to send yourself.' : ''}</p>
    {conflicts.length > 0 && <p className="ref-caution">Deciding now uses {reader.physician && conflicts[0].corrected_by_you ? 'your' : `${conflicts[0].corrected_by_name ?? reader.doctor}’s`} correction ({fieldWord(conflicts[0].field)}: {valueWord(conflicts[0].corrected_value)}).</p>}
    {missing.length > 0 && <p className="ref-caution">Still missing: {missing.join(', ')}. Accepting doesn’t request it.</p>}
    {kind === 'redirect' && <label className="ref-field"><span>Redirect to</span><input value={redirectTo} onChange={(event) => setRedirectTo(event.target.value)} placeholder="e.g. Nephrology — Dr. Lee" /></label>}
    <label className="ref-field"><span>{kind === 'accept' ? 'Note (optional)' : 'Reason'}</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy || (kind !== 'accept' && !note.trim()) || (kind === 'redirect' && !redirectTo.trim())} onClick={() => onConfirm(note, redirectTo)}>Confirm {kind}</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function ReadyDialog({ detail, doctor, busy, onClose, onConfirm }: { detail: ReferralDetail; doctor: string; busy: boolean; onClose: () => void; onConfirm: (note: string, confirm?: string[]) => void }) {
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
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy || (open.all.length > 0 && !anyway)} onClick={() => onConfirm(note, open.all.length ? open.all : undefined)}>Mark ready</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function NoteDialog({ title, label, confirm, busy, onClose, onConfirm }: { title: string; label: string; confirm: string; busy: boolean; onClose: () => void; onConfirm: (note: string) => void }) {
  const [note, setNote] = useState('')
  return <Dialog label={title} onClose={onClose}>
    <DialogHead title={title} onClose={onClose} />
    <label className="ref-field"><span>{label}</span><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <DialogActions>
      <button type="button" className="calm-pill primary" disabled={busy} onClick={() => onConfirm(note)}>{confirm}</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </DialogActions>
  </Dialog>
}

function RequestDialog({ detail, again, busy, onClose, onConfirm }: { detail: ReferralDetail; again: boolean; busy: boolean; onClose: () => void; onConfirm: (items: string[], note: string) => void }) {
  const missing = detail.recommendation?.missing_items ?? []
  const [items, setItems] = useState<string[]>(missing)
  const [note, setNote] = useState('')
  const title = again ? 'Ask again' : 'Prepare a request'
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
    <p className="ref-dialog-text">Submitted as “{detail.referral.submitted_referral_type ?? detail.referral.referral_type}”. The original wording is kept.{suggestions.length ? ` Shares words with: ${suggestions.join(', ')}.` : ''}</p>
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
