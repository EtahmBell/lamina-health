import { useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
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
import { timeStamp } from './dates.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { NextStepTray, useNextStep } from './NextStep.tsx'
import { PacketViewer, type PacketTarget } from './PacketViewer.tsx'
import { HelpTip } from './parts.tsx'
import { errorText, InformationRequestPanel, RequirementRow } from './referralParts.tsx'
import {
  checklistCount, checklistLine, checklistRows, currentSection, documentLine, firstName, headerLine, HISTORY_VISIBLE, historyRows, practiceToday,
  receivedChip, receivedTip, REFERRAL_SECTIONS, referrerNote, requestRows, statusPill, summaryRows, urgencyChip, type PacketFact, type Reader, type SummaryRow,
} from './referralView.ts'
import { usePhone, useSlot } from './slots.ts'
import { agentLine, visitChip, type VisitChip } from './visit.ts'
import { DemoShellContext } from '../demoContext.ts'
import { notifyPilotDataChanged } from '../pilotSync.ts'
import { patientName } from './names.ts'

type Navigate = (path: string) => void

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
/** How long the "you are here" tint stays after a jump (the CSS fade is 1.4 s; reduced motion: an outline for 1.2 s). */
const FLASH_MS = 1500
const HOLD_MS = 1200
/**
 * Scroll a section to the middle of the page column, briefly tint it so the eye finds it, and move
 * focus to it (tabindex=-1, without a second scroll). Reduced motion: an instant jump and an outline.
 */
export function jumpTo(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  const reduce = reducedMotion()
  target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
  target.classList.remove('ref-flash')
  void target.offsetWidth
  target.classList.add('ref-flash')
  window.setTimeout(() => target.classList.remove('ref-flash'), FLASH_MS)
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  target.focus({ preventScroll: true })
}

/**
 * "On this page" (board 46): a sticky list in the left margin. The section being read is dark with a 1px
 * line on its left, following the scroll (IntersectionObserver on a line 15% from the top); at the
 * bottom of the page the last section. Hidden under about 1180 px (the decision moves into the body).
 */
function OnThisPage() {
  const [current, setCurrent] = useState<string>(REFERRAL_SECTIONS[0].id)
  const ref = useRef<HTMLElement>(null)
  // A click marks its section at once and holds it while the smooth scroll lands (a centred short
  // section sits below the reading band, so the observer alone would mark the one above it).
  const held = useRef(0)
  useEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>('.calm-scroll')
    if (!scroller || typeof IntersectionObserver === 'undefined') return undefined
    const pick = () => {
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
      const top = scroller.getBoundingClientRect().top
      const tops = REFERRAL_SECTIONS.flatMap(({ id }) => {
        const node = document.getElementById(id)
        return node ? [{ id, top: node.getBoundingClientRect().top - top }] : []
      })
      // The section being read: the last one whose heading has passed the top 15% of the column.
      const next = atBottom ? tops[tops.length - 1]?.id : currentSection(tops, scroller.clientHeight * 0.15, false)
      if (next && Date.now() > held.current) setCurrent(next)
    }
    // A section crossing the reading line (15% from the top) is the moment to look again.
    const observer = new IntersectionObserver(() => pick(), { root: scroller, rootMargin: '0px 0px -85% 0px' })
    for (const { id } of REFERRAL_SECTIONS) { const node = document.getElementById(id); if (node) observer.observe(node) }
    const onScroll = () => { if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) pick() }
    // The reader scrolling by hand releases a held click.
    const release = () => { held.current = 0 }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    scroller.addEventListener('wheel', release, { passive: true })
    scroller.addEventListener('touchmove', release, { passive: true })
    return () => { observer.disconnect(); scroller.removeEventListener('scroll', onScroll); scroller.removeEventListener('wheel', release); scroller.removeEventListener('touchmove', release) }
  }, [])
  return <nav className="ref-onpage" aria-label="On this page" ref={ref}>
    <div className="qs-label ref-onpage-label">On this page</div>
    {REFERRAL_SECTIONS.map((section) => <a key={section.id} href={`#${section.id}`} aria-current={current === section.id ? 'true' : undefined}
      className={current === section.id ? 'on' : ''} onClick={(event) => { event.preventDefault(); held.current = Date.now() + HOLD_MS; setCurrent(section.id); jumpTo(section.id) }}>{section.label}</a>)}
  </nav>
}

/**
 * The left column from 1180 px of page: ONE sticky block (top 24 px) -- "← Patients", the patient's name
 * (only once the title has scrolled out of view: it fades in over about 200 ms, instantly with reduced
 * motion; Row title style; not a link, no tab stop), then "On this page", all at the same x. Under 1180 px
 * it isn't shown: the back link sits in the margin (or above the title) as before.
 */
function Rail({ name, back, titleRef }: { name: string; back: ReactNode; titleRef: React.RefObject<HTMLHeadingElement | null> }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const title = titleRef.current
    if (!title || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => setShown(!entry.isIntersecting), { root: title.closest('.calm-scroll'), threshold: 0 })
    observer.observe(title)
    return () => observer.disconnect()
  }, [titleRef])
  return <div className="ref-rail">
    <div className="ref-rail-block">
      {back}
      <p className={`ref-rail-name ${shown ? 'shown' : ''}`} aria-hidden="true" data-shown={shown ? 'true' : 'false'}>{name}</p>
      <OnThisPage />
    </div>
  </div>
}

/**
 * The referral page (board 46, docs/QUIET_STYLE.md): the 600 px page-frame column at Home's x and title
 * height, "← Patients" in the left margin; "On this page" (sticky, left margin) and the light decision
 * column (240 px, sticky, right) both start level with the reason. The sections: Reason, Clinical
 * summary, Checklist, Requests, Documents, Contacts, History, the same order for every role. Under about
 * 1180 px of page (a narrow window, or the conversation panel open) "On this page" hides and the
 * decision moves into the body under the header. With the conversation open the decision leaves the
 * page: the panel shows a "Next step" tray above its input, which remembers its state while the panel
 * stays open. Phones: once the decision scrolls away a "Next step" chip by the ask bar opens it as a
 * bottom sheet. Corrections, conflicts and reasoning open as pop-ups. Lamina is not an EHR: this page
 * holds context for this referral only.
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

  const titleRef = useRef<HTMLHeadingElement>(null)
  const backLink = (className: string) => <a className={className} href={pilotPaths.patients} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.patients) }}>← Patients</a>
  const back = backLink('ref-back')
  const frame = (body: ReactNode, title: ReactNode = '') => <div className="ref-quiet">
    <div className="calm-page page-frame ref-frame">
      <main className="page-frame-main ref-main" aria-label="Referral">{back}{title && <div className="page-frame-head"><h1 className="page-frame-title">{title}</h1></div>}{body}</main>
    </div>
  </div>
  if (loadError && !detail) return frame(<PageError title="Couldn’t open this referral" detail={loadError} onRetry={() => { setLoadError(''); void load() }}>
    <button className="calm-pill" onClick={() => navigate(pilotPaths.patients)}>Back to patients</button></PageError>)
  if (!detail || !kit.model) return frame(<PageLoading label="Opening referral…" />)

  const { referral } = detail
  const physician = status.role === 'physician'
  const doctor = physician ? physicianLabel(detail.physician_name ?? status.physician_name) : shortDoctor(detail.physician_name ?? status.physician_name)
  const reader: Reader = { physician, doctor }
  const first = firstName(referral.patient.name)
  const model = kit.model
  const closed = isClosed(referral.status)
  const requests = requestsOf(detail)
  const error = kit.error || loadError
  const pill = statusPill(detail, reader)

  // Quiet Small lines under the header: what changed since you looked, and what's still open.
  const notes: ReactNode[] = []
  if (!closed && visitChanges.length > 0) notes.push(<p key="changes" className="qs-small pilot-change-note ref-note" role="status">Changed since you last looked: {visitChanges.map(changeText).join('; ')}</p>)
  // "Still open" unless the decision's own line already names what is missing (said once).
  if (!closed && detail.standing?.still_open && !/still missing|^Missing:/.test(model.line ?? '')) notes.push(<p key="open" className="qs-small pilot-still-open ref-note">{detail.standing.still_open}</p>)

  const inTray = panelOpen
  const chip = phone && !panelOpen && !nextInView && chipSlot
    ? createPortal(<button type="button" className="ns-chip" aria-haspopup="dialog" onClick={() => setSheet(true)}>
      <span className={`calm-dot ${model.dot}`} aria-hidden="true" />Next step</button>, chipSlot) : null

  return <div className={`ref-quiet ${inTray ? 'chat-open' : ''}`}>
    <div className="calm-page page-frame ref-frame">
      <main className="page-frame-main ref-main" aria-label={`Referral for ${patientName(referral.patient.name)}`}>
        {back}
        <Rail name={patientName(referral.patient.name)} back={backLink('ref-back ref-rail-back')} titleRef={titleRef} />
        <header className="ref-head">
          <div className="page-frame-head"><h1 className="page-frame-title" ref={titleRef}>{patientName(referral.patient.name)}</h1></div>
          <p className="qs-small page-frame-sub ref-identity">{headerLine(detail, practiceToday())}</p>
          {pill && <p className="qs-pill ref-pill"><span className="qs-pill-dot" aria-hidden="true" />
            <span>{pill.text}{pill.note && <> · <NoteTip note={pill.note} /></>}</span></p>}
          {notes.length > 0 && <div className="ref-notes">{notes}</div>}
        </header>
        <AskScopeFor page="referral" placeholder={`Ask about ${first}…`}
          subject={{ referralId: referral.id, patientName: patientName(referral.patient.name), referralType: referral.referral_type }}
          chips={closed ? ['Summarize what happened.', 'Why this recommendation?']
            : (requests.length === 0 && (detail.recommendation?.missing_items.length ?? 0) > 0) ? ['What’s missing for this referral?', 'Why this recommendation?', 'Prepare a request for the missing information.']
            : ['Why this recommendation?', 'Summarize what happened.', 'What’s missing for this referral?']} />
        {error && <p className="qs-small qs-error ref-banner" role="alert">{error}</p>}
        {kit.notice && <p className="qs-small ref-banner ref-notice" role="status">{kit.notice}</p>}

        <div className="ref-layout">
          {/* First in reading order: the decision. In the right margin on wide screens; under the header below
              about 1180 px. It leaves the page while the chat is open (it is the panel's tray instead). */}
          {!inTray && <aside className="ref-next" aria-label="Next step" ref={nextRef}>{kit.card('page')}</aside>}
          <div className="ref-sections">
            <ReasonSection detail={detail} reader={reader} onSchedule={() => kit.onAction('schedule')} onReload={() => void load()} />
            <ClinicalSection detail={detail} onOpen={setPacket} />
            <ChecklistSection detail={detail} reader={reader} navigate={navigate} onDetail={setDetail} />
            <RequestsSection detail={detail} reader={reader} openId={openRequest} onToggle={setOpenRequest} onChanged={() => void load()}
              onAsk={canUse(detail.allowed_actions, 'request_information') && !closed ? () => kit.onAction('request') : undefined} />
            <DocumentsSection detail={detail} busy={kit.busy} onUpload={(file) => void kit.act(() => uploadReferralDocument(referral.id, file), 'Document attached.')} onOpen={setPacket} />
            <ContactsSection detail={detail} navigate={navigate} />
            <HistorySection detail={detail} reader={reader} />
          </div>
        </div>
      </main>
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
  </div>
}

/** "see note": the hand-off note on hover or focus (and a tap), never a permanent line. */
function NoteTip({ note }: { note: string }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return <span className="qs-tip-host ref-note-tip">
    <button type="button" className="ref-note-link" aria-describedby={id} aria-expanded={open} onClick={() => setOpen(!open)} onBlur={() => setOpen(false)}>see note</button>
    <span role="tooltip" id={id} className={`qs-tip ${open ? 'open' : ''}`}>“{note}”</span>
  </span>
}

/* ------------------------------------------------------------------ sections */

/** A section: its Label, an optional "?" beside it and an action on the right of the label line, then the content. */
function Section({ id, title, help, action, children }: { id: string; title: string; help?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="ref-section" id={id} aria-labelledby={`${id}-h`} tabIndex={-1}>
    <div className="qs-head ref-section-head">
      <span className="ref-section-title"><h2 id={`${id}-h`} className="qs-label">{title}</h2>{help && <HelpTip text={help} label={`About ${title.replace(/ ·.*$/, '').toLowerCase()}: ${help}`} />}</span>
      {action}
    </div>
    {children}
  </section>
}

/** One row of the shared two-column table (Clinical summary, Contacts, History): Small grey label, Body value. */
function TableRow({ label, className = '', children }: { label: ReactNode; className?: string; children: ReactNode }) {
  return <div className={`ref-table-row ${className}`.trim()}><dt className="qs-small">{label}</dt><dd className="qs-body">{children}</dd></div>
}

function FactChip({ label, tone, text, tip, dot = false }: { label: string; tone: string; text: string; tip?: string; dot?: boolean }) {
  const id = useId()
  return <div className={`ref-fact-pair ref-fact-${tone === 'type' ? 'type' : 'chip'}`}>
    <dt className="qs-small">{label}</dt>
    <dd>{tip ? <span className="qs-tip-host"><span className={`ref-chip ${tone}`} tabIndex={0} aria-describedby={id}>{dot && <span className="ref-chip-dot" aria-hidden="true" />}{text}</span>
      <span role="tooltip" id={id} className="qs-tip">{tip}</span></span>
      : <span className={`ref-chip ${tone}`} title={tone === 'type' ? text : undefined}>{text}</span>}</dd>
  </div>
}

/** The Visit fact: "Not set" (plain grey), the physician's "Schedule" button, "Requested …" (hollow dot) or the booked time. */
function VisitFact({ chip, onSchedule }: { chip: VisitChip; onSchedule: () => void }) {
  if (chip.kind === 'schedule') {
    return <div className="ref-fact-pair"><dt className="qs-small">Visit</dt>
      <dd><button type="button" className="qs-button ref-chip-button" onClick={onSchedule}>Schedule</button></dd></div>
  }
  if (chip.kind === 'unset') return <PlainTip label="Visit" text={chip.text} tip={chip.tip} />
  return <FactChip label="Visit" tone={chip.kind === 'requested' ? 'visit-requested' : 'visit-confirmed'} text={chip.text} tip={chip.tip}
    dot={chip.kind === 'requested'} />
}

function PlainTip({ label, text, tip }: { label: string; text: string; tip: string }) {
  const id = useId()
  return <div className="ref-fact-pair"><dt className="qs-small">{label}</dt>
    <dd><span className="qs-tip-host"><span className="qs-small ref-chip-plain" tabIndex={0} aria-describedby={id}>{text}</span>
      <span role="tooltip" id={id} className="qs-tip">{tip}</span></span></dd></div>
}

function ReasonSection({ detail, reader, onSchedule, onReload }: { detail: ReferralDetail; reader: Reader; onSchedule: () => void; onReload: () => void }) {
  const { referral } = detail
  const note = referrerNote(detail)
  const urgency = urgencyChip(detail)
  const tail = agentLine(detail, reader)
  const visit = visitChip(detail, reader)
  const demo = useContext(DemoShellContext)
  return <section className="ref-section ref-reason-section" id="ref-reason" aria-labelledby="ref-reason-h" tabIndex={-1}>
    <h2 id="ref-reason-h" className="sr-only">Reason for referral</h2>
    {/* The page's one Lead. */}
    <p className="qs-lead ref-reason">{referral.reason}{tail && <> <span className="ref-agent-line">{tail}</span></>}</p>
    {note && <p className="qs-body ref-quote">Referrer’s note: {note}</p>}
    {referral.submitted_referral_type && referral.submitted_referral_type !== referral.referral_type && <p className="qs-small ref-sub">Submitted as “{referral.submitted_referral_type}” · {referral.referral_type} in your practice’s types</p>}
    <dl className="ref-facts">
      <FactChip label="Urgency" tone={urgency.tone} text={urgency.text} tip={urgency.tip} />
      <FactChip label="Type" tone="type" text={referral.referral_type} />
      <FactChip label="Received" tone="received" text={receivedChip(detail)} tip={receivedTip(detail) || undefined} />
      {visit && <VisitFact chip={visit} onSchedule={onSchedule} />}
    </dl>
    {/* DEV ONLY: a production build has no confirmVisitNow (import.meta.env.DEV), so this never shows there. */}
    {import.meta.env.DEV && demo?.confirmVisitNow && detail.visit?.status === 'requested' && <p className="qs-small ref-dev">
      <button type="button" className="qs-link plain" onClick={() => void demo.confirmVisitNow!(referral.id).then(() => { onReload(); notifyPilotDataChanged() })}>
        Dev: confirm as {demo.staffLabel} now</button></p>}
  </section>
}

export const CLINICAL_HELP = 'Pulled from the referral packet. Context for this referral, not a chart: check your EHR before acting. Select a line to see it in the packet.'

function SummaryLine({ row, onOpen }: { row: SummaryRow; onOpen: (target: PacketTarget) => void }) {
  const fact = row.fact
  return <TableRow label={row.label}>
    {fact ? <button type="button" className="ref-fact" aria-label={`${row.label}: ${row.value}. Show page ${fact.page} of ${fact.filename}`}
      onClick={() => onOpen({ documentId: fact.document_id, page: fact.page, line: fact.line, fact: fact.text })}>{row.value}</button> : row.value}
    {row.date && <span className="qs-small"> · {row.date}</span>}
  </TableRow>
}

function ClinicalSection({ detail, onOpen }: { detail: ReferralDetail; onOpen: (target: PacketTarget) => void }) {
  const [all, setAll] = useState(false)
  const packet = detail.packet ?? { status: 'no_documents' as const, facts: [] }
  const { top, rest } = summaryRows(packet.facts as PacketFact[], detail.recommendation?.requirements ?? [])
  const context = detail.referral.clinical_context?.trim()
  const more = rest.length + (context ? 1 : 0)
  const toDocuments = <a className="qs-link" href="#ref-documents" onClick={(event) => { event.preventDefault(); jumpTo('ref-documents') }}>Documents</a>
  const first = detail.referral.documents[0]
  return <Section id="ref-clinical" title="Clinical summary" help={CLINICAL_HELP}
    action={first ? <button type="button" className="qs-link plain" onClick={() => onOpen({ documentId: first.id })}>View packet</button> : undefined}>
    {top.length === 0 && <p className="qs-small ref-empty">Not extracted yet{packet.status === 'not_extracted' ? ': the packet’s text couldn’t be read automatically. Open it under ' : packet.status === 'no_documents' ? ': no referral packet is attached. Attach one under ' : ': nothing under history, medications, results or allergies. See '}{toDocuments}.</p>}
    {(top.length > 0 || (context && top.length === 0)) && <dl className="ref-table">
      {top.map((row) => <SummaryLine key={row.key} row={row} onOpen={onOpen} />)}
      {top.length === 0 && context && <TableRow label="As entered"><span className="ref-context">{context}</span></TableRow>}
      {all && rest.map((row) => <SummaryLine key={row.key} row={row} onOpen={onOpen} />)}
      {all && context && top.length > 0 && <TableRow label="As entered"><span className="ref-context">{context}</span></TableRow>}
    </dl>}
    {top.length > 0 && more > 0 && <button type="button" className="qs-link ref-more-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all labs (${more} more)`}</button>}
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
  const count = checklistCount(rows)
  const today = practiceToday()
  const title = rows.length && count.total ? `Checklist · ${count.done} of ${count.total} in` : 'Checklist'
  const help = `What ${reader.physician ? 'your' : `${reader.doctor}’s`} rule for ${lower} asks for in the packet before deciding${rule ? ` (version ${rule.rule_version})` : ''}. Each item shows who sent and verified it.`
  return <Section id="ref-checklist" title={title} help={help}>
    {!detail.recommendation ? <p className="qs-small ref-empty">Not triaged yet, so nothing has been checked.</p>
      : rows.length === 0 ? <p className="qs-small ref-empty">{whose} {lower} rule doesn’t list any required items yet, so Lamina hasn’t checked completeness.{' '}
        {reader.physician ? <a className="qs-link" href={pilotPaths.rules} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.rules) }}>Add what you need for {lower} referrals</a>
          : <>{reader.doctor} can add them in their rules.</>}</p>
      : <ul className="ref-rowlist ref-checklist">{rows.map((row) => {
        const canAct = row.requirement.state !== 'satisfied' && (canUse(actions, 'record_item') || (row.requirement.state === 'sender_reported' && canUse(actions, 'verify_item')))
        const detailText = row.word === 'Received' ? checklistLine(row, today)
          : row.requirement.state === 'missing' || row.requirement.state === 'optional_missing' || row.requirement.state === 'proposed_from_document' ? row.detail
          : (row.requirement.detail ? row.requirement.detail.charAt(0).toUpperCase() + row.requirement.detail.slice(1) : row.detail)
        return <li key={row.key} className={`ref-check tone-${row.tone}`}>
          <div className="ref-check-line">
            <div className="ref-check-text">
              <span className="qs-body ref-check-label">{row.label}</span>
              <span className="qs-small ref-check-detail">{detailText}{canAct && <> · <button type="button" className="qs-link ref-link" aria-expanded={open === row.key} onClick={() => setOpen(open === row.key ? null : row.key)}>
                {row.requirement.state === 'sender_reported' ? 'Verify…' : row.requirement.state === 'proposed_from_document' ? 'Confirm…' : 'Record…'}</button></>}</span>
            </div>
            <span className={`qs-small ref-check-word tone-${row.tone} ${row.word === 'Missing' ? 'missing' : ''}`}><span className={`calm-dot ${row.tone === 'done' ? 'done' : row.tone === 'received' ? 'received' : 'prepared'}`} aria-hidden="true" />{row.word}</span>
          </div>
          {open === row.key && <ul className="ref-check-form"><RequirementRow requirement={row.requirement} referralId={detail.referral.id}
            canRecord={canUse(actions, 'record_item')} canVerify={canUse(actions, 'verify_item')} onDetail={(next) => { onDetail(next); setOpen(null) }} /></ul>}
        </li>
      })}</ul>}
  </Section>
}

function RequestsSection({ detail, reader, openId, onToggle, onChanged, onAsk }: { detail: ReferralDetail; reader: Reader; openId: string | null; onToggle: (id: string | null) => void; onChanged: () => void; onAsk?: () => void }) {
  const rows = requestRows(detail, (key, label) => itemLabel(key, detail, label ?? undefined))
  const drafts = new Set((detail.information_requests ?? []).filter((request) => request.status === 'draft').map((request) => request.id))
  // Rows start folded (one line each, true stage); a request prepared on this visit opens so it can be checked and sent.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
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
  const missing = detail.recommendation?.missing_items ?? []
  const complete = Boolean(detail.recommendation) && missing.length === 0 && (detail.recommendation?.requirements.length ?? 0) > 0
  return <Section id="ref-requests" title="Requests"
    action={onAsk ? <button type="button" className="qs-link plain" onClick={onAsk}>+ Ask the referring office</button> : undefined}>
    {rows.length === 0 ? <p className="qs-small ref-empty">{complete ? `Nothing requested. Everything ${reader.physician ? 'your' : `${reader.doctor}’s`} rule needs is in.` : 'Nothing requested yet.'}</p>
      : <ul className="ref-rowlist ref-rows">{rows.map((row) => {
        const isOpen = expanded.has(row.id)
        const response = responses.get(row.id)
        return <li key={row.id} className="ref-request-row">
          <button type="button" className="ref-row-button ref-table-row" aria-expanded={isOpen} onClick={() => toggle(row.id)}>
            <span className="qs-small ref-when">{row.when}</span>
            <span className="qs-body ref-row-text">{row.text}</span>
            <span className="qs-small ref-stage-word"><span className={`calm-dot ${row.dot}`} aria-hidden="true" />{row.stage}</span>
          </button>
          {isOpen && row.request && <InformationRequestPanel request={row.request} senderName={detail.referral.sender.name} onChanged={onChanged}
            agentItem={detail.agent_items?.[row.request.id]} physician={reader.physician} />}
          {isOpen && response && <div className="ref-reply">
            {response.message && <p className="qs-body">{response.message}</p>}
            <ul className="qs-body">{response.items.map((item) => <li key={item.key}>{itemLabel(item.key, detail, item.label ?? undefined)}: {item.value}{item.observed_date ? ` (${item.observed_date})` : ''}</li>)}</ul>
            <p className="qs-small ref-sub">Received {timeStamp(response.created_at)} · as sent by the referring office, not verified until someone checks it</p>
          </div>}
        </li>
      })}</ul>}
  </Section>
}

function DocumentsSection({ detail, busy, onUpload, onOpen }: { detail: ReferralDetail; busy: boolean; onUpload: (file: File) => void; onOpen: (target: PacketTarget) => void }) {
  const { referral } = detail
  const canAttach = canUse(detail.allowed_actions, 'upload_document')
  return <Section id="ref-documents" title={`Documents · ${referral.documents.length}`} action={canAttach ? <label className="qs-link plain ref-attach">+ Attach<input type="file" className="sr-only" disabled={busy}
    accept="application/pdf,image/png,image/jpeg,image/tiff,text/plain" onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file); event.target.value = '' }} /></label> : undefined}>
    {referral.documents.length === 0 ? <p className="qs-small ref-empty">No documents attached.</p>
      : <ul className="ref-rowlist ref-docs">{referral.documents.map((document) => <li key={document.id}>
        <button type="button" className="ref-doc-row" onClick={() => onOpen({ documentId: document.id })} aria-label={`View ${document.filename}`}>
          <span className="ref-doc-text"><span className="qs-body ref-doc-name">{document.filename}</span><span className="qs-small ref-doc-meta">{documentLine(document, detail)}</span></span>
          <span className="qs-small ref-doc-view">View</span>
        </button>
      </li>)}</ul>}
  </Section>
}

function ContactsSection({ detail, navigate }: { detail: ReferralDetail; navigate: Navigate }) {
  const { referral } = detail
  const small = (parts: Array<string | null | undefined>) => {
    const text = parts.filter(Boolean).join(' · ')
    return text ? <span className="qs-small"> · {text}</span> : null
  }
  const patientMain = referral.patient.phone || referral.patient.insurance || referral.patient.external_id
  return <Section id="ref-contacts" title="Contacts"
    action={referral.patient_id ? <a className="qs-link plain" href={pilotPaths.patient(referral.patient_id)} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.patient(referral.patient_id ?? '')) }}>Patient record</a> : undefined}>
    <dl className="ref-table">
      <TableRow label="Referred by">{referral.sender.name}{small([referral.sender.practice, referral.sender.contact, referral.sender.npi && `NPI ${referral.sender.npi}`])}</TableRow>
      <TableRow label="Patient">{patientMain ? <>{patientMain}{small([
        referral.patient.phone ? referral.patient.insurance : null,
        referral.patient.external_id && patientMain !== referral.patient.external_id ? `MRN ${referral.patient.external_id}` : null])}</> : <span className="qs-small">Nothing recorded</span>}</TableRow>
    </dl>
  </Section>
}

function HistorySection({ detail, reader }: { detail: ReferralDetail; reader: Reader }) {
  const [all, setAll] = useState(false)
  const labels = new Map((detail.recommendation?.requirements ?? []).map((item) => [item.key, item.label]))
  const rows = historyRows(detail.history, reader, undefined, (key) => labels.get(key) ?? itemLabel(key, detail))
  const shown = all ? rows : rows.slice(0, HISTORY_VISIBLE)
  // "Show all" whenever there is more than the three rows: more history, or the full audit log behind it.
  const more = rows.length > HISTORY_VISIBLE || detail.history.length > rows.length
  return <Section id="ref-history" title={rows.length ? `History · ${rows.length}` : 'History'}
    action={more ? <button type="button" className="qs-link plain" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</button> : undefined}>
    {rows.length === 0 ? <p className="qs-small ref-empty">Received from {detail.referral.sender.name} · {timeStamp(detail.referral.received_at)}</p>
      : <dl className="ref-table ref-history">{shown.map((row) => <TableRow key={row.key} className="ref-history-row" label={row.when}>
        {row.sentence} <span className="qs-small ref-who">· {row.event.event_type === 'recommendation_changed' ? 'Lamina' : row.who}</span></TableRow>)}</dl>}
    {all && <details className="source-record ref-audit"><summary>Full audit log <span>Every recorded event for this referral, newest first</span></summary>
      <ul className="record-rows">{[...detail.history].reverse().map((event, index) => <li key={index}>{timeStamp(event.created_at)} · {eventLabel(event)} · by {actorText(event)}</li>)}</ul>
    </details>}
  </Section>
}
