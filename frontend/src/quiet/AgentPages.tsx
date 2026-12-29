import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { ProposalCard, ProposalSummary, QuestionCard, RuleEditor } from '../PilotAgent.tsx'
import { PublicProfileView } from '../PublicPages.tsx'
import {
  acknowledgeCapabilityNotice, askPublicPreview, createPracticeRule, dismissAgentDifference, editRuleStatement, getActivation, getAgentDifferences, getAgentRules, getLearningSummary,
  getPracticeMembers, getPracticeRules, getPublicProfilePreview, getRepresentation, getRuleUsage, getTeaching, pauseAllCapabilities, publishPublicProfile,
  resolveAgentFlag, retirePracticeRule, retireRuleStatement, revisePracticeRule, savePublicProfileSettings, setCapabilityLimit, setCapabilityState,
  setRulePublishable, teachAgent, unpublishPublicProfile,
  type ActivationReview, type AgentDifferences, type AgentRulesView, type AgentRuleType, type AgreementDimension, type CapabilityState, type CapabilityView,
  type LearningSummary, type PilotStatus, type PracticeRule, type Proposal, type PublicProfilePreview, type Representation, type RuleStatement, type RuleUsage,
} from '../pilotApi.ts'
import { AGENT_TABS, emptyRuleForm, physicianLabel, pilotErrorCopy, pilotPaths, ruleFormFrom, ruleInput, setupProgressLine, shortDoctor, TOPIC_LABELS, type AgentTab } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { useNewestAnswer } from '../newestAnswer.ts'
import { dateLabel, fullDateLabel } from './dates.ts'
import { differenceText, dotsLabel, groupLabel, inSentence, matchLine, orderByRefines, sentenceCase, shortQuestion } from './agentView.ts'
import { askLamina, useAskScope } from './AskLamina.tsx'
import { setAskDraft } from './askState.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { PageFrame } from './PageFrame.tsx'
import { HelpTip } from './parts.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
const formatDate = (iso: string | null | undefined) => (iso ? fullDateLabel(iso) : '—')
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const TAB_LABELS: Record<AgentTab, string> = { overview: 'Overview', rules: 'Rules', capabilities: 'Capabilities', public: 'Public agent' }
const tabPath = (tab: AgentTab) => tab === 'overview' ? pilotPaths.agent : tab === 'rules' ? pilotPaths.rules : `${pilotPaths.agent}?tab=${tab}`

type Voice = { physician: boolean; doctor: string; staffName: string | null; fullName: string }

/**
 * Your agent, in the quiet style (docs/QUIET_STYLE.md): the shared page frame (the same column and title
 * as Home, Patients and Activity), "Your agent", one pill on its mode, then four tabs -- Overview, Rules,
 * Capabilities, Public agent. Everything the old Train, Rules, Readiness and public profile pages did is
 * here (see docs/UX_REHAUL.md, "Your agent and menu").
 */
export function AgentPage({ status, navigate, tab }: { status: PilotStatus; navigate: Navigate; tab: AgentTab }) {
  const physician = status.role === 'physician'
  const fullName = physicianLabel(status.physician_name)
  // Staff: the full name once (the title), then "Dr. Testwell" everywhere below it.
  const doctor = physician ? fullName : shortDoctor(status.physician_name)
  const [summary, setSummary] = useState<LearningSummary | null>(null)
  const [staffName, setStaffName] = useState<string | null>(null)
  const [hasStaff, setHasStaff] = useState(false)
  const summaryRead = useNewestAnswer()
  const load = () => summaryRead.read('learning:summary', getLearningSummary, setSummary, () => setSummary(null))
  useEffect(() => {
    load()
    getPracticeMembers().then((result) => {
      const staff = result.members.filter((member) => member.role === 'staff')
      setHasStaff(staff.length > 0)
      setStaffName(staff.length === 1 ? staff[0].label : null)
    }).catch(() => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useOnPilotDataChange(load)
  // agent_mockups 14: on Your agent the one ask bar also takes rules ("teach it"); a rule is only proposed.
  useAskScope('agent', null, physician ? 'Teach your agent a rule, or ask about it…' : `Suggest a rule for ${doctor}, or ask about it…`)
  const voice: Voice = { physician, doctor, staffName, fullName }
  const lifecycle = summary?.lifecycle
  // The same facts for both roles: the physician decides; staff (if any) check.
  const deciders = physician ? (hasStaff ? `you decide, ${staffName ? inSentence(staffName) : 'your staff'} checks` : 'you decide') : `${doctor} decides, you check`
  const setting = lifecycle?.state === 'initializing'
  const mode = !lifecycle ? '' : setting
    ? (physician ? 'Setting up · it records referrals but doesn’t represent you yet' : `Setting up · it records referrals but doesn’t represent ${doctor} yet`)
    : lifecycle.capabilities_line ? `${lifecycle.capabilities_line} · nothing is sent without a person`
    : `Shadow mode · ${deciders}`
  // Staff: the physician's full name once (the title), then "Dr. Testwell" everywhere below it.
  return <PageFrame label={physician ? 'Your agent' : `${fullName}’s agent`} className="agent-quiet" title={physician ? 'Your agent' : `${fullName}’s agent`}
    sub={<p className="qs-pill page-frame-sub agent-mode" style={mode ? undefined : { visibility: 'hidden' }}>
      <span className={`qs-pill-dot ${setting ? 'hollow' : ''}`} aria-hidden="true" />{mode || 'Shadow mode'}</p>}>
    <nav className="qs-tabs" aria-label="Your agent">
      {AGENT_TABS.map((item) => <a key={item} href={tabPath(item)} aria-current={tab === item ? 'page' : undefined} className="qs-tab"
        onClick={(event) => { event.preventDefault(); navigate(tabPath(item)) }}>{TAB_LABELS[item]}</a>)}
    </nav>
    <div className="agent-tab-body">
      {tab === 'overview' && <OverviewTab status={status} navigate={navigate} voice={voice} summary={summary} />}
      {tab === 'rules' && <RulesTab navigate={navigate} voice={voice} />}
      {tab === 'capabilities' && <CapabilitiesTab navigate={navigate} voice={voice} hasStaff={hasStaff} />}
      {tab === 'public' && <PublicTab status={status} voice={voice} />}
    </div>
  </PageFrame>
}

/* ================================================================== Overview */

function OverviewTab({ status, navigate, voice, summary }: { status: PilotStatus; navigate: Navigate; voice: Voice; summary: LearningSummary | null }) {
  const { physician, doctor } = voice
  const [rules, setRules] = useState<AgentRulesView | null>(null)
  const [teaching, setTeaching] = useState<Awaited<ReturnType<typeof getTeaching>> | null>(null)
  const [differences, setDifferences] = useState<AgentDifferences | null>(null)
  const [showWhere, setShowWhere] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('where') === '1')
  const [error, setError] = useState('')
  // A proposal link (e.g. "Edit" on a rule proposed in the chat) opens that proposal here.
  const [open, setOpen] = useState<{ kind: 'proposal'; id: string } | { kind: 'question' } | null>(() => {
    const id = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('proposal')
    return id ? { kind: 'proposal', id } : null
  })
  const load = () => {
    getAgentRules().then(setRules).catch((err) => setError(errorText(err, 'Could not load your rules')))
    getTeaching().then(setTeaching).catch(() => setTeaching(null))
    if (physician) getAgentDifferences().then(setDifferences).catch(() => setDifferences(null))
  }
  useEffect(load, []) // eslint-disable-line react-hooks/exhaustive-deps
  useOnPilotDataChange(load)
  const lifecycle = summary?.lifecycle
  // What waits for the reader: today's learning question and the pending learnings (setup answers are reviewed in setup).
  const asked = teaching?.question?.proposal_id
  const pendingIds = new Set((summary?.pending_learnings ?? []).map((item) => item.id))
  const pending = (teaching?.proposals ?? []).filter((proposal) => (pendingIds.has(proposal.id) || (physician && proposal.can_confirm === false && proposal.layer !== 'physician' && !proposal.setup_stage)) && proposal.id !== asked)
  const question = teaching?.question ?? null
  const setupPending = summary?.counts.setup_pending ?? 0
  const queued = summary?.counts.queued_questions ?? 0
  const waiting = (question ? 1 : 0) + pending.length
  const openProposal = open?.kind === 'proposal' ? (teaching?.proposals ?? []).find((item) => item.id === open.id) : null
  const closeOpen = () => {
    setOpen(null)
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('proposal')) window.history.replaceState(window.history.state, '', pilotPaths.agent)
  }
  // Teaching goes through the ask bar: the draft lands there, focused, and is only sent when the person sends it.
  const teachDraft = (text: string) => { if (!setAskDraft(text) && text) askLamina(navigate, text, 'agent', null, false) }
  // Later: the row waits until tomorrow on this device (the question itself is unchanged; it still opens from here).
  const [later, setLater] = useState<string[]>(() => laterToday())
  const putOff = (id: string) => { const next = [...later, id]; setLater(next); saveLater(next) }
  const [typesShown, setTypesShown] = useState(TYPES_STEP)
  const short = question ? shortQuestion(question.question) : null
  const showQuestion = question && !later.includes(`q:${question.proposal_id ?? question.question}`)
  const shownPending = pending.filter((proposal) => !later.includes(proposal.id))
  const go = (path: string) => (event: { preventDefault: () => void }) => { event.preventDefault(); navigate(path) }
  const rulesFor = (type: string) => `${pilotPaths.rules}?type=${encodeURIComponent(type)}`
  return <>
    {physician && lifecycle?.state === 'initializing' && <p className="qs-small agent-note">Finish telling your agent how you practise. {setupProgressLine(lifecycle)}.{' '}
      <a className="qs-link" href={pilotPaths.setup(lifecycle.next_stage ?? 'review')} onClick={go(pilotPaths.setup(lifecycle.next_stage ?? 'review'))}>Continue setup →</a></p>}
    {error && <p className="quiet-state error" role="alert">{error}</p>}

    {/* One Body line on how it's matching; the dots and every difference are behind "See where". */}
    {physician && differences && <p className="qs-body agent-match calm-in">
      <span>{matchLine(differences, differences.groups)}</span>
      {differences.differed > 0 && <button type="button" className="qs-link agent-learning-where" onClick={() => setShowWhere(true)}>See where</button>}
    </p>}

    {(waiting > 0 || queued > 0 || (physician && setupPending > 0)) && <section className="qs-section agent-waiting calm-in" aria-labelledby="agent-waiting">
      <div className="qs-head"><h2 id="agent-waiting" className="qs-label">{physician ? 'Waiting for you' : `Waiting for ${doctor}`} · {waiting}</h2></div>
      {waiting > 0 && <ul className="qs-rows">
        {showQuestion && short && <li className="qs-row qs-opens agent-waiting-row" onClick={() => setOpen({ kind: 'question' })}>
          <div className="qs-row-text"><p className="qs-row-title qs-clamp">{short.title}</p>
            <p className="qs-row-sub qs-clamp">{physician ? short.reason : `${doctor} answers it; nothing changes until ${doctor} does`}</p></div>
          <div className="qs-row-actions">
            <button type="button" className="qs-button" aria-label={`Later: ${short.title}`} onClick={(event) => { event.stopPropagation(); putOff(`q:${question.proposal_id ?? question.question}`) }}>Later</button>
            <button type="button" className="qs-button primary" onClick={(event) => { event.stopPropagation(); setOpen({ kind: 'question' }) }}>{physician ? 'Answer' : 'View'}</button>
          </div></li>}
        {shownPending.map((proposal) => <li key={proposal.id} id={`proposal-${proposal.id}`} className="qs-row qs-opens agent-waiting-row" onClick={() => setOpen({ kind: 'proposal', id: proposal.id })}>
          <div className="qs-row-text"><p className="qs-row-title qs-clamp">{proposal.referral_type === 'Unassigned' ? 'A suggested rule' : `A suggested ${lowerFirst(proposal.referral_type)} rule`}</p>
            <p className="qs-row-sub qs-clamp">{proposal.source === 'correction_pattern' ? 'Learned from repeated corrections' : `“${proposal.source_text}”`} · not used until {physician ? 'you confirm' : `${doctor} confirms`}</p></div>
          <div className="qs-row-actions">
            <button type="button" className="qs-button" aria-label="Later: a suggested rule" onClick={(event) => { event.stopPropagation(); putOff(proposal.id) }}>Later</button>
            <button type="button" className="qs-button primary" onClick={(event) => { event.stopPropagation(); setOpen({ kind: 'proposal', id: proposal.id }) }}>{physician && proposal.can_confirm !== false ? 'Review' : 'View'}</button>
          </div></li>)}
      </ul>}
      {waiting > 0 && !showQuestion && shownPending.length === 0 && <p className="qs-small agent-note">Put off until tomorrow.{' '}
        <button type="button" className="qs-link" onClick={() => { setLater([]); saveLater([]) }}>Show them now</button></p>}
      {/* Only today's question is actionable; the rest wait (one question a day). Counts come from the one summary. */}
      {queued > 0 && <p className="qs-small agent-note">{physician ? 'Your agent asks' : `The agent asks ${doctor}`} one question a day; {plural(queued, 'more question waits', 'more questions wait')} for the coming days.</p>}
      {physician && setupPending > 0 && <p className="qs-small agent-note">{plural(setupPending, 'setup answer is', 'setup answers are')} waiting in setup.{' '}
        <a className="qs-link" href={pilotPaths.setup('review')} onClick={go(pilotPaths.setup('review'))}>Review them →</a></p>}
    </section>}

    <section className="qs-section agent-types" aria-labelledby="agent-types">
      <div className="qs-head agent-types-head">
        <h2 id="agent-types" className="qs-label">{physician ? 'Referrals you take' : `Referrals ${doctor} takes`}</h2>
        <button type="button" className="qs-link plain" onClick={() => teachDraft('')}>{physician ? '+ Teach a rule' : `+ Suggest a rule to ${doctor}`}</button>
      </div>
      {!rules ? <p className="quiet-state" role="status">Opening your rules…</p>
        : rules.types.length === 0 ? <p className="qs-small agent-note">Nothing confirmed yet, so {physician ? 'your agent' : `${doctor}’s agent`} records referrals but can’t judge fit or completeness.{physician && <>{' '}
          <a className="qs-link" href={pilotPaths.setup()} onClick={go(pilotPaths.setup())}>Start setup →</a></>}</p>
        : <>
          <ul className="qs-rows agent-type-rows">{rules.types.slice(0, typesShown).map((type) => <li key={type.referral_type}>
            <a className="qs-row" href={rulesFor(type.referral_type)} onClick={go(rulesFor(type.referral_type))}>
              <span className="qs-row-text"><span className="qs-row-title">{type.referral_type}</span><span className="qs-row-sub qs-clamp">{sentenceCase(type.summary)}</span></span>
              <span className="qs-row-meta">{plural(type.count, 'rule', 'rules')} ›</span>
            </a></li>)}</ul>
          {rules.types.length > typesShown && <button type="button" className="qs-more" onClick={() => setTypesShown((count) => count + TYPES_STEP)}>Show next {Math.min(TYPES_STEP, rules.types.length - typesShown)}</button>}
        </>}
    </section>

    {showWhere && differences && <WhereItDiffered view={differences} navigate={navigate} onClose={() => setShowWhere(false)} onChanged={setDifferences}
      onTeach={(text) => { setShowWhere(false); teachDraft(text) }} />}
    {open?.kind === 'question' && question && <Dialog label="A question from your agent" onClose={closeOpen}>
      <DialogHead title={physician ? 'A question from your agent' : `${doctor}’s agent asked ${doctor}`} onClose={closeOpen} />
      {physician ? <QuestionCard question={question} proposal={(teaching?.proposals ?? []).find((proposal) => proposal.id === asked)} referralTypes={teaching?.referral_types ?? []} onChange={() => { closeOpen(); load() }} />
        : <><blockquote className="pilot-quote">“{question.question}”</blockquote>{(() => { const proposal = (teaching?.proposals ?? []).find((item) => item.id === asked); return proposal ? <ProposalSummary proposal={proposal} voice={{ physician, doctor }} /> : null })()}</>}
    </Dialog>}
    {openProposal && <Dialog label="A suggested rule" onClose={closeOpen}>
      <DialogHead title={openProposal.referral_type === 'Unassigned' ? 'A suggested rule' : openProposal.referral_type} sub="Not used until it’s confirmed." onClose={closeOpen} />
      {physician && openProposal.can_confirm !== false
        ? <ProposalCard proposal={openProposal} referralTypes={teaching?.referral_types ?? []} onChange={() => { closeOpen(); load() }} />
        : <><ProposalSummary proposal={openProposal} voice={{ physician, doctor }} />
          {physician && <p className="agent-v2-hint">Practice-wide: an admin physician confirms practice-wide statements. You can teach your own version instead.</p>}</>}
    </Dialog>}
    {status.role === null && null}
  </>
}

const TYPES_STEP = 5
/** Later on Your agent: ids put off today, on this device only (the questions themselves don't change). */
const LATER_KEY = 'lamina.agent.later'
const todayKey = () => new Date().toISOString().slice(0, 10)
function laterToday(): string[] {
  try { const saved = JSON.parse(window.localStorage.getItem(LATER_KEY) ?? 'null'); return saved?.day === todayKey() && Array.isArray(saved.ids) ? saved.ids : [] } catch { return [] }
}
function saveLater(ids: string[]) { try { window.localStorage.setItem(LATER_KEY, JSON.stringify({ day: todayKey(), ids })) } catch { /* private mode: Later lasts for this visit */ } }

const lowerFirst = (text: string) => /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text
/** "You've changed … 2 times. Should I treat …?" -> [context, question] (the question is shown first, in serif). */
export function splitQuestion(text: string): [string, string] {
  const at = text.lastIndexOf('. ', text.length - 2)
  return at > 0 && text.trim().endsWith('?') ? [text.slice(0, at + 1), text.slice(at + 2)] : [text, '']
}

/** agent_mockups 12: only the differences in the window, grouped; one question per group; never saves a rule. */
function WhereItDiffered({ view, navigate, onClose, onChanged, onTeach }: {
  view: AgentDifferences; navigate: Navigate; onClose: () => void; onChanged: (view: AgentDifferences) => void; onTeach: (draft: string) => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const dismiss = async (signature: string) => {
    setBusy(signature); setError('')
    try { onChanged(await dismissAgentDifference(signature)) } catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(null) }
  }
  const go = (referralId: string) => { onClose(); navigate(pilotPaths.referral(referralId)) }
  return <Dialog label="Where it differed from you" onClose={onClose}>
    <DialogHead title="Where it differed from you" onClose={onClose} />
    {/* The dot strip lives here now: the last decisions, oldest first; hollow copper where it differed. */}
    {view.decided > 0 && <div className="agent-dots agent-dots-dialog" role="img" aria-label={dotsLabel(view)}>
      {[...view.recent].reverse().map((row) => <span key={row.referral_id} className={row.matched ? 'matched' : 'differed'} aria-hidden="true" />)}</div>}
    <p className="ref-dialog-text">Your agent suggested one thing and you chose another. That’s how your agent learns.</p>
    {view.groups.length === 0 && <p className="ref-dialog-text">No differences in your recent decisions.</p>}
    {view.groups.map((group) => <section key={group.signature} className="agent-diff-group" aria-label={groupLabel(group)}>
      <h3 className="calm-label agent-diff-label">{groupLabel(group)}</h3>
      <ul className="agent-diff-rows">{group.rows.map((row) => <li key={row.referral_id}>
        <a href={pilotPaths.referral(row.referral_id)} onClick={(event) => { event.preventDefault(); go(row.referral_id) }}>{row.patient_name ?? 'Referral'}</a>
        <span>{differenceText(group.dimension, row.agent_said, row.physician_did)}</span></li>)}</ul>
      {group.dismissed ? <p className="agent-v2-hint">You said these were one-offs. Your agent asks again only if this happens again.</p>
        : <div className="agent-diff-ask">
          <p className="agent-diff-q">Is there a rule here?</p>
          <p className="agent-diff-sub">If there’s a reason you chose differently, teach it to your agent. You’ll see the rule before it’s used.</p>
          <div className="agent-diff-actions">
            <button type="button" className="calm-pill primary" onClick={() => onTeach(group.draft_rule)}>Yes, teach it</button>
            <button type="button" className="calm-pill" disabled={busy === group.signature} onClick={() => void dismiss(group.signature)}>No, these were one-offs</button>
          </div>
        </div>}
    </section>)}
    {error && <p className="quiet-state error" role="alert">{error}</p>}
    <p className="ref-sub">Based on your last {view.decided} {view.decided === 1 ? 'decision' : 'decisions'}. When you change a rule, decisions made under the old rule stop counting, so your agent isn’t judged on rules you’ve replaced.{view.uncounted > 0 ? ' “Possible fit” referrals you declined or redirected aren’t counted.' : ''}</p>
  </Dialog>
}

/* ================================================================== Rules */

type EditTarget = { type: AgentRuleType; row: RuleStatement; sectionLabel: string }

function RulesTab({ navigate, voice }: { navigate: Navigate; voice: Voice }) {
  const { physician, doctor } = voice
  const [view, setView] = useState<AgentRulesView | null>(null)
  const [representation, setRepresentation] = useState<Representation | null>(null)
  const [query, setQuery] = useState('')
  const wanted = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('type')
  const [openTypes, setOpenTypes] = useState<string[] | null>(null)
  const [edit, setEdit] = useState<EditTarget | null>(null)
  const [whole, setWhole] = useState<'new' | PracticeRule | null>(null)
  const [error, setError] = useState('')
  const load = () => {
    getAgentRules().then((next) => {
      setView(next)
      // Every group starts collapsed; arriving from an Overview row opens only that group.
      setOpenTypes((current) => current ?? (wanted ? [wanted] : []))
    }).catch((err) => setError(errorText(err, 'Could not load the rules')))
    getRepresentation().then(setRepresentation).catch(() => setRepresentation(null))
  }
  useEffect(load, []) // eslint-disable-line react-hooks/exhaustive-deps
  useOnPilotDataChange(load)
  // Opened for one referral type (Overview's "Referrals you take"): bring its group into view once.
  const scrolled = useRef(false)
  useEffect(() => {
    if (!view || !wanted || scrolled.current) return
    scrolled.current = true
    window.setTimeout(() => document.getElementById(`rules-${wanted.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`)?.scrollIntoView({ block: 'start' }), 30)
  }, [view, wanted])
  const search = query.trim().toLowerCase()
  const types = (view?.types ?? []).map((type) => {
    if (!search || type.referral_type.toLowerCase().includes(search)) return type
    const sections = type.sections.map((section) => ({ ...section, rows: section.rows.filter((row) => row.text.toLowerCase().includes(search)) })).filter((section) => section.rows.length)
    return sections.length ? { ...type, sections } : null
  }).filter((type): type is AgentRuleType => Boolean(type))
  const isOpen = (name: string) => Boolean(search) || (openTypes ?? []).includes(name)
  const toggle = (name: string) => setOpenTypes((current) => (current ?? []).includes(name) ? (current ?? []).filter((item) => item !== name) : [...(current ?? []), name])
  const unknown = new Map((representation?.types ?? []).map((type) => [type.referral_type.toLowerCase(), type.unknown_topics]))
  const go = (path: string) => (event: { preventDefault: () => void }) => { event.preventDefault(); navigate(path) }
  const helpText = `A more specific rule sits under the rule it narrows. Every triage cites the version of the rule it used; an edit makes a new version and never rewrites history.${representation?.version ? ` Agent profile version ${representation.version.version} (every rule together; each rule also has its own version).` : ''}`
  return <>
    <div className="qs-search agent-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
      <label htmlFor="agent-rule-search" className="sr-only">Search rules</label>
      <input id="agent-rule-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search rules, e.g. a lab name or pregnancy" autoComplete="off" />
    </div>
    <p className="qs-small agent-rules-line"><span>Grouped by referral type.{view && view.pending > 0 && physician && <>{' '}{plural(view.pending, 'suggested rule waits', 'suggested rules wait')} on{' '}
      <a className="qs-link" href={pilotPaths.agent} onClick={go(pilotPaths.agent)}>Overview</a>.</>}</span>
      <HelpTip text={helpText} label="About rules and versions" /></p>
    {(representation?.conflicts ?? []).length > 0 && physician && <p className="qs-small agent-note">{plural(representation!.conflicts.length, 'referral type has', 'referral types have')} a practice statement and your own statement that disagree. Your agent won’t choose between them: edit one of them.</p>}
    {error && <p className="quiet-state error" role="alert">{error}</p>}
    {!view && !error && <p className="quiet-state" role="status">Opening the rules…</p>}
    {view && types.length === 0 && <p className="qs-small agent-note">{search ? `No rule mentions “${query.trim()}”.` : physician ? 'No rules yet. Add one per referral type you receive.' : `${doctor} hasn’t confirmed referral rules yet.`}</p>}
    {types.length > 0 && <ul className="qs-rows agent-groups">{types.map((type) => {
      const opened = isOpen(type.referral_type)
      const topics = unknown.get(type.referral_type.toLowerCase()) ?? []
      const editable = type.rules.find((rule) => rule.editable)
      return <li key={type.referral_type}><section id={`rules-${type.referral_type.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} className="agent-group" aria-label={type.referral_type}>
        <h2 className="agent-group-head"><button type="button" className="qs-row" aria-expanded={opened} onClick={() => toggle(type.referral_type)}>
          <span className="qs-row-text"><span className="qs-row-title">{type.referral_type}</span></span>
          <span className="qs-row-meta">{plural(type.count, 'rule', 'rules')}<span className="agent-group-chevron" aria-hidden="true">›</span></span>
        </button></h2>
        {opened && <div className="agent-group-body calm-in">
          {type.sections.map((section) => <div key={section.key} className="agent-sub">
            <h3 className="agent-sub-label">{section.label === 'Always comes to you' && !physician ? `Always goes to ${doctor}` : section.label}</h3>
            <ul className="agent-rule-list">{orderByRefines(section.rows).map(({ row, child }) => <li key={`${row.rule_id}-${row.field}-${row.index ?? 'x'}`} className={child ? 'child' : ''}>
              <span className="qs-body">{child && <span className="agent-rule-more">More specific: </span>}{sentenceCase(row.text)}
                {row.layer === 'physician' && <span className="agent-rule-tag">{physician ? 'just you' : `just ${doctor}`}</span>}</span>
              <button type="button" className="qs-link agent-rule-edit qs-reveal" aria-label={`${row.editable ? 'Edit' : physician ? 'View' : 'Suggest a change to'}: ${row.text}`}
                onClick={() => setEdit({ type, row, sectionLabel: section.label })}>{row.editable ? 'Edit' : physician ? 'View' : 'Suggest'}</button>
            </li>)}</ul>
          </div>)}
          {topics.length > 0 && <p className="qs-small agent-sub">{physician ? 'Not answered yet' : `${doctor} hasn’t said yet`}: {topics.map((topic) => TOPIC_LABELS[topic].toLowerCase()).join(', ')}.</p>}
          {editable && physician && <p className="qs-small agent-sub"><button type="button" className="qs-link" onClick={() => {
            const rule = type.rules.find((item) => item.editable)
            if (rule) void getPracticeRules().then((rules) => setWhole(rules.find((item) => item.id === rule.id) ?? null)).catch((err) => setError(errorText(err, 'Could not open the rule')))
          }}>Edit names, scope and notes</button></p>}
        </div>}
      </section></li>
    })}</ul>}
    {physician && <p className="qs-small agent-foot">
      <button type="button" className="qs-link" onClick={() => setWhole('new')}>+ Add a referral type</button>
      <a className="qs-link" href={pilotPaths.setup('review')} onClick={go(pilotPaths.setup('review'))}>Review everything in setup →</a>
    </p>}
    {edit && <EditRuleDialog target={edit} voice={voice} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    {whole && <Dialog label={whole === 'new' ? 'Add a referral type' : `Edit ${whole.referral_type}`} onClose={() => setWhole(null)} wide>
      <DialogHead title={whole === 'new' ? 'Add a referral type' : whole.referral_type} sub={whole === 'new' ? 'Saved and confirmed by you. New triage uses it.' : `Saving makes version ${whole.version + 1}. Referrals already triaged keep the version they used.`} onClose={() => setWhole(null)} />
      <RuleEditor initial={whole === 'new' ? emptyRuleForm() : ruleFormFrom(whole)} onCancel={() => setWhole(null)}
        onSave={async (form) => { if (whole === 'new') await createPracticeRule(ruleInput(form)); else await revisePracticeRule(whole.id, ruleInput(form)); setWhole(null); load() }} />
    </Dialog>}
  </>
}

const TEXT_FIELDS = new Set(['good_fit', 'redirect', 'urgent_signals', 'preferences', 'exceptions', 'judgment', 'required', 'helpful'])

function EditRuleDialog({ target, voice, onClose, onSaved }: { target: EditTarget; voice: Voice; onClose: () => void; onSaved: () => void }) {
  const { type, row, sectionLabel } = target
  const { physician, doctor } = voice
  // Shown in sentence case; the stored text is only replaced when the person actually changes it.
  const stored = row.raw ?? row.text
  const [text, setText] = useState(sentenceCase(stored))
  const [value, setValue] = useState(row.value ?? '')
  const [days, setDays] = useState(row.freshness_days ? String(row.freshness_days) : '')
  const siblings = type.sections.flatMap((section) => section.rows).filter((other) => other.rule_id === row.rule_id && TEXT_FIELDS.has(other.field) && !(other.field === row.field && other.index === row.index))
  const [narrows, setNarrows] = useState(row.refines ? `${row.refines.field}::${row.refines.text}` : '')
  const [usage, setUsage] = useState<RuleUsage | null>(null)
  const [retiring, setRetiring] = useState(false)
  const [suggestion, setSuggestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  useEffect(() => { getRuleUsage(row.rule_id).then(setUsage).catch(() => setUsage(null)) }, [row.rule_id])
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await action(); onSaved() } catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(false) }
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    const [field, ...rest] = narrows.split('::')
    const refines = narrows ? { field, text: rest.join('::') } : (row.refines ? {} : null)
    void run(() => editRuleStatement(row.rule_id, {
      field: row.field, index: row.index,
      text: TEXT_FIELDS.has(row.field) || row.field === 'aliases' || row.field === 'modality_notes' ? (text === sentenceCase(stored) ? stored : text) : null,
      value: row.field === 'modality' || row.field === 'scope_policy' ? value : null,
      freshness_days: row.field === 'required' || row.field === 'helpful' ? (days.trim() ? Number(days) : null) : null,
      refines: TEXT_FIELDS.has(row.field) ? refines as never : null,
    }))
  }
  const scopeRow = row.field === 'scope_policy'
  const lowerType = type.referral_type.charAt(0).toLowerCase() + type.referral_type.slice(1)
  const usedLine = !usage ? '…' : usage.referrals === 0 ? 'Not used in a triage yet' : `${plural(usage.referrals, 'referral', 'referrals')} since ${formatDate(usage.since)}`
  const by = usage?.confirmed_by_you ? 'by you ' : usage?.confirmed_by_name ? `by ${usage.confirmed_by_name} ` : ''
  const confirmed = usage?.confirmed_at ? ` Version ${usage.version} confirmed ${by}on ${formatDate(usage.confirmed_at)}.` : ''
  const title = row.editable ? 'Edit rule' : physician ? 'Rule' : 'Suggest a change'
  return <Dialog label={title} onClose={onClose}>
    <DialogHead title={title} sub={<span className="calm-field">{type.referral_type} · {sectionLabel}</span>} onClose={onClose} />
    {retiring ? <>
      <p className="ref-dialog-text">{scopeRow ? <>Stop using every rule for {lowerType} referrals? New triage won’t judge them against a rule until you add one again.</>
        : <>Retire “{sentenceCase(row.text)}”? New triage stops using it. Past triage keeps the version it used.</>} This is recorded with your name.</p>
      {error && <p className="quiet-state error" role="alert">{error}</p>}
      <div className="ref-dialog-actions"><button type="button" className="calm-pill" disabled={busy} onClick={() => setRetiring(false)}>Cancel</button>
        <button type="button" className="calm-pill primary" disabled={busy} onClick={() => void run(() => scopeRow ? retirePracticeRule(row.rule_id) : retireRuleStatement(row.rule_id, { field: row.field, index: row.index }))}>Retire</button></div>
    </> : <form onSubmit={save}>
      {row.editable ? <>
        {TEXT_FIELDS.has(row.field) || row.field === 'aliases' || row.field === 'modality_notes'
          ? <label className="ref-field agent-edit-text"><span>{row.field === 'aliases' ? 'Other names, separated by commas' : 'Rule'}</span>
            <textarea rows={2} value={text} onChange={(event) => setText(event.target.value)} disabled={busy} /></label>
          : row.field === 'modality' ? <label className="ref-field"><span>Visit type</span><select value={value} onChange={(event) => setValue(event.target.value)} disabled={busy}>
            <option value="in_person">In-person</option><option value="econsult">eConsult</option><option value="either">Either</option><option value="unspecified">Not stated</option></select></label>
          : <label className="ref-field"><span>What you do with these referrals</span><select value={value} onChange={(event) => setValue(event.target.value)} disabled={busy}>
            <option value="accept">I see these</option><option value="out_of_scope">I don’t take these</option><option value="case_by_case">I decide case by case</option></select></label>}
        {(row.field === 'required' || row.field === 'helpful') && <label className="ref-field"><span>Recent enough: within how many days (optional)</span>
          <input inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value.replace(/[^0-9]/g, ''))} disabled={busy} placeholder="e.g. 90" /></label>}
        {TEXT_FIELDS.has(row.field) && siblings.length > 0 && <label className="ref-field"><span>Narrows another rule (optional)</span>
          <select value={narrows} onChange={(event) => setNarrows(event.target.value)} disabled={busy}>
            <option value="">No, it stands on its own</option>
            {siblings.map((other) => <option key={`${other.field}-${other.index}`} value={`${other.field}::${other.raw ?? other.text}`}>{sentenceCase(other.text)}</option>)}
          </select></label>}
      </> : <p className="agent-edit-readonly">{sentenceCase(row.text)}</p>}
      <dl className="agent-edit-facts">
        <div><dt>Applies to</dt><dd>{type.referral_type} referrals{row.layer === 'physician' ? (physician ? ', just you' : `, just ${doctor}`) : ', the whole practice'}</dd></div>
        <div><dt>Used in</dt><dd>{usedLine}</dd></div>
      </dl>
      {row.editable && <p className="agent-v2-hint">Saving makes version {row.version + 1}. Referrals already triaged keep the version they used; new triage uses the new one.{confirmed}</p>}
      {!row.editable && physician && <p className="agent-v2-hint">{row.layer === 'practice' ? 'Practice-wide: an admin physician changes it.' : 'Only its physician changes it.'}</p>}
      {!physician && <>
        <label className="ref-field"><span>Suggest a change to {doctor}</span><textarea rows={2} value={suggestion} onChange={(event) => { setSuggestion(event.target.value); setSent(false) }} disabled={busy}
          placeholder="e.g. Ask for the imaging report, not just the images" /></label>
        <p className="agent-v2-hint">Your suggestion goes to {doctor}. Nothing changes unless {doctor} confirms it.</p>
        {sent && <p className="settings-saved" role="status">Sent to {doctor} as a suggestion.</p>}
      </>}
      {error && <p className="quiet-state error" role="alert">{error}</p>}
      <div className="agent-edit-actions">
        {row.editable ? <button type="button" className="agent-retire" disabled={busy} onClick={() => setRetiring(true)}>{scopeRow ? 'Stop taking these referrals' : 'Retire this rule'}</button> : <span />}
        <div className="ref-dialog-actions">
          <button type="button" className="calm-pill" onClick={onClose}>{row.editable || !physician ? 'Cancel' : 'Close'}</button>
          {row.editable && <button type="submit" className="calm-pill primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
          {!physician && <button type="button" className="calm-pill primary" disabled={busy || suggestion.trim().length < 3}
            onClick={() => { setBusy(true); setError(''); teachAgent(`For ${lowerType} referrals: ${suggestion.trim()} (instead of “${row.text}”)`).then(() => { setSuggestion(''); setSent(true) })
              .catch((err) => setError(errorText(err, 'Could not send it.'))).finally(() => setBusy(false)) }}>Send to {doctor}</button>}
        </div>
      </div>
    </form>}
  </Dialog>
}

/* ================================================================== Capabilities */

const STATE_WORDS: Record<CapabilityState, string> = { off: 'Off', shadow: 'Shadow', active: 'On' }
const TRIAGE_KEY = 'triage'

function CapabilitiesTab({ navigate, voice, hasStaff }: { navigate: Navigate; voice: Voice; hasStaff: boolean }) {
  const { physician, doctor, staffName } = voice
  const shortName = (text: string) => text.split(voice.fullName).join(doctor)
  const [review, setReview] = useState<ActivationReview | null>(null)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [details, setDetails] = useState<string | null>(() => typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('details'))
  const [confirming, setConfirming] = useState<CapabilityView | null>(null)
  // The locked On whose reason a tap opened (hover and focus show it without state).
  const [tipFor, setTipFor] = useState<string | null>(null)
  const reviewRead = useNewestAnswer()
  const load = () => reviewRead.read('activation', getActivation, (data) => { setReview(data); setError('') }, (err) => setError(errorText(err, 'Could not load what your agent may do')))
  useEffect(load, []) // eslint-disable-line react-hooks/exhaustive-deps
  useOnPilotDataChange(load)
  const act = async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setActionError('')
    try {
      const result = await action()
      if (result && typeof result === 'object' && 'capabilities' in result) reviewRead.show(() => setReview(result as ActivationReview))
      return true
    } catch (err) { setActionError(errorText(err, 'That didn’t work.')); return false } finally { setBusy(false) }
  }
  if (error && !review) return <p className="quiet-state error" role="alert">{error} <button type="button" className="qs-link" onClick={load}>Try again</button></p>
  if (!review) return <p className="quiet-state" role="status">Opening what your agent may do…</p>
  if (!review.available) return <p className="qs-small agent-note">This opens once {physician ? 'your agent is' : `${doctor}’s agent is`} set up.</p>
  const metrics = review.metrics
  const fit = metrics?.current_rules.dimensions.fit ?? metrics?.all_time.dimensions.fit
  const who = hasStaff ? `You always decide; ${staffName ? inSentence(staffName) : 'your staff'} checks.` : 'You always decide.'
  const triageCard: CapabilityView = {
    key: TRIAGE_KEY, name: 'Suggest a triage for each referral', state: 'shadow', will: [], never: [],
    description: physician ? `Reads each referral against your rules and suggests accept, redirect or decline, priority and visit type. ${who}`
      : `Reads each referral against ${doctor}’s rules and suggests accept, redirect or decline, priority and visit type. ${doctor} decides.`,
  }
  const cards = [triageCard, ...review.capabilities.map((cap) => physician ? cap : { ...cap, description: shortName(cap.description) })]
  const settings = review.settings
  const active = (review.status?.active ?? []).length > 0
  const doing = (cap: CapabilityView): string => {
    if (cap.key === TRIAGE_KEY) {
      if (!physician) return `Compared only with ${doctor}’s own decisions.`
      const window = metrics && metrics.current_rules.decided > 0 ? metrics.current_rules : metrics?.all_time
      if (!window || window.decided === 0) return 'Nothing to compare yet: no decided referrals.'
      const differing = new Set((metrics?.disagreements ?? []).filter((item) => window === metrics?.all_time || item.current).map((item) => item.referral_id)).size
      return `Matched you on ${window.decided - differing} of ${window.decided}${window === metrics?.current_rules ? ' under your current rules' : ''}`
    }
    if (!physician) return `${STATE_WORDS[cap.state]}. ${doctor} sees how it’s doing.`
    if (cap.key === 'auto_draft_requests') {
      const examples = cap.shadow_examples?.length ?? 0
      return cap.state === 'active' ? 'On: drafts wait for staff to check and send.' : examples ? `In shadow it noted ${plural(examples, 'request', 'requests')} it would have drafted (latest ${examples === 5 ? 'five' : ''}).`.replace(' (latest )', '') : 'Nothing noted yet.'
    }
    if (cap.key === 'learning_questions') {
      const open = review.open ? review.open.questions : null
      return open === null ? (cap.state === 'active' ? 'On.' : 'Off.') : open > 0 ? `${plural(open, 'question is', 'questions are')} waiting for ${physician ? 'you' : doctor}.` : 'No questions waiting.'
    }
    return ''
  }
  const unlock = (cap: CapabilityView): string | null => {
    if (cap.key === TRIAGE_KEY) return 'Not available in the pilot yet: triage always stays a suggestion.'
    if (!cap.states?.includes('active') || cap.state === 'active' || !cap.eligibility || cap.eligibility.always_available) return null
    if (cap.practice_limit && cap.practice_limit !== 'active') return `Your practice allows this up to ${STATE_WORDS[cap.practice_limit]}.`
    const coverage = cap.eligibility.coverage
    const rule = settings ? `On unlocks after ${settings.min_shadow_days} days in shadow and ${settings.min_decided} decided referrals, for each referral type with at least ${settings.min_per_type}.` : ''
    if ((review.notices ?? []).some((notice) => notice.capability === cap.key)) return 'Your agent went back to shadow recently. Read what changed above and look at Details before turning it on again.'
    if (cap.eligibility.eligible) return `Ready to turn on${coverage.covered.length ? ` for ${coverage.covered.join(' and ').toLowerCase()}` : ''}.${coverage.gaps.length ? ` Not enough cases yet: ${coverage.gaps.join(', ').toLowerCase()}.` : ''}`
    const byType = metrics?.all_time.by_type ?? {}
    const progress = Object.entries(byType).filter(([, row]) => row.decided < (settings?.min_per_type ?? 0)).map(([name, row]) => `${name}: ${row.decided} of ${settings?.min_per_type}`)
    return `${rule} ${cap.eligibility.reasons.join('. ')}${cap.eligibility.reasons.length ? '.' : ''}${progress.length ? ` ${progress.slice(0, 2).join(', ')} so far.` : ''}`.trim()
  }
  const setState = (cap: CapabilityView, state: CapabilityState) => {
    if (state === cap.state) return
    if (state === 'active') { setConfirming(cap); return }
    void act(() => setCapabilityState(cap.key, { state }))
  }
  const detailCap = cards.find((cap) => cap.key === details) ?? null
  // Details' tinted strip: where it stands, then what's left before On (the same words as the card).
  const detailStatus = (cap: CapabilityView): string => {
    if (cap.key === TRIAGE_KEY) return 'Always a suggestion in the pilot: On isn’t available yet.'
    const covered = cap.eligibility?.coverage.covered ?? []
    if (cap.state === 'active') return `On${covered.length && cap.eligibility?.always_available === false ? ` for ${covered.join(' and ').toLowerCase()} referrals` : ''}. Nothing is sent without a person.`
    if (cap.eligibility?.eligible && !(review.notices ?? []).some((notice) => notice.capability === cap.key)) return `Ready to turn on${covered.length ? ` for ${covered.join(' and ').toLowerCase()} referrals` : ''}.`
    return unlock(cap) ?? doing(cap)
  }
  const who3 = physician ? 'you' : doctor
  const explainer = `Off: does nothing. Shadow: works quietly so ${who3} can compare. On: does the work for real, for a person to check. On is earned per referral type once shadow shows it matches ${physician ? 'you' : doctor}, and ${physician ? 'you turn it on yourself' : `${doctor} turns it on`}. Nothing is ever sent without a person.`
  return <>
    <p className="qs-small agent-rules-line"><span>Off does nothing · Shadow works quietly so {who3} can compare · On is earned per referral type.</span>
      <HelpTip text={explainer} label="About Off, Shadow and On" /></p>
    {(review.notices ?? []).filter((notice, index, all) => all.findIndex((other) => other.title === notice.title) === index).map((notice) => <p key={notice.id} className="qs-small agent-note agent-notice" role="status">
      <span><strong>{notice.title}.</strong> {notice.detail} · {formatDate(notice.created_at)}</span>{' '}
      {physician && <button type="button" className="qs-button" disabled={busy} onClick={() => void act(() => acknowledgeCapabilityNotice(notice.id))}>Got it</button>}
    </p>)}
    <p className="qs-small agent-note agent-caps-status">{review.status?.shadow_since ? `In shadow since ${formatDate(review.status.shadow_since)}` : 'Not in shadow mode yet'} · {plural(review.status?.decided ?? 0, 'referral decided', 'referrals decided')}{active ? ` · ${review.status?.line}` : ''}
      {active && physician && <> · <button type="button" className="qs-link" disabled={busy} onClick={() => void act(pauseAllCapabilities)}>Pause everything</button></>}
      {!physician && <> · only {doctor} can change these</>}</p>
    {actionError && <p className="quiet-state error" role="alert">{actionError}</p>}
    <ul className="qs-rows agent-caps">{cards.map((cap) => {
      const states = cap.key === TRIAGE_KEY ? ['off', 'shadow', 'active'] as CapabilityState[] : (cap.states ?? ['off', 'shadow', 'active'])
      const onLocked = cap.key === TRIAGE_KEY || !(cap.eligibility?.eligible || cap.eligibility?.always_available) || (cap.practice_limit !== undefined && cap.practice_limit !== 'active')
      const note = unlock(cap)
      const lockedOn = onLocked && cap.state !== 'active'
      return <li key={cap.key}><section className="qs-row agent-cap-row" aria-labelledby={`cap-${cap.key}-title`} id={`cap-${cap.key}`}>
        <div className="qs-row-text">
          <h2 id={`cap-${cap.key}-title`} className="qs-row-title">{cap.name}</h2>
          <p className="qs-body">{cap.description}</p>
          <p className="qs-small">{doing(cap).replace(/\.$/, '')}{!lockedOn && note ? ` · ${note.split('. ')[0].replace(/\.$/, '')}` : ''}{(physician || cap.key !== TRIAGE_KEY) && <>{' · '}
            <button type="button" className="qs-link" onClick={() => setDetails(cap.key)} aria-label={`Details: ${cap.name}`}>Details</button></>}</p>
        </div>
        <div className="qs-row-side">
          {!physician ? <span className="agent-cap-state"><span className={`calm-dot ${cap.state === 'off' ? 'prepared' : 'done'}`} aria-hidden="true" />{STATE_WORDS[cap.state]}</span>
            : <div className="qs-seg qs-tip-host" role="group" aria-label={`${cap.name}: mode`} onMouseLeave={() => setTipFor(null)}>
            {states.map((state) => {
              const locked = state === 'active' && lockedOn
              const disabled = busy || (cap.key === TRIAGE_KEY && state !== 'shadow' && !locked)
                || (cap.practice_limit !== undefined && state !== 'off' && !locked && ({ off: 0, shadow: 1, active: 2 }[state] > { off: 0, shadow: 1, active: 2 }[cap.practice_limit]))
              // A locked On stays focusable: hover, focus or a tap shows why (never a permanent line).
              return <button key={state} type="button" aria-pressed={cap.state === state} disabled={disabled} aria-disabled={locked || undefined}
                aria-describedby={locked && note ? `cap-${cap.key}-unlock` : undefined}
                onClick={() => { if (locked) setTipFor((current) => current === cap.key ? null : cap.key); else setState(cap, state) }}>
                {locked && <svg className="agent-lock" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.2" /><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" /></svg>}
                {STATE_WORDS[state]}{locked ? <span className="sr-only"> (locked)</span> : null}</button>
            })}
            {lockedOn && note && <span id={`cap-${cap.key}-unlock`} role="tooltip" className={`qs-tip ${tipFor === cap.key ? 'open' : ''}`}>{note}</span>}
          </div>}
        </div>
      </section></li>
    })}</ul>
    <details className="agent-fold">
      <summary>{physician ? 'Always yours' : `Always ${doctor}’s`}</summary>
      <p className="qs-small">These never become something the agent does.</p>
      <ul>{review.always_yours.map((line) => <li key={line}>{line}</li>)}</ul>
      {review.coming_later.length > 0 && <p className="qs-small">Coming later (not available yet): {review.coming_later.join(' · ')}.</p>}
    </details>
    {review.can_set_limits && <details className="agent-fold">
      <summary>Practice-wide limits</summary>
      <p className="qs-small">As practice admin you can cap what any physician’s agent in this practice may do. Lowering a limit also lowers any physician above it, and that change is recorded.</p>
      <ul className="agent-limits">{review.capabilities.map((cap) => <li key={cap.key}><span>{cap.name}</span>
        <select aria-label={`Practice limit for ${cap.name}`} value={review.limits?.[cap.key] ?? 'active'} disabled={busy} onChange={(event) => void act(() => setCapabilityLimit(cap.key, event.target.value as CapabilityState))}>
          <option value="active">Allowed (physicians choose)</option><option value="shadow">Shadow at most</option><option value="off">Off for everyone</option></select></li>)}</ul>
    </details>}
    {detailCap && <CapabilityDetails cap={detailCap} review={review} voice={voice} busy={busy} navigate={navigate} onClose={() => setDetails(null)}
      status={detailStatus(detailCap)}
      onResolve={(flagId, note) => act(() => resolveAgentFlag(flagId, note))} onFrequency={(frequency) => void act(() => setCapabilityState(detailCap.key, { state: 'active', confirm: true, frequency }))}
      onTurnOn={detailCap.key !== TRIAGE_KEY && detailCap.state !== 'active' && physician && (detailCap.eligibility?.eligible || detailCap.eligibility?.always_available) && detailCap.practice_limit === 'active' ? () => { setDetails(null); setConfirming(detailCap) } : null} />}
    {confirming && <Dialog label={`Turn on ${confirming.name.toLowerCase()}?`} onClose={() => setConfirming(null)}>
      <DialogHead title={`Turn on ${confirming.name.toLowerCase()}?`} onClose={() => setConfirming(null)} />
      <p className="ref-dialog-text">{confirming.confirm_text}</p>
      {(confirming.eligibility?.coverage.gaps.length ?? 0) > 0 && <p className="ref-caution">Left out: {confirming.eligibility?.coverage.gaps.join(', ')} (not enough cases yet).</p>}
      <p className="ref-sub">Recorded with your name, the time and your current rules. You can return it to shadow or turn it off at any time.</p>
      {actionError && <p className="quiet-state error" role="alert">{actionError}</p>}
      <div className="ref-dialog-actions"><button type="button" className="calm-pill" onClick={() => setConfirming(null)}>Cancel</button>
        <button type="button" className="calm-pill primary" disabled={busy} onClick={() => void act(() => setCapabilityState(confirming.key, { state: 'active', confirm: true })).then((ok) => { if (ok) setConfirming(null) })}>Turn on</button></div>
    </Dialog>}
  </>
}

const DIMENSION_WORDS: Record<AgreementDimension, string> = { fit: 'accept, redirect or decline', priority: 'priority', visit_type: 'visit type', readiness: 'what was missing' }
const TRIAGE_WILL = 'Suggest accept, redirect or decline, a priority and a visit type for each referral, citing the rule it used.'
const TRIAGE_WONT = 'Decide a referral, send anything, or change your rules.'

/** agent_mockups 13: status and the main action first (one tinted strip), will / won't side by side, the three
 * latest drafts, and a one-line footnote. No tables, no bullet lists. */
function CapabilityDetails({ cap, review, voice, busy, status, navigate, onClose, onResolve, onFrequency, onTurnOn }: {
  cap: CapabilityView; review: ActivationReview; voice: Voice; busy: boolean; status: string; navigate: Navigate; onClose: () => void
  onResolve: (flagId: string, note: string) => Promise<boolean>; onFrequency: (frequency: 'daily' | 'weekly') => void; onTurnOn: (() => void) | null
}) {
  const { physician, doctor } = voice
  const [more, setMore] = useState(false)
  const metrics = review.metrics
  const since = review.status?.shadow_since
  const triage = cap.key === TRIAGE_KEY
  const sub = cap.state === 'shadow' && since ? `In shadow since ${formatDate(since)}` : STATE_WORDS[cap.state]
  const will = triage ? TRIAGE_WILL : cap.will_sentence ?? cap.will.join('. ')
  const wont = triage ? TRIAGE_WONT : cap.never_sentence ?? cap.never.join('. ')
  const examples = cap.shadow_examples ?? []
  const shown = more ? examples : examples.slice(0, 3)
  const gaps = cap.eligibility?.coverage.gaps ?? (triage ? review.capabilities.find((item) => item.key === 'auto_draft_requests')?.eligibility?.coverage.gaps ?? [] : [])
  const minPer = cap.eligibility?.coverage.min_per_type ?? review.settings?.min_per_type ?? 3
  const current = metrics?.current_rules
  const compared = triage && current && current.decided > 0
    ? (Object.keys(DIMENSION_WORDS) as AgreementDimension[]).map((dimension) => { const tally = current.dimensions[dimension]; return tally.of ? `${DIMENSION_WORDS[dimension]} ${tally.agreed} of ${tally.of}` : null }).filter(Boolean).join(' · ')
    : ''
  const where = () => { onClose(); navigate(`${pilotPaths.agent}?where=1`) }
  return <Dialog label={cap.name} onClose={onClose}>
    <DialogHead title={cap.name} sub={sub} onClose={onClose} />
    <div className="agent-details-status">
      <p>{status}</p>
      {onTurnOn && <button type="button" className="calm-pill primary" onClick={onTurnOn}>Turn on</button>}
    </div>
    <div className="agent-details-pair">
      <div><h3 className="calm-label">{physician ? 'Your agent will' : `${doctor}’s agent will`}</h3><p>{physician ? will : will.split(voice.fullName).join(doctor)}</p></div>
      <div><h3 className="calm-label">{physician ? 'Your agent won’t' : `${doctor}’s agent won’t`}</h3><p>{physician ? wont : wont.replace('your rules', `${doctor}’s rules`)}</p></div>
    </div>
    {triage && compared && <p className="agent-details-line">Under {physician ? 'your' : `${doctor}’s`} current rules it matched {physician ? 'you' : doctor} on {compared}.{physician && (metrics?.disagreements ?? []).some((item) => item.current) && <> <button type="button" className="agent-link" onClick={where}>See where it differed</button></>}</p>}
    {triage && metrics && metrics.conflict_choices.keep_correction + metrics.conflict_choices.apply_rule > 0 && <p className="agent-details-line">When a correction and a newer rule disagreed, {physician ? 'you' : doctor} kept the correction {plural(metrics.conflict_choices.keep_correction, 'time', 'times')} and followed the rule {plural(metrics.conflict_choices.apply_rule, 'time', 'times')}.</p>}
    {examples.length > 0 && <>
      <div className="agent-details-listhead"><h3 className="calm-label">{cap.state === 'active' ? 'What it drafted recently' : 'What it would have drafted'}</h3>
        {cap.state !== 'active' && <span>None were sent</span>}</div>
      <ul className="agent-details-rows">{shown.map((example) => <li key={example.recommendation_id}>
        <span>{example.patient_name ?? 'A referral'}<span className="agent-details-muted"> · {example.items.join(', ')}</span></span>
        <span className="agent-details-muted">{dateLabel(example.created_at)}</span></li>)}</ul>
      {examples.length > 3 && <button type="button" className="agent-link" onClick={() => setMore((value) => !value)}>{more ? 'Show fewer' : `Show ${examples.length - 3} more`}</button>}
    </>}
    {cap.key === 'learning_questions' && cap.state === 'active' && physician && <label className="ref-field"><span>How often</span>
      <select value={cap.config?.frequency ?? 'daily'} disabled={busy} onChange={(event) => onFrequency(event.target.value as 'daily' | 'weekly')}>
        <option value="daily">At most one a day</option><option value="weekly">At most one a week</option></select></label>}
    {(cap.flags ?? []).length > 0 && <>
      <h3 className="calm-label ref-dialog-label">“This was wrong” flags</h3>
      {(cap.flags ?? []).some((flag) => flag.blocking) && <p className="ref-sub">Resolve each flag with a short note before this can be turned back on.</p>}
      <ul className="agent-details-rows">{(cap.flags ?? []).map((flag) => <FlagRow key={flag.id} flag={flag} busy={busy} physician={physician} onResolve={onResolve} />)}</ul>
    </>}
    {(gaps.length > 0 || (triage && (metrics?.possible_not_accepted ?? []).length > 0)) && <p className="ref-sub">
      {gaps.length > 0 && `${sentenceCase(gaps.join(' and '))} ${gaps.length === 1 ? 'stays' : 'stay'} in shadow until ${gaps.length === 1 ? 'it has' : 'they have'} ${minPer} decisions${gaps.length === 1 ? '' : ' each'}. `}
      {triage && (metrics?.possible_not_accepted ?? []).length > 0 && '“Possible fit” referrals you declined or redirected aren’t counted.'}</p>}
    {cap.updated_at && <p className="ref-sub">Last changed{cap.updated_by_name ? ` by ${cap.updated_by_name}` : ''} · {formatDate(cap.updated_at)}</p>}
  </Dialog>
}

type Flag = NonNullable<CapabilityView['flags']>[number]
function FlagRow({ flag, busy, physician, onResolve }: { flag: Flag; busy: boolean; physician: boolean; onResolve: (flagId: string, note: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const resolvable = physician && !flag.resolved_at && (flag.serious || flag.blocking)
  return <li className="agent-flag">
    <span>{flag.serious ? <strong>Serious · </strong> : null}{flag.note ?? 'No note'}</span>
    <span>{flag.actor_role} · {formatDate(flag.created_at)}{flag.resolved_at ? ` · resolved${flag.resolution_note ? `: “${flag.resolution_note}”` : ''}` : flag.blocking ? ' · needs resolving' : ''}
      {resolvable && !open && <> · <button type="button" className="ns-link" disabled={busy} onClick={() => setOpen(true)}>Resolve…</button></>}</span>
    {resolvable && open && <form className="agent-flag-form" aria-label="Resolve this flag" onSubmit={(event) => { event.preventDefault(); if (note.trim()) void onResolve(flag.id, note.trim()).then((ok) => { if (ok) setOpen(false) }) }}>
      <label className="ref-field"><span>What did you find?</span><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} required disabled={busy} /></label>
      <div className="ref-dialog-actions"><button type="button" className="calm-pill" disabled={busy} onClick={() => { setOpen(false); setNote('') }}>Cancel</button>
        <button type="submit" className="calm-pill primary" disabled={busy || !note.trim()}>Resolve flag</button></div>
    </form>}
  </li>
}

/* ================================================================== Public agent */

type Turn = { role: 'office' | 'agent'; text: string }

function PublicTab({ status, voice }: { status: PilotStatus; voice: Voice }) {
  const { physician, doctor } = voice
  const [preview, setPreview] = useState<PublicProfilePreview | null>(null)
  const [draft, setDraft] = useState<{ slug: string; intro: string; insurance: string; how_to_refer: string; hours: string; locations: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const draftFrom = (next: PublicProfilePreview) => ({ slug: next.slug, intro: next.settings.intro, insurance: next.settings.insurance, how_to_refer: next.settings.how_to_refer, hours: next.settings.hours, locations: next.settings.locations.join('\n') })
  const apply = (next: PublicProfilePreview, keepDraft = false) => { setPreview(next); if (!keepDraft) setDraft(draftFrom(next)) }
  useEffect(() => { getPublicProfilePreview().then((next) => apply(next)).catch((err) => setError(errorText(err, 'Could not load the public agent'))) }, [])
  useEffect(() => { const node = thread.current; if (node) node.scrollTop = node.scrollHeight }, [turns.length])
  const run = async (action: () => Promise<PublicProfilePreview | unknown>, keepDraft = false) => {
    setBusy(true); setError('')
    try { const result = await action(); apply(result && typeof result === 'object' && 'slug' in result ? result as PublicProfilePreview : await getPublicProfilePreview(), keepDraft) }
    catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(false) }
  }
  const types = useMemo(() => {
    // One checkbox per referral type (its practice-level rule rows share the choice).
    const byType = new Map<string, PublicProfilePreview['rules']>()
    for (const rule of preview?.rules ?? []) byType.set(rule.referral_type, [...(byType.get(rule.referral_type) ?? []), rule])
    return [...byType.entries()].map(([name, rules]) => ({ name, rules, shared: rules.every((rule) => rule.publishable) }))
  }, [preview])
  if (!preview || !draft) return error ? <p className="quiet-state error" role="alert">{error}</p> : <p className="quiet-state" role="status">Opening the public agent…</p>
  const publicUrl = `${window.location.origin}${pilotPaths.publicPage(preview.slug)}`
  const set = (key: keyof typeof draft) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft({ ...draft, [key]: event.target.value })
  const saved = draftFrom(preview)
  const unsaved = (Object.keys(saved) as (keyof typeof saved)[]).some((key) => saved[key] !== draft[key])
  const saveSettings = () => savePublicProfileSettings({ slug: draft.slug, intro: draft.intro, insurance: draft.insurance, how_to_refer: draft.how_to_refer, hours: draft.hours, locations: draft.locations.split('\n').map((line) => line.trim()).filter(Boolean) })
  // Publishing always includes the edits on screen: save them first, then publish.
  const saveThenPublish = async () => { if (unsaved) await saveSettings(); return publishPublicProfile() }
  const published = preview.status === 'published'
  const sharedCount = types.filter((type) => type.shared).length
  const statusLine = published ? `Published · version ${preview.published_version?.version ?? 1}${sharedCount === 0 ? ' · no referral types shared yet' : ''}${preview.unpublished_changes ? ' · changes not live yet' : ''}` : preview.status === 'unpublished' ? 'Unpublished: the page is offline' : 'Not published yet'
  const ask = async (text: string) => {
    const value = text.trim()
    if (value.length < 2 || asking) return
    setQuestion(''); setAsking(true)
    setTurns((current) => [...current, { role: 'office', text: value }])
    try { const answer = await askPublicPreview(value); setTurns((current) => [...current, { role: 'agent', text: answer.answer }]) }
    catch (err) { setTurns((current) => [...current, { role: 'agent', text: errorText(err, 'The public agent couldn’t answer just now. Try again.') }]) }
    finally { setAsking(false) }
  }
  const firstType = types.find((type) => type.shared)?.name
  const chips = ['What should I include?', ...(firstType ? [`Do you see ${firstType.charAt(0).toLowerCase() + firstType.slice(1)}?`] : []), 'How do I refer?', 'Do you offer eConsults?'].slice(0, 3)
  const shareHelp = `What referring offices can ask before they refer. For each type it shares what ${physician ? 'you see' : `${doctor} sees`} and what to include. Never urgency signals, “always comes to you” rules, anything unconfirmed, or anything about patients.`
  return <div className="agent-public">
    <p className="qs-small agent-rules-line"><span className="agent-public-status"><span className={`calm-dot ${published ? 'done' : 'prepared'}`} aria-hidden="true" /> {statusLine}</span>
      <HelpTip text={shareHelp} label="About the public agent" /></p>
    <aside className="qs-section agent-public-side" aria-label="What it shares">
      <div className="qs-head"><h2 className="qs-label">What it shares</h2></div>
      {types.length === 0 ? <p className="qs-small agent-note">Confirm referral rules first.</p>
        : physician ? <ul className="qs-rows agent-public-types">{types.map((type) => <li key={type.name}><label className="qs-row agent-public-check">
          <input type="checkbox" checked={type.shared} disabled={busy}
            onChange={(event) => void run(async () => { for (const rule of type.rules) await setRulePublishable(rule.id, event.target.checked) }, true)} />
          <span className="qs-row-text"><span className="qs-row-title">{type.name}</span></span>
          <span className="qs-row-meta">{type.shared ? 'Shared' : 'Not shared'}</span></label></li>)}</ul>
        // Staff read what is shared; the choice is the physician's (never shown as disabled controls).
        : <p className="qs-body agent-note">{types.filter((type) => type.shared).map((type) => type.name).join(', ') || 'Nothing shared yet.'}</p>}
    </aside>
    <section className="qs-section" aria-labelledby="public-page-title">
      <div className="qs-head"><h2 id="public-page-title" className="qs-label">The page</h2></div>
      {physician ? <label className="agent-field"><span>One-line introduction</span>
        <textarea id="public-intro" rows={2} value={draft.intro} onChange={set('intro')} disabled={busy} /></label>
        : <><p className="qs-small agent-note">One-line introduction</p><p className="qs-body">{draft.intro || '—'}</p></>}
      <p className="qs-small agent-note">Link:{' '}<span className="agent-public-link">{published ? <a className="qs-link" href={pilotPaths.publicPage(preview.slug)} target="_blank" rel="noreferrer">{publicUrl.replace(/^https?:\/\//, '')}</a> : publicUrl.replace(/^https?:\/\//, '')}</span></p>
      {physician && <details className="agent-fold agent-public-more">
        <summary>More on the page</summary>
        <label className="agent-field"><span>Page address</span><input value={draft.slug} onChange={set('slug')} disabled={busy} /></label>
        <label className="agent-field"><span>Locations, one per line</span><textarea rows={2} value={draft.locations} onChange={set('locations')} disabled={busy} /></label>
        <label className="agent-field"><span>Hours</span><input value={draft.hours} onChange={set('hours')} disabled={busy} /></label>
        <label className="agent-field"><span>Insurance information</span><textarea rows={2} value={draft.insurance} onChange={set('insurance')} disabled={busy} /></label>
        <label className="agent-field"><span>How to refer</span><textarea rows={2} value={draft.how_to_refer} onChange={set('how_to_refer')} disabled={busy} /></label>
        <div className="agent-public-actions"><button type="button" className="qs-button" disabled={busy || !unsaved} onClick={() => void run(saveSettings)}>Save draft</button></div>
      </details>}
      {unsaved && <p className="qs-small agent-note" role="status">Unsaved changes. The chat answers from what’s saved; Publish saves them too.</p>}
      {error && <p className="quiet-state error" role="alert">{error}</p>}
      {physician ? <div className="agent-public-actions">
        <button type="button" className="qs-button primary" disabled={busy} onClick={() => void run(saveThenPublish)}>{published ? 'Publish update' : 'Publish'}</button>
        {published && <button type="button" className="qs-link" disabled={busy} onClick={() => void run(unpublishPublicProfile)}>Unpublish</button>}
      </div> : <p className="qs-small agent-note">Only {doctor} publishes this page.</p>}
    </section>
    <section className="qs-section agent-public-chat-section" aria-labelledby="public-chat-title">
      <div className="qs-head"><h2 id="public-chat-title" className="qs-label">Talk to it as a referring office</h2></div>
      <p className="qs-small agent-note">Exactly what an office would get from what’s shared{published && !preview.unpublished_changes ? '' : ' once you publish'}.</p>
      {/* The one quiet panel on the page: the test chat. */}
      <div className="qs-panel agent-public-chat">
        <div className="agent-public-thread" aria-live="polite" ref={thread}>
          {turns.length === 0 && <p className="qs-small">It answers only from the published page. When something isn’t there, it says so and gives the practice’s phone number.</p>}
          {turns.map((turn, index) => turn.role === 'office'
            ? <p key={index} className="agent-public-q">{turn.text}</p>
            : <p key={index} className="agent-public-a">{sentenceCase(turn.text)}</p>)}
          {asking && <p className="qs-small" role="status">Answering…</p>}
          <div ref={end} />
        </div>
        <div className="agent-public-questions">{chips.map((chip) => <button key={chip} type="button" className="qs-button" disabled={asking} onClick={() => void ask(chip)}>{chip}</button>)}</div>
        <form className="agent-public-ask" onSubmit={(event) => { event.preventDefault(); void ask(question) }}>
          <div className="qs-search">
            <label htmlFor="public-try" className="sr-only">Ask as a referring office</label>
            <input id="public-try" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask what an office would ask…" autoComplete="off" maxLength={500} />
          </div>
          <button type="submit" className="calm-send" aria-label="Send" disabled={asking || question.trim().length < 2}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" /></svg></button>
        </form>
      </div>
    </section>
    <details className="agent-fold agent-public-preview">
      <summary>See the page as offices see it</summary>
      <p className="qs-small">Exactly what Publish would make public. Internal notes, urgency signals, unpublished rules and all referral data stay private.</p>
      <div className="pilot-public-preview"><PublicProfileView profile={preview.draft_snapshot} slug={preview.slug} preview /></div>
    </details>
    {status.role === null && null}
  </div>
}

export type { Proposal, ReactNode }
