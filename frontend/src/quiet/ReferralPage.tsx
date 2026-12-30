import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  getReferral, markReferralSeen, uploadReferralDocument, type PilotStatus, type ReferralDetail, type TriageChange,
} from '../pilotApi.ts'
import {
  actorText, canUse, changeText, eventLabel, isClosed, itemLabel, physicianLabel, pilotPaths, shortDoctor,
} from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { PageError, PageLoading } from '../pilotUi.tsx'
import { AskScopeFor } from './AskLamina.tsx'
import { getPanelOpen, subscribePanelOpen } from './askState.ts'
import { shortDateTimeLabel, whenLabel } from './dates.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { NextStepTray, useNextStep } from './NextStep.tsx'
import { PacketViewer, type PacketTarget } from './PacketViewer.tsx'
import { HelpTip } from './parts.tsx'
import { errorText, InformationRequestPanel, RequirementRow } from './referralParts.tsx'
import {
  checklistRows, currentSection, documentLine, firstName, headerLine, HISTORY_VISIBLE, historyRows, packetGroups, packetNote, practiceToday,
  receivedDetail, REFERRAL_SECTIONS, referrerQuestion, requestRows, urgencyText, type PacketFact, type Reader,
} from './referralView.ts'
import { usePhone, useSlot } from './slots.ts'
import { patientName } from './names.ts'

type Navigate = (path: string) => void

/** How far below the top of the scroll area a section counts as the one being read. */
const SPY_OFFSET = 120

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
 * "On this page" (v3 mockup 1): a sticky list on the left, a dot on the section being read, updated
 * as the page scrolls. Below 1080 px it becomes a row above the sections.
 */
function OnThisPage() {
  const [current, setCurrent] = useState<string>(REFERRAL_SECTIONS[0].id)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>('.calm-scroll')
    if (!scroller) return undefined
    let frame = 0
    const measure = () => {
      frame = 0
      const top = scroller.getBoundingClientRect().top
      const tops = REFERRAL_SECTIONS.flatMap(({ id }) => {
        const node = document.getElementById(id)
        return node ? [{ id, top: node.getBoundingClientRect().top - top }] : []
      })
      const next = currentSection(tops, SPY_OFFSET, scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2)
      if (next) setCurrent(next)
    }
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(measure) }
    measure()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => { scroller.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (frame) window.cancelAnimationFrame(frame) }
  }, [])
  return <nav className="ref-onpage" aria-label="On this page" ref={ref}>
    <div className="calm-field ref-onpage-label">On this page</div>
    {REFERRAL_SECTIONS.map((section) => <a key={section.id} href={`#${section.id}`} aria-current={current === section.id ? 'true' : undefined}
      className={current === section.id ? 'on' : ''} onClick={(event) => { event.preventDefault(); setCurrent(section.id); jumpTo(section.id) }}>
      <span className="ref-onpage-dot" aria-hidden="true" />{section.label}</a>)}
  </nav>
}

/**
 * The referral page (v3 mockup 1): the header (name, one line), then three columns -- "On this page"
 * (170 px, sticky), the sections (up to 640 px: Reason, Clinical summary, Checklist, Requests,
 * Documents, Contacts, History; the same order for every role) and ONE compact Next step card on the
 * right (300 px, sticky). Corrections, conflicts and reasoning open as pop-ups. With the conversation
 * open the card leaves the page: the panel shows a "Next step" tray above its input (one line, or the
 * same card), which remembers its state while the panel stays open. Phones: the card sits above the
 * sections; once it scrolls away a "Next step" chip on the left of the ask bar opens it as a bottom
 * sheet. Lamina is not an EHR: this page holds context for this referral only.
 */
export function ReferralPage({ id, status, navigate }: { id: string; status: PilotStatus; navigate: Navigate }) {
  const [detail, setDetail] = useState<ReferralDetail | null>(null)
  const [loadError, setLoadError] = useState('')
  const [openRequest, setOpenRequest] = useState<string | null>(null)
  const panelOpen = useSyncExternalStore(subscribePanelOpen, getPanelOpen, getPanelOpen)
  const phone = usePhone()
  const traySlot = useSlot('panel-tray')
  const chipSlot = useSlot('askbar-lead')
  const nextRef = useRef<HTMLElement>(null)
  const [nextInView, setNextInView] = useState(true)
  const [trayOpen, setTrayOpen] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [packet, setPacket] = useState<PacketTarget | null>(null)
  // The tray remembers its state while the panel stays open; closing the panel resets it.
  useEffect(() => { if (!panelOpen) setTrayOpen(false) }, [panelOpen])
  // "Changed since you last looked" is taken from the FIRST load of this visit, then the visit is recorded.
  const seen = useRef('')
  const [visitChanges, setVisitChanges] = useState<TriageChange[]>([])
  const load = useCallback(() => getReferral(id).then((next) => {
    setDetail(next); setLoadError('')
    if (seen.current !== id) {
      seen.current = id
      setVisitChanges(next.changes_since_seen ?? [])
      void markReferralSeen(id).catch(() => undefined)
    }
  }).catch((err) => setLoadError(errorText(err, 'Could not load this referral'))), [id])
  useEffect(() => { void load() }, [load])
  useOnPilotDataChange(() => void load())
  // Phones: the "Next step" chip shows once the card has scrolled out of view.
  useEffect(() => {
    const node = nextRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => setNextInView(entry.isIntersecting), { root: node.closest('.calm-scroll'), threshold: 0.05 })
    observer.observe(node)
    return () => observer.disconnect()
  }, [detail !== null, panelOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  const requestsOf = (current: ReferralDetail | null) => (current?.information_requests ?? []).filter((request) => request.status !== 'cancelled')
  const openOnPage = (action: 'open_reply' | 'open_request' | 'check_records' | 'attach') => {
    if (!detail) return
    setSheet(false)
    if (action === 'attach') {
      window.setTimeout(() => { jumpTo('ref-documents'); document.querySelector<HTMLInputElement>('#ref-documents .ref-attach input')?.click() }, 30)
      return
    }
    if (action === 'check_records') { if (detail.referral.patient_id) navigate(pilotPaths.patient(detail.referral.patient_id)); return }
    if (action === 'open_reply') {
      const reply = [...(detail.sender_responses ?? [])].pop()
      setOpenRequest(reply ? reply.id : null)
    } else {
      const requests = requestsOf(detail)
      const target = requests.find((request) => request.status === 'draft') ?? requests.find((request) => ['sent', 'approved', 'partially_resolved'].includes(request.status))
      setOpenRequest(target?.id ?? null)
    }
    window.setTimeout(() => jumpTo('ref-requests'), 30)
  }
  const kit = useNextStep({ detail, status, navigate, onDetail: setDetail, reload: load, onPageAction: openOnPage })
  // Opened from Home's pop-up ("Open the reply" / "Open the request"): show it once the page has loaded.
  const opened = useRef(false)
  useEffect(() => {
    if (!detail || opened.current) return
    const want = new URLSearchParams(window.location.search).get('open')
    if (want === 'reply' || want === 'request' || want === 'attach') { opened.current = true; openOnPage(want === 'reply' ? 'open_reply' : want === 'attach' ? 'attach' : 'open_request') }
  }, [detail]) // eslint-disable-line react-hooks/exhaustive-deps

  const back = <a className="ref-back" href={pilotPaths.patients} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.patients) }}>← Patients</a>
  if (loadError && !detail) return <main className="ref-page">{back}<PageError title="Couldn’t open this referral" detail={loadError} onRetry={() => { setLoadError(''); void load() }}>
    <button className="calm-pill" onClick={() => navigate(pilotPaths.patients)}>Back to patients</button></PageError></main>
  if (!detail || !kit.model) return <main className="ref-page">{back}<PageLoading label="Opening referral…" /></main>

  const { referral } = detail
  const physician = status.role === 'physician'
  const doctor = physician ? physicianLabel(detail.physician_name ?? status.physician_name) : shortDoctor(detail.physician_name ?? status.physician_name)
  const reader: Reader = { physician, doctor }
  const first = firstName(referral.patient.name)
  const model = kit.model
  const closed = isClosed(referral.status)
  const requests = requestsOf(detail)
  const error = kit.error || loadError

  // Quiet context lines under the header (moved out of the card): what changed since you looked, the hand-off, what's still open.
  const notes: ReactNode[] = []
  if (!closed && visitChanges.length > 0) notes.push(<p key="changes" className="pilot-change-note ref-note" role="status">Changed since you last looked: {visitChanges.map(changeText).join('; ')}</p>)
  const handoff = referral.handoff
  if (!closed && handoff) {
    const event = [...detail.history].reverse().find((item) => item.event_type === 'referral_marked_ready' || item.event_type === 'referral_escalated')
    notes.push(<p key="handoff" className="ref-note">{handoff.kind === 'ready' ? `Marked ready for ${doctor}` : `Flagged for ${doctor}`} by {event ? actorText(event) : 'a practice member'} · {whenLabel(handoff.at)}{handoff.note ? ` — “${handoff.note}”` : ''}</p>)
  } else if (!closed && referral.escalated_at) {
    notes.push(<p key="flag" className="ref-note">Flagged for {doctor}{referral.escalation_note ? ` — “${referral.escalation_note}”` : ''}</p>)
  }
  // "Still open" unless the card's own line already names what is missing (said once).
  if (!closed && detail.standing?.still_open && !/still missing|^Missing:/.test(model.line ?? '')) notes.push(<p key="open" className="pilot-still-open ref-note">{detail.standing.still_open}</p>)

  const inTray = panelOpen
  const chip = phone && !panelOpen && !nextInView && chipSlot
    ? createPortal(<button type="button" className="ns-chip" aria-haspopup="dialog" onClick={() => setSheet(true)}>
      <span className={`calm-dot ${model.dot}`} aria-hidden="true" />Next step</button>, chipSlot) : null

  return <main className={`ref-page ${inTray ? 'chat-open' : ''}`}>
    {back}
    <header className="ref-head calm-in">
      <h1 className="calm-h1">{patientName(referral.patient.name)}</h1>
      <p className="ref-identity">{headerLine(detail, practiceToday())}</p>
      {notes.length > 0 && <div className="ref-notes">{notes}</div>}
    </header>
    <AskScopeFor page="referral" placeholder={`Ask about ${first}…`}
      subject={{ referralId: referral.id, patientName: patientName(referral.patient.name), referralType: referral.referral_type }}
      chips={closed ? ['Summarize what happened.', 'Why this recommendation?']
        : (requests.length === 0 && (detail.recommendation?.missing_items.length ?? 0) > 0) ? ['What’s missing for this referral?', 'Why this recommendation?', 'Prepare a request for the missing information.']
        : ['Why this recommendation?', 'Summarize what happened.', 'What’s missing for this referral?']} />
    {error && <p className="quiet-state error ref-banner" role="alert">{error}</p>}
    {kit.notice && <p className="ref-banner ref-notice" role="status">{kit.notice}</p>}

    <div className="ref-layout">
      {/* First in reading order; on the right on wide screens (CSS order). The card leaves the page
          while the chat is open (it is in the panel's tray instead). */}
      {!inTray && <aside className="ref-next" aria-label="Next step" ref={nextRef}>{kit.card('page')}</aside>}
      <OnThisPage />
      <div className="ref-sections">
        <ReasonSection detail={detail} />
        <ClinicalSection detail={detail} onOpen={setPacket} />
        <ChecklistSection detail={detail} reader={reader} navigate={navigate} onDetail={setDetail} />
        <RequestsSection detail={detail} physician={physician} openId={openRequest} onToggle={setOpenRequest} onChanged={() => void load()} />
        <DocumentsSection detail={detail} busy={kit.busy} onUpload={(file) => void kit.act(() => uploadReferralDocument(referral.id, file), 'Document attached.')} onOpen={setPacket} />
        <ContactsSection detail={detail} navigate={navigate} />
        <HistorySection detail={detail} reader={reader} />
      </div>
    </div>
    {inTray && traySlot && createPortal(<NextStepTray model={model} open={trayOpen} onToggle={() => setTrayOpen((value) => !value)}>
      {kit.card('tray')}</NextStepTray>, traySlot)}
    {chip}
    {sheet && kit.dialog === null && <Dialog label={`Next step for ${first}`} onClose={() => setSheet(false)}>
      <DialogHead title={`Next step for ${first}`} onClose={() => setSheet(false)} />
      {kit.card('sheet', 'h3', () => setSheet(false))}
    </Dialog>}
    {kit.dialogs}
    {packet && <PacketViewer detail={detail} target={packet} onClose={() => setPacket(null)} />}
  </main>
}

/* ------------------------------------------------------------------ sections */

/** A section: its heading, the "?" with what the section is (v3: no subtitles), and an optional action on the right. */
function Section({ id, title, help, action, children }: { id: string; title: string; help?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="ref-section" id={id} aria-labelledby={`${id}-h`}>
    <div className="ref-section-head"><h2 id={`${id}-h`} tabIndex={-1}>{title}</h2>{help && <HelpTip text={help} label={`About ${title.toLowerCase()}: ${help}`} />}
      <span className="ref-section-rule" aria-hidden="true" />{action}</div>
    {children}
  </section>
}

function ReasonSection({ detail }: { detail: ReferralDetail }) {
  const { referral } = detail
  const question = referrerQuestion(detail.packet?.facts ?? [])
  return <Section id="ref-reason" title="Reason for referral">
    <p className="ref-reason">{referral.reason}</p>
    {question && <p className="ref-quote">Referrer’s note: {question.text}</p>}
    {referral.submitted_referral_type && referral.submitted_referral_type !== referral.referral_type && <p className="ref-sub">Submitted as “{referral.submitted_referral_type}” · {referral.referral_type} in your practice’s types</p>}
    {referral.clinical_context && <p className="ref-context"><span className="calm-field">Clinical context, as entered</span>{referral.clinical_context}</p>}
    <dl className="ref-facts ref-panel">
      <div><dt className="calm-field">Urgency</dt><dd>{urgencyText(referral.sender_priority)}</dd></div>
      <div><dt className="calm-field">Received</dt><dd>{receivedDetail(detail)}</dd></div>
      <div><dt className="calm-field">Referral type</dt><dd>{referral.referral_type}</dd></div>
    </dl>
  </Section>
}

export const CLINICAL_HELP = 'Pulled from the referral packet. Context for this referral, not a chart: check your EHR before acting. Select a line to see it in the packet.'

function ClinicalSection({ detail, onOpen }: { detail: ReferralDetail; onOpen: (target: PacketTarget) => void }) {
  const packet = detail.packet ?? { status: 'no_documents' as const, facts: [] }
  const groups = packetGroups(packet.facts as PacketFact[])
  const toDocuments = <a href="#ref-documents" onClick={(event) => { event.preventDefault(); jumpTo('ref-documents') }}>Documents</a>
  const first = detail.referral.documents[0]
  return <Section id="ref-clinical" title="Clinical summary" help={CLINICAL_HELP}>
    {groups.length === 0 ? <p className="ref-empty">Not extracted yet{packet.status === 'not_extracted' ? ': the packet’s text couldn’t be read automatically. Open it under ' : packet.status === 'no_documents' ? ': no referral packet is attached. Attach one under ' : ': nothing under history, medications, results or allergies. See '}{toDocuments}.</p>
      : <dl className="ref-summary">{groups.map((group) => <div className="ref-group" key={group.label}>
        <dt className="calm-field">{group.label}</dt>
        <dd><ul className="ref-lines">{group.facts.map((fact, index) => <li key={`${fact.document_id}-${fact.page}-${index}`}>
          <button type="button" className="ref-fact" aria-label={`${fact.text}. Show page ${fact.page} of ${fact.filename}`}
            onClick={() => onOpen({ documentId: fact.document_id, page: fact.page, line: fact.line, fact: fact.text })}>{fact.text}</button>
        </li>)}</ul></dd>
      </div>)}</dl>}
    {first && <p className="ref-packet-line">{packetNote(detail)}{' '}
      <button type="button" className="calm-inline-link" onClick={() => onOpen({ documentId: first.id })}>View packet</button></p>}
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
  return <Section id="ref-checklist" title="Checklist" help={`What ${reader.physician ? 'you need' : `${reader.doctor} needs`} in the packet before deciding, from the ${lower} rule.`}>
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
  return <Section id="ref-requests" title="Requests" help="What was asked of the referring office, and what came back.">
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

function DocumentsSection({ detail, busy, onUpload, onOpen }: { detail: ReferralDetail; busy: boolean; onUpload: (file: File) => void; onOpen: (target: PacketTarget) => void }) {
  const { referral } = detail
  const canAttach = canUse(detail.allowed_actions, 'upload_document')
  return <Section id="ref-documents" title="Documents" action={canAttach ? <label className="ref-attach">+ Attach<input type="file" className="sr-only" disabled={busy}
    accept="application/pdf,image/png,image/jpeg,image/tiff,text/plain" onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.target.value = '' }} /></label> : undefined}>
    {referral.documents.length === 0 ? <p className="ref-empty">No documents attached.</p>
      : <ul className="ref-docs">{referral.documents.map((document) => <li key={document.id}>
        {/* v3: one row per document -- icon, name, pages · channel · date, View -- opening the packet pop-up. */}
        <button type="button" className="ref-doc-row" onClick={() => onOpen({ documentId: document.id })} aria-label={`View ${document.filename}`}>
          <span className="ref-doc-icon" aria-hidden="true" />
          <span className="ref-doc-text"><span className="ref-doc-name">{document.filename}</span><span className="ref-doc-meta">{documentLine(document, detail)}</span></span>
          <span className="ref-doc-view">View</span>
        </button>
      </li>)}</ul>}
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
  return <Section id="ref-contacts" title="Contacts" help="As written on the referral.">
    <dl className="ref-facts">{items.map((item) => <div key={item.label}><dt className="calm-field">{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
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
