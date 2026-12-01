import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { ProposalCard, ProposalSummary, QuestionCard, RuleEditor } from '../PilotAgent.tsx'
import { PublicProfileView } from '../PublicPages.tsx'
import {
  acknowledgeCapabilityNotice, askPublicPreview, createPracticeRule, editRuleStatement, getActivation, getAgentRules, getLearningSummary,
  getPracticeMembers, getPracticeRules, getPublicProfilePreview, getRepresentation, getRuleUsage, getTeaching, pauseAllCapabilities, publishPublicProfile,
  resolveAgentFlag, retirePracticeRule, retireRuleStatement, revisePracticeRule, savePublicProfileSettings, setCapabilityLimit, setCapabilityState,
  setRulePublishable, teachAgent, unpublishPublicProfile,
  type ActivationReview, type AgentRulesView, type AgentRuleType, type AgreementDimension, type CapabilityState, type CapabilityView,
  type LearningSummary, type PilotStatus, type PracticeRule, type Proposal, type PublicProfilePreview, type Representation, type RuleStatement, type RuleUsage,
} from '../pilotApi.ts'
import { AGENT_TABS, emptyRuleForm, physicianLabel, pilotErrorCopy, pilotPaths, ruleFormFrom, ruleInput, setupProgressLine, shortDoctor, TOPIC_LABELS, type AgentTab } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { useNewestAnswer } from '../newestAnswer.ts'
import { fullDateLabel } from './dates.ts'
import { orderByRefines } from './agentView.ts'
import { Dialog, DialogHead } from './Dialog.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
const formatDate = (iso: string | null | undefined) => (iso ? fullDateLabel(iso) : '—')
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const TAB_LABELS: Record<AgentTab, string> = { overview: 'Overview', rules: 'Rules', capabilities: 'Capabilities', public: 'Public agent' }
const tabPath = (tab: AgentTab) => tab === 'overview' ? pilotPaths.agent : tab === 'rules' ? pilotPaths.rules : `${pilotPaths.agent}?tab=${tab}`

type Voice = { physician: boolean; doctor: string; staffName: string | null; fullName: string }

/**
 * Your agent (design_references/agent_mockups 05-09): "Your agent", the physician's agent in serif,
 * one line on its mode, then four tabs -- Overview, Rules, Capabilities, Public agent. One type scale
 * (quiet/tokens.css) and one centred column. Everything the old Train, Rules, Readiness and public
 * profile pages did is here (see docs/UX_REHAUL.md, "Your agent and menu").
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
  const voice: Voice = { physician, doctor, staffName, fullName }
  const lifecycle = summary?.lifecycle
  // The same facts for both roles: the physician decides; staff (if any) check.
  const deciders = physician ? (hasStaff ? `you decide, ${staffName ?? 'your staff'} checks` : 'you decide') : `${doctor} decides, you check`
  const mode = !lifecycle ? '' : lifecycle.state === 'initializing'
    ? (physician ? 'Setting up: it records referrals but doesn’t represent you yet.' : `Setting up: it records referrals but doesn’t represent ${doctor} yet.`)
    : lifecycle.capabilities_line ? `${lifecycle.capabilities_line}. Nothing is ever sent without a person.`
    : `Shadow mode: it recommends; ${deciders}.`
  return <main className="agent-v2" aria-labelledby="agent-title">
    <header className="agent-v2-head">
      <p className="calm-label">{physician ? 'Your agent' : 'Your practice’s agent'}</p>
      <h1 id="agent-title" className="agent-v2-title">{fullName}’s agent</h1>
      <p className="agent-v2-mode">{mode && <><span className={`calm-dot ${lifecycle?.state === 'initializing' ? 'prepared' : 'done'}`} aria-hidden="true" />{mode}</>}</p>
    </header>
    <nav className="agent-v2-tabs" aria-label="Your agent">
      {AGENT_TABS.map((item) => <a key={item} href={tabPath(item)} aria-current={tab === item ? 'page' : undefined} className={tab === item ? 'on' : ''}
        onClick={(event) => { event.preventDefault(); navigate(tabPath(item)) }}>{TAB_LABELS[item]}</a>)}
    </nav>
    {tab === 'overview' && <OverviewTab status={status} navigate={navigate} voice={voice} summary={summary} />}
    {tab === 'rules' && <RulesTab navigate={navigate} voice={voice} />}
    {tab === 'capabilities' && <CapabilitiesTab navigate={navigate} voice={voice} hasStaff={hasStaff} />}
    {tab === 'public' && <PublicTab status={status} voice={voice} />}
  </main>
}

/* ================================================================== Overview */

function OverviewTab({ status, navigate, voice, summary }: { status: PilotStatus; navigate: Navigate; voice: Voice; summary: LearningSummary | null }) {
  const { physician, doctor } = voice
  const [rules, setRules] = useState<AgentRulesView | null>(null)
  const [review, setReview] = useState<ActivationReview | null>(null)
  const [teaching, setTeaching] = useState<Awaited<ReturnType<typeof getTeaching>> | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<{ kind: 'proposal'; id: string } | { kind: 'question' } | null>(null)
  const load = () => {
    getAgentRules().then(setRules).catch((err) => setError(errorText(err, 'Could not load your rules')))
    getActivation().then(setReview).catch(() => setReview(null))
    getTeaching().then(setTeaching).catch(() => setTeaching(null))
  }
  useEffect(load, [])
  useOnPilotDataChange(load)
  const teach = async (event: FormEvent) => {
    event.preventDefault()
    if (text.trim().length < 3) return
    setBusy(true); setError('')
    try {
      // The existing natural-language path: the text becomes a PROPOSED rule; nothing is used until it's confirmed.
      const proposal = await teachAgent(text.trim())
      setText('')
      if (physician) setOpen({ kind: 'proposal', id: proposal.id })
    } catch (err) { setError(errorText(err, 'Could not read that.')) } finally { setBusy(false) }
  }
  const lifecycle = summary?.lifecycle
  // What waits for the reader: today's learning question and the pending learnings (setup answers are reviewed in setup).
  const asked = teaching?.question?.proposal_id
  const pendingIds = new Set((summary?.pending_learnings ?? []).map((item) => item.id))
  const pending = (teaching?.proposals ?? []).filter((proposal) => (pendingIds.has(proposal.id) || (physician && proposal.can_confirm === false && proposal.layer !== 'physician' && !proposal.setup_stage)) && proposal.id !== asked)
  const question = teaching?.question ?? null
  const setupPending = summary?.counts.setup_pending ?? 0
  const current = review?.metrics?.current_rules
  // One source with Details: the decisions under the current rules, and those with any difference.
  const currentDifferences = (review?.metrics?.disagreements ?? []).filter((item) => item.current)
  const differences = currentDifferences.length
  const differing = new Set(currentDifferences.map((item) => item.referral_id)).size
  const fit = current && current.decided > 0 ? { agreed: current.decided - differing, of: current.decided } : null
  const openProposal = open?.kind === 'proposal' ? (teaching?.proposals ?? []).find((item) => item.id === open.id) : null
  return <div className="agent-v2-body">
    {physician && lifecycle?.state === 'initializing' && <p className="agent-v2-note">Finish telling your agent how you practise. {setupProgressLine(lifecycle)}.{' '}
      <a href={pilotPaths.setup(lifecycle.next_stage ?? 'review')} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.setup(lifecycle.next_stage ?? 'review')) }}>Continue setup →</a></p>}

    <form className="agent-teach calm-in" onSubmit={(event) => void teach(event)} aria-busy={busy}>
      <label htmlFor="agent-teach" className="calm-label">{physician ? 'Teach your agent' : `Suggest a change to ${doctor}`}</label>
      <div className="agent-teach-row">
        <textarea id="agent-teach" rows={2} value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} disabled={busy} aria-describedby="agent-teach-hint"
          placeholder={physician ? 'e.g. Referrals for one mildly abnormal lab go back to the referring office for a repeat first.' : 'e.g. The office usually sends the A1c separately; could we ask for it up front?'} />
        <button type="submit" className="calm-pill primary" disabled={busy || text.trim().length < 3}>{busy ? 'Adding…' : physician ? 'Add' : 'Send'}</button>
      </div>
      <p id="agent-teach-hint" className="agent-v2-hint">{physician ? 'Lamina writes it up as a rule and shows it to you before it’s used.' : `It goes to ${doctor} as a suggestion; nothing changes unless ${doctor} confirms it.`} Avoid patient names or identifiers.</p>
    </form>
    {error && <p className="quiet-state error" role="alert">{error}</p>}

    {(pending.length > 0 || question || setupPending > 0 || (summary?.counts.queued_questions ?? 0) > 0) && <section className="agent-v2-section" aria-labelledby="agent-waiting">
      <h2 id="agent-waiting" className="calm-label">{physician ? 'Waiting for you' : `Waiting for ${doctor}`}</h2>
      <ul className="agent-v2-rows">
        {question && <li><button type="button" className="agent-v2-row" onClick={() => setOpen({ kind: 'question' })}>
          <span className="agent-v2-row-text"><span className="agent-v2-row-name">{physician ? 'A question from your agent' : `A question for ${doctor}`}</span>
            <span className="agent-v2-row-sub">{physician ? question.question : `${doctor} answers it; nothing changes until ${doctor} does.`}</span></span>
          <span className="agent-v2-row-meta">{physician ? 'Answer ›' : 'View ›'}</span></button></li>}
        {pending.map((proposal) => <li key={proposal.id} id={`proposal-${proposal.id}`}><button type="button" className="agent-v2-row" onClick={() => setOpen({ kind: 'proposal', id: proposal.id })}>
          <span className="agent-v2-row-text"><span className="agent-v2-row-name">{proposal.referral_type === 'Unassigned' ? 'A suggested rule' : proposal.referral_type}</span>
            <span className="agent-v2-row-sub">{proposal.source === 'correction_pattern' ? 'Learned from repeated corrections' : `“${proposal.source_text}”`} · not used until {physician ? 'you confirm' : `${doctor} confirms`}</span></span>
          <span className="agent-v2-row-meta">{physician && proposal.can_confirm !== false ? 'Review ›' : 'View ›'}</span></button></li>)}
      </ul>
      {/* Only today's question is actionable; the rest wait (one question a day). Counts come from the one summary. */}
      {(summary?.counts.queued_questions ?? 0) > 0 && <p className="agent-v2-hint">{physician ? 'Your agent asks' : `The agent asks ${doctor}`} one question a day; {plural(summary?.counts.queued_questions ?? 0, 'more question waits', 'more questions wait')} for the coming days.</p>}
      {physician && setupPending > 0 && <p className="agent-v2-hint">{plural(setupPending, 'setup answer is', 'setup answers are')} waiting in setup.{' '}
        <a href={pilotPaths.setup('review')} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.setup('review')) }}>Review them →</a></p>}
    </section>}

    {physician && review?.metrics && <p className="agent-v2-sentence calm-in">{current && fit && fit.of > 0
      ? <>Since your current rules, it matched you completely on {fit.agreed} of {fit.of} decisions.{differences > 0 && <> <a href={`${pilotPaths.agent}?tab=capabilities&details=triage`}
        onClick={(event) => { event.preventDefault(); navigate(`${pilotPaths.agent}?tab=capabilities&details=triage`) }}>See the {differences === 1 ? 'difference' : `${differences} differences`}</a></>}</>
      : review.metrics.all_time.decided > 0 ? <>No decisions under your current rules yet; {plural(review.metrics.all_time.decided, 'earlier decision is', 'earlier decisions are')} under Capabilities.</>
      : <>It hasn’t been compared with your decisions yet. That starts once you accept, redirect or decline referrals.</>}</p>}

    <section className="agent-v2-section" aria-labelledby="agent-types">
      <h2 id="agent-types" className="calm-label">{physician ? 'Referrals you take' : `Referrals ${doctor} takes`}</h2>
      {!rules ? <p className="quiet-state" role="status">Opening your rules…</p>
        : rules.types.length === 0 ? <p className="agent-v2-empty">Nothing confirmed yet, so {physician ? 'your agent' : `${doctor}’s agent`} records referrals but can’t judge fit or completeness.{physician && <>{' '}
          <a href={pilotPaths.setup()} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.setup()) }}>Start setup →</a></>}</p>
        : <>
          <ul className="agent-v2-rows">{rules.types.map((type) => <li key={type.referral_type}>
            <a className="agent-v2-row" href={`${pilotPaths.rules}?type=${encodeURIComponent(type.referral_type)}`}
              onClick={(event) => { event.preventDefault(); navigate(`${pilotPaths.rules}?type=${encodeURIComponent(type.referral_type)}`) }}>
              <span className="agent-v2-row-text"><span className="agent-v2-row-name">{type.referral_type}</span><span className="agent-v2-row-sub">{type.summary}</span></span>
              <span className="agent-v2-row-meta">{plural(type.count, 'rule', 'rules')} ›</span>
            </a></li>)}</ul>
          <a className="agent-v2-more" href={pilotPaths.rules} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.rules) }}>All {rules.total} rules →</a>
        </>}
    </section>

    {open?.kind === 'question' && question && <Dialog label="A question from your agent" onClose={() => setOpen(null)}>
      <DialogHead title={physician ? 'A question from your agent' : `${doctor}’s agent asked ${doctor}`} onClose={() => setOpen(null)} />
      {physician ? <QuestionCard question={question} proposal={(teaching?.proposals ?? []).find((proposal) => proposal.id === asked)} referralTypes={teaching?.referral_types ?? []} onChange={() => { setOpen(null); load() }} />
        : <><blockquote className="pilot-quote">“{question.question}”</blockquote>{(() => { const proposal = (teaching?.proposals ?? []).find((item) => item.id === asked); return proposal ? <ProposalSummary proposal={proposal} voice={{ physician, doctor }} /> : null })()}</>}
    </Dialog>}
    {openProposal && <Dialog label="A suggested rule" onClose={() => setOpen(null)}>
      <DialogHead title={openProposal.referral_type === 'Unassigned' ? 'A suggested rule' : openProposal.referral_type} sub="Not used until it’s confirmed." onClose={() => setOpen(null)} />
      {physician && openProposal.can_confirm !== false
        ? <ProposalCard proposal={openProposal} referralTypes={teaching?.referral_types ?? []} onChange={() => { setOpen(null); load() }} />
        : <><ProposalSummary proposal={openProposal} voice={{ physician, doctor }} />
          {physician && <p className="agent-v2-hint">Practice-wide: an admin physician confirms practice-wide statements. You can teach your own version instead.</p>}</>}
    </Dialog>}
    {status.role === null && null}
  </div>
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
      setOpenTypes((current) => current ?? (wanted ? [wanted] : next.types.slice(0, 1).map((type) => type.referral_type)))
    }).catch((err) => setError(errorText(err, 'Could not load the rules')))
    getRepresentation().then(setRepresentation).catch(() => setRepresentation(null))
  }
  useEffect(load, []) // eslint-disable-line react-hooks/exhaustive-deps
  useOnPilotDataChange(load)
  // Opened for one referral type (Overview's "Referrals you take"): bring its card into view once.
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
  return <div className="agent-v2-body">
    <div className="agent-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
      <label htmlFor="agent-rule-search" className="sr-only">Search rules</label>
      <input id="agent-rule-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search rules, e.g. a lab name or pregnancy" autoComplete="off" />
    </div>
    <p className="agent-v2-hint agent-rules-intro">Grouped by referral type. A more specific rule sits under the rule it narrows. Every triage cites the version it used; an edit makes a new version and never rewrites history.</p>
    {view && view.pending > 0 && physician && <p className="agent-v2-note">{plural(view.pending, 'suggested rule is', 'suggested rules are')} waiting for you to confirm on{' '}
      <a href={pilotPaths.agent} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.agent) }}>Overview</a>. Nothing is used until you do.</p>}
    {(representation?.conflicts ?? []).length > 0 && physician && <p className="agent-v2-note">{plural(representation!.conflicts.length, 'referral type has', 'referral types have')} a practice statement and your own statement that disagree. Your agent won’t choose between them: edit one of them.</p>}
    {error && <p className="quiet-state error" role="alert">{error}</p>}
    {!view && !error && <p className="quiet-state" role="status">Opening the rules…</p>}
    {view && types.length === 0 && <p className="agent-v2-empty">{search ? `No rule mentions “${query.trim()}”.` : physician ? 'No rules yet. Add one per referral type you receive.' : `${doctor} hasn’t confirmed referral rules yet.`}</p>}
    {types.map((type) => {
      const opened = isOpen(type.referral_type)
      const topics = unknown.get(type.referral_type.toLowerCase()) ?? []
      const editable = type.rules.find((rule) => rule.editable)
      return <section key={type.referral_type} id={`rules-${type.referral_type.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} className="agent-rule-card" aria-label={type.referral_type}>
        <h2 className="agent-rule-card-head"><button type="button" aria-expanded={opened} onClick={() => toggle(type.referral_type)}>
          <span className="agent-rule-card-name">{type.referral_type}</span>
          <span className="agent-rule-card-count">{plural(type.count, 'rule', 'rules')}</span>
          <span className="agent-rule-card-icon" aria-hidden="true">{opened ? '▾' : '▸'}</span>
        </button></h2>
        {opened && <div className="calm-in">
          {type.sections.map((section) => <div key={section.key} className="agent-rule-section">
            <div className="agent-rule-section-head"><h3>{section.label === 'Always comes to you' && !physician ? `Always goes to ${doctor}` : section.label}</h3><span>{physician ? section.hint : section.key === 'always' ? `Never decided without ${doctor}` : section.key === 'preferences' ? `How ${doctor} likes it handled` : section.hint}</span></div>
            <ul>{orderByRefines(section.rows).map(({ row, child }) => <li key={`${row.rule_id}-${row.field}-${row.index ?? 'x'}`} className={child ? 'child' : ''}>
              {child ? <span className="agent-rule-elbow" aria-hidden="true" /> : <span className="calm-dot done" aria-hidden="true" />}
              <span className="agent-rule-text">{child && <span className="agent-rule-more">More specific</span>}{row.text}
                {row.layer === 'physician' && <span className="agent-rule-tag">{physician ? 'just you' : `just ${doctor}`}</span>}</span>
              <button type="button" className="agent-rule-edit" aria-label={`${row.editable ? 'Edit' : physician ? 'View' : 'Suggest a change to'}: ${row.text}`}
                onClick={() => setEdit({ type, row, sectionLabel: section.label })}>{row.editable ? 'Edit' : physician ? 'View' : 'Suggest'}</button>
            </li>)}</ul>
          </div>)}
          {topics.length > 0 && <p className="agent-rule-unknown">{physician ? 'Not answered yet' : `${doctor} hasn’t said yet`}: {topics.map((topic) => TOPIC_LABELS[topic].toLowerCase()).join(', ')}.</p>}
          {editable && physician && <div className="agent-rule-foot"><button type="button" className="calm-text-button" onClick={() => {
            const rule = type.rules.find((item) => item.editable)
            if (rule) void getPracticeRules().then((rules) => setWhole(rules.find((item) => item.id === rule.id) ?? null)).catch((err) => setError(errorText(err, 'Could not open the rule')))
          }}>Edit names, scope and notes</button></div>}
        </div>}
      </section>
    })}
    {physician && <div className="agent-rules-foot">
      <button type="button" className="calm-text-button" onClick={() => setWhole('new')}>+ Add a referral type</button>
      <a href={pilotPaths.setup('review')} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.setup('review')) }}>Review everything in setup →</a>
      {representation?.version && <span className="agent-v2-hint">Agent profile version {representation.version.version} (every rule together; each rule also has its own version)</span>}
    </div>}
    {edit && <EditRuleDialog target={edit} voice={voice} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    {whole && <Dialog label={whole === 'new' ? 'Add a referral type' : `Edit ${whole.referral_type}`} onClose={() => setWhole(null)} wide>
      <DialogHead title={whole === 'new' ? 'Add a referral type' : whole.referral_type} sub={whole === 'new' ? 'Saved and confirmed by you. It applies to new triage.' : `Saving makes version ${whole.version + 1}. Referrals already triaged keep the version they used.`} onClose={() => setWhole(null)} />
      <RuleEditor initial={whole === 'new' ? emptyRuleForm() : ruleFormFrom(whole)} onCancel={() => setWhole(null)}
        onSave={async (form) => { if (whole === 'new') await createPracticeRule(ruleInput(form)); else await revisePracticeRule(whole.id, ruleInput(form)); setWhole(null); load() }} />
    </Dialog>}
  </div>
}

const TEXT_FIELDS = new Set(['good_fit', 'redirect', 'urgent_signals', 'preferences', 'exceptions', 'judgment', 'required', 'helpful'])

function EditRuleDialog({ target, voice, onClose, onSaved }: { target: EditTarget; voice: Voice; onClose: () => void; onSaved: () => void }) {
  const { type, row, sectionLabel } = target
  const { physician, doctor } = voice
  const [text, setText] = useState(row.raw ?? row.text)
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
      text: TEXT_FIELDS.has(row.field) || row.field === 'aliases' || row.field === 'modality_notes' ? text : null,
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
    <DialogHead title={title} sub={<span className="calm-label">{type.referral_type} · {sectionLabel}</span>} onClose={onClose} />
    {retiring ? <>
      <p className="ref-dialog-text">{scopeRow ? <>Stop using every rule for {lowerType} referrals? New triage won’t judge them against a rule until you add one again.</>
        : <>Retire “{row.text}”? New triage stops using it. Past triage keeps the version it used.</>} This is recorded with your name.</p>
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
            {siblings.map((other) => <option key={`${other.field}-${other.index}`} value={`${other.field}::${other.raw ?? other.text}`}>{other.text}</option>)}
          </select></label>}
      </> : <p className="agent-edit-readonly">{row.text}</p>}
      <dl className="agent-edit-facts">
        <div><dt>Applies to</dt><dd>{type.referral_type} referrals{row.layer === 'physician' ? (physician ? ', just you' : `, just ${doctor}`) : ', the whole practice'}</dd></div>
        <div><dt>Used in</dt><dd>{usedLine}</dd></div>
      </dl>
      {row.editable && <p className="agent-v2-hint">Saving makes version {row.version + 1}. Referrals already triaged keep the version they used; new triage uses the new one.{confirmed}</p>}
      {!row.editable && physician && <p className="agent-v2-hint">{row.layer === 'practice' ? 'Practice-wide: an admin physician changes it.' : 'Only its physician changes it.'}</p>}
      {!physician && <>
        <label className="ref-field"><span>Suggest a change to {doctor}</span><textarea rows={2} value={suggestion} onChange={(event) => { setSuggestion(event.target.value); setSent(false) }} disabled={busy}
          placeholder="e.g. Ask for the imaging report, not just the images" /></label>
        <p className="agent-v2-hint">It goes to {doctor} as a suggestion. Nothing changes unless {doctor} confirms it.</p>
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
  if (error && !review) return <div className="agent-v2-body"><p className="quiet-state error" role="alert">{error} <button type="button" className="calm-text-button" onClick={load}>Try again</button></p></div>
  if (!review) return <div className="agent-v2-body"><p className="quiet-state" role="status">Opening what your agent may do…</p></div>
  if (!review.available) return <div className="agent-v2-body"><p className="agent-v2-empty">This opens once {physician ? 'your agent is' : `${doctor}’s agent is`} set up.</p></div>
  const metrics = review.metrics
  const fit = metrics?.current_rules.dimensions.fit ?? metrics?.all_time.dimensions.fit
  const who = hasStaff ? `You always decide; ${staffName ?? 'your staff'} checks.` : 'You always decide.'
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
      return `Matched you completely on ${window.decided - differing} of ${window.decided} decisions${window === metrics?.current_rules ? ' since your current rules' : ''}.`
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
    if (cap.key === TRIAGE_KEY) return 'On isn’t available in the pilot yet: triage always stays a suggestion.'
    if (!cap.states?.includes('active') || cap.state === 'active' || !cap.eligibility || cap.eligibility.always_available) return null
    if (cap.practice_limit && cap.practice_limit !== 'active') return `Your practice allows this up to ${STATE_WORDS[cap.practice_limit]}.`
    const coverage = cap.eligibility.coverage
    const rule = settings ? `On unlocks after ${settings.min_shadow_days} days in shadow and ${settings.min_decided} decided referrals, for each referral type with at least ${settings.min_per_type}.` : ''
    if ((review.notices ?? []).some((notice) => notice.capability === cap.key)) return 'It went back to shadow recently. Read what changed above and look at Details before turning it on again.'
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
  return <div className="agent-v2-body">
    {physician ? <p className="agent-caps-explainer"><strong>Off</strong>: does nothing. <strong>Shadow</strong>: works quietly so you can compare. <strong>On</strong>: does the work for real, for a person to check. On is earned per referral type once shadow shows it matches you, and you turn it on yourself. Nothing is ever sent without a person.</p>
      : <p className="agent-caps-explainer"><strong>Off</strong>: does nothing. <strong>Shadow</strong>: works quietly so {doctor} can compare. <strong>On</strong>: does the work for real, for a person to check. On is earned per referral type once shadow shows it matches {doctor}, and {doctor} turns it on. Nothing is ever sent without a person.</p>}
    {(review.notices ?? []).filter((notice, index, all) => all.findIndex((other) => other.title === notice.title) === index).map((notice) => <div key={notice.id} className="agent-v2-note agent-notice" role="status">
      <span><strong>{notice.title}.</strong> {notice.detail} <span className="agent-v2-hint">· {formatDate(notice.created_at)}</span></span>
      {physician && <button type="button" className="calm-pill" disabled={busy} onClick={() => void act(() => acknowledgeCapabilityNotice(notice.id))}>Got it</button>}
    </div>)}
    <p className="agent-v2-hint agent-caps-status">{review.status?.shadow_since ? `In shadow since ${formatDate(review.status.shadow_since)}` : 'Not in shadow mode yet'} · {plural(review.status?.decided ?? 0, 'referral decided', 'referrals decided')}{active ? ` · ${review.status?.line}` : ''}
      {active && physician && <> · <button type="button" className="calm-text-button" disabled={busy} onClick={() => void act(pauseAllCapabilities)}>Pause everything</button></>}</p>
    {!physician && <p className="agent-v2-hint">Only {doctor} can change these.</p>}
    {actionError && <p className="quiet-state error" role="alert">{actionError}</p>}
    {cards.map((cap, index) => {
      const states = cap.key === TRIAGE_KEY ? ['off', 'shadow', 'active'] as CapabilityState[] : (cap.states ?? ['off', 'shadow', 'active'])
      const onLocked = cap.key === TRIAGE_KEY || !(cap.eligibility?.eligible || cap.eligibility?.always_available) || (cap.practice_limit !== undefined && cap.practice_limit !== 'active')
      const note = unlock(cap)
      return <section key={cap.key} className="agent-cap calm-in" style={{ animationDelay: `${index * 80}ms` }} aria-labelledby={`cap-${cap.key}-title`} id={`cap-${cap.key}`}>
        <div className="agent-cap-head">
          <h2 id={`cap-${cap.key}-title`}>{cap.name}</h2>
          {!physician ? <span className="agent-switch-state"><span className={`calm-dot ${cap.state === 'off' ? 'prepared' : 'done'}`} aria-hidden="true" />{STATE_WORDS[cap.state]}</span> : <div className="agent-switch" role="group" aria-label={`${cap.name}: mode`}>
            {states.map((state) => {
              const disabled = busy || (cap.key === TRIAGE_KEY && state !== 'shadow') || (state === 'active' && onLocked && cap.state !== 'active')
                || (cap.practice_limit !== undefined && state !== 'off' && ({ off: 0, shadow: 1, active: 2 }[state] > { off: 0, shadow: 1, active: 2 }[cap.practice_limit]))
              return <button key={state} type="button" aria-pressed={cap.state === state} disabled={disabled} className={cap.state === state ? 'on' : ''}
                aria-describedby={state === 'active' && note ? `cap-${cap.key}-unlock` : undefined} onClick={() => setState(cap, state)}>
                {state === 'active' && disabled && cap.state !== 'active' && <svg className="agent-lock" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.2" /><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" /></svg>}
                {STATE_WORDS[state]}{state === 'active' && disabled && cap.state !== 'active' ? <span className="sr-only"> (locked)</span> : null}</button>
            })}
          </div>}
        </div>
        <p className="agent-cap-text">{cap.description}</p>
        <p className="agent-cap-doing">{doing(cap)} {(physician || cap.key !== TRIAGE_KEY) && <button type="button" className="ns-link" onClick={() => setDetails(cap.key)} aria-label={`Details: ${cap.name}`}>Details</button>}</p>
        {note && <p className="agent-v2-hint" id={`cap-${cap.key}-unlock`}>{note}</p>}
      </section>
    })}
    <details className="agent-v2-fold">
      <summary>{physician ? 'Always yours' : `Always ${doctor}’s`}</summary>
      <p className="agent-v2-hint">These never become something the agent does.</p>
      <ul>{review.always_yours.map((line) => <li key={line}>{line}</li>)}</ul>
      {review.coming_later.length > 0 && <p className="agent-v2-hint">Coming later (not available yet): {review.coming_later.join(' · ')}.</p>}
    </details>
    {review.can_set_limits && <details className="agent-v2-fold">
      <summary>Practice-wide limits</summary>
      <p className="agent-v2-hint">As practice admin you can cap what any physician’s agent in this practice may do. Lowering a limit also lowers any physician above it, and that change is recorded.</p>
      <ul className="agent-limits">{review.capabilities.map((cap) => <li key={cap.key}><span>{cap.name}</span>
        <select aria-label={`Practice limit for ${cap.name}`} value={review.limits?.[cap.key] ?? 'active'} disabled={busy} onChange={(event) => void act(() => setCapabilityLimit(cap.key, event.target.value as CapabilityState))}>
          <option value="active">Allowed (physicians choose)</option><option value="shadow">Shadow at most</option><option value="off">Off for everyone</option></select></li>)}</ul>
    </details>}
    {detailCap && <CapabilityDetails cap={detailCap} review={review} voice={voice} busy={busy} navigate={navigate} onClose={() => setDetails(null)}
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
  </div>
}

const DIMENSION_WORDS: Record<AgreementDimension, string> = { fit: 'Accept, redirect or decline', priority: 'Priority', visit_type: 'Visit type', readiness: 'What was missing' }
const VALUE_WORDS: Record<string, string> = {
  strong: 'accept', possible: 'a closer look', outside_scope: 'redirect', unknown: 'your judgment', accept: 'accepted', redirect: 'redirected', decline: 'declined',
  routine: 'routine', soon: 'soon', urgent: 'urgent', in_person: 'in-person', econsult: 'eConsult', either: 'either', unspecified: 'not set',
}
const plain = (value: string | null) => (value ? VALUE_WORDS[value] ?? value : '—')

function CapabilityDetails({ cap, review, voice, busy, navigate, onClose, onResolve, onFrequency, onTurnOn }: {
  cap: CapabilityView; review: ActivationReview; voice: Voice; busy: boolean; navigate: Navigate; onClose: () => void
  onResolve: (flagId: string, note: string) => Promise<boolean>; onFrequency: (frequency: 'daily' | 'weekly') => void; onTurnOn: (() => void) | null
}) {
  const { physician } = voice
  const [windowKey, setWindowKey] = useState<'current_rules' | 'all_time'>('current_rules')
  const metrics = review.metrics
  const view = metrics?.[windowKey]
  const go = (referralId: string) => { onClose(); navigate(pilotPaths.referral(referralId)) }
  const gaps = review.capabilities.find((item) => item.key === 'auto_draft_requests')?.eligibility?.coverage.gaps ?? cap.eligibility?.coverage.gaps ?? []
  const since = review.status?.shadow_since
  return <Dialog label={cap.name} onClose={onClose} wide>
    <DialogHead title={cap.name} sub={`${STATE_WORDS[cap.state]}${since ? ` · in shadow since ${formatDate(since)}` : ''}${cap.eligibility?.eligible && cap.state !== 'active' ? ' · ready for you to turn on' : ''}`} onClose={onClose} />
    {cap.key === TRIAGE_KEY && metrics && view && <>
      <div className="agent-segmented" role="group" aria-label="Which decisions">
        <button type="button" aria-pressed={windowKey === 'current_rules'} className={windowKey === 'current_rules' ? 'on' : ''} onClick={() => setWindowKey('current_rules')}>Since your current rules</button>
        <button type="button" aria-pressed={windowKey === 'all_time'} className={windowKey === 'all_time' ? 'on' : ''} onClick={() => setWindowKey('all_time')}>All time</button>
      </div>
      <h3 className="calm-label ref-dialog-label">What it would have done</h3>
      <ul className="agent-plain-list">{(Object.keys(DIMENSION_WORDS) as AgreementDimension[]).map((dimension) => {
        const tally = view.dimensions[dimension]
        return <li key={dimension}><span>{DIMENSION_WORDS[dimension]}</span><span>{tally.of ? `agreed on ${tally.agreed} of ${tally.of}${tally.percent !== null ? ` (${tally.percent}%)` : ''}` : 'nothing to compare yet'}{tally.deferred ? ` · ${tally.deferred} left to your judgment` : ''}</span></li>
      })}
        <li><span>Your correction vs a newer rule</span><span>{metrics.conflict_choices.keep_correction + metrics.conflict_choices.apply_rule === 0 ? 'none yet' : `kept your correction ${metrics.conflict_choices.keep_correction}, followed the rule ${metrics.conflict_choices.apply_rule}`}</span></li></ul>
      <p className="ref-sub">{plural(view.decided, 'decided referral', 'decided referrals')} in this view. A percentage appears once there are {metrics.min_for_percent} to compare; there is no overall score.</p>
      <h3 className="calm-label ref-dialog-label">Where you disagreed</h3>
      {metrics.disagreements.filter((item) => windowKey === 'all_time' || item.current).length === 0 ? <p className="ref-dialog-text">Nowhere yet.</p>
        : <ul className="agent-plain-list">{metrics.disagreements.filter((item) => windowKey === 'all_time' || item.current).slice(0, 20).map((item) => <li key={`${item.referral_id}-${item.dimension}`}>
          <a href={pilotPaths.referral(item.referral_id)} onClick={(event) => { event.preventDefault(); go(item.referral_id) }}>{item.patient_name ?? 'Referral'} · {item.referral_type}</a>
          <span>{DIMENSION_WORDS[item.dimension]}: it said {plain(item.agent_said)}, you {item.dimension === 'fit' ? '' : 'kept '}{plain(item.physician_did)}{item.rule ? ` · ${item.rule.referral_type} rule v${item.rule.version}` : ''}{item.learning ? ` · a learning was ${item.learning.status} from this` : ''}</span></li>)}</ul>}
      {(metrics.possible_not_accepted ?? []).length > 0 && <>
        <h3 className="calm-label ref-dialog-label">“A closer look” you declined or redirected</h3>
        <p className="ref-sub">These left room for a decline, so they count as neither agreement nor disagreement.</p>
        <ul className="agent-plain-list">{(metrics.possible_not_accepted ?? []).slice(0, 20).map((item) => <li key={`${item.referral_id}-possible`}>
          <a href={pilotPaths.referral(item.referral_id)} onClick={(event) => { event.preventDefault(); go(item.referral_id) }}>{item.patient_name ?? 'Referral'} · {item.referral_type}</a><span>you {plain(item.physician_did)}</span></li>)}</ul>
      </>}
      <h3 className="calm-label ref-dialog-label">Not enough cases yet</h3>
      <p className="ref-dialog-text">{gaps.length ? `${gaps.join(', ')} ${gaps.length === 1 ? 'has' : 'have'} fewer than ${review.settings?.min_per_type ?? 3} decisions, so ${gaps.length === 1 ? 'it stays' : 'they stay'} in shadow even if something is turned on.` : 'Every referral type you’ve decided has enough cases to compare.'}</p>
    </>}
    {cap.key !== TRIAGE_KEY && <>
      <p className="ref-dialog-text">{cap.description}</p>
      {(cap.shadow_examples ?? []).length > 0 && <>
        <h3 className="calm-label ref-dialog-label">What it would have {cap.key === 'auto_draft_requests' ? 'drafted' : 'done'}, most recent</h3>
        <ul className="agent-plain-list">{(cap.shadow_examples ?? []).map((example) => <li key={example.recommendation_id}><span>{example.patient_name ?? 'A referral'}: {example.items.join(', ')}</span>
          <span>{formatDate(example.created_at)} · not sent</span></li>)}</ul>
      </>}
      {cap.will.length > 0 && <><h3 className="calm-label ref-dialog-label">What it will do</h3><ul className="ref-why">{cap.will.map((line) => <li key={line}>{line}</li>)}</ul></>}
      {cap.never.length > 0 && <><h3 className="calm-label ref-dialog-label">What it will never do</h3><ul className="ref-why">{cap.never.map((line) => <li key={line}>{line}</li>)}</ul></>}
      {cap.eligibility && !cap.eligibility.always_available && <>
        <h3 className="calm-label ref-dialog-label">Not enough cases yet</h3>
        <p className="ref-dialog-text">{cap.eligibility.coverage.gaps.length ? `${cap.eligibility.coverage.gaps.join(', ')}: fewer than ${cap.eligibility.coverage.min_per_type} decisions, so they stay in shadow even if you turn this on.` : 'Every referral type you’ve decided has enough cases.'}</p>
        {!cap.eligibility.eligible && cap.eligibility.reasons.length > 0 && <p className="ref-sub">Not yet: {cap.eligibility.reasons.join('; ')}.</p>}
      </>}
      {cap.key === 'learning_questions' && cap.state === 'active' && physician && <label className="ref-field"><span>How often</span>
        <select value={cap.config?.frequency ?? 'daily'} disabled={busy} onChange={(event) => onFrequency(event.target.value as 'daily' | 'weekly')}>
          <option value="daily">At most one a day</option><option value="weekly">At most one a week</option></select></label>}
      {(cap.flags ?? []).length > 0 && <>
        <h3 className="calm-label ref-dialog-label">“This was wrong” flags</h3>
        {(cap.flags ?? []).some((flag) => flag.blocking) && <p className="ref-sub">Resolve each flag with a short note before this can be turned back on.</p>}
        <ul className="agent-plain-list">{(cap.flags ?? []).map((flag) => <FlagRow key={flag.id} flag={flag} busy={busy} physician={physician} onResolve={onResolve} />)}</ul>
      </>}
      {cap.updated_at && <p className="ref-sub">Last changed{cap.updated_by_name ? ` by ${cap.updated_by_name}` : ''} · {formatDate(cap.updated_at)}</p>}
    </>}
    <div className="ref-dialog-actions agent-details-actions"><button type="button" className="calm-pill" onClick={onClose}>Close</button>
      {onTurnOn && <button type="button" className="calm-pill primary" onClick={onTurnOn}>Turn on</button>}</div>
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
  if (!preview || !draft) return <div className="agent-v2-body">{error ? <p className="quiet-state error" role="alert">{error}</p> : <p className="quiet-state" role="status">Opening the public agent…</p>}</div>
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
    catch (err) { setTurns((current) => [...current, { role: 'agent', text: errorText(err, 'It couldn’t answer just now. Try again.') }]) }
    finally { setAsking(false) }
  }
  const firstType = types.find((type) => type.shared)?.name
  const chips = ['What should I include?', ...(firstType ? [`Do you see ${firstType.charAt(0).toLowerCase() + firstType.slice(1)}?`] : []), 'How do I refer?', 'Do you offer eConsults?'].slice(0, 3)
  return <div className="agent-v2-body agent-public">
    <p className="agent-v2-lead">The version of {physician ? 'your' : `${doctor}’s`} agent that referring offices can talk to before they send a referral. It only knows what {physician ? 'you choose' : `${doctor} chooses`} to share here, and never anything about patients.</p>
    <div className="agent-public-layout">
      <aside className="agent-public-side" aria-label="What it shares">
        <p className="agent-public-status"><span className={`calm-dot ${published ? 'done' : 'prepared'}`} aria-hidden="true" />{statusLine}</p>
        <h2 className="calm-label">What it shares</h2>
        {types.length === 0 ? <p className="agent-v2-hint">Confirm referral rules first.</p>
          : physician ? <ul className="agent-public-types">{types.map((type) => <li key={type.name}><label>
            <input type="checkbox" checked={type.shared} disabled={busy}
              onChange={(event) => void run(async () => { for (const rule of type.rules) await setRulePublishable(rule.id, event.target.checked) }, true)} />{type.name}</label></li>)}</ul>
          // Staff read what is shared; the choice is the physician's (never shown as disabled controls).
          : <p className="agent-public-link">{types.filter((type) => type.shared).map((type) => type.name).join(', ') || 'Nothing shared yet.'}</p>}
        <p className="agent-v2-hint">For each type: what {physician ? 'you see' : `${doctor} sees`} and what to include. Never urgency signals, “always comes to you” rules or anything unconfirmed.</p>
        {physician ? <><label className="calm-label agent-public-label" htmlFor="public-intro">One-line introduction</label>
          <textarea id="public-intro" className="agent-public-input" rows={2} value={draft.intro} onChange={set('intro')} disabled={busy} /></>
          : <><h2 className="calm-label agent-public-label">One-line introduction</h2><p className="agent-public-link">{draft.intro || '—'}</p></>}
        <h2 className="calm-label agent-public-label">Link</h2>
        <p className="agent-public-link">{published ? <a href={pilotPaths.publicPage(preview.slug)} target="_blank" rel="noreferrer">{publicUrl.replace(/^https?:\/\//, '')}</a> : publicUrl.replace(/^https?:\/\//, '')}</p>
        {physician && <details className="agent-v2-fold agent-public-more">
          <summary>More on the page</summary>
          <label className="ref-field"><span>Page address</span><input value={draft.slug} onChange={set('slug')} disabled={busy} /></label>
          <label className="ref-field"><span>Locations, one per line</span><textarea rows={2} value={draft.locations} onChange={set('locations')} disabled={busy} /></label>
          <label className="ref-field"><span>Hours</span><input value={draft.hours} onChange={set('hours')} disabled={busy} /></label>
          <label className="ref-field"><span>Insurance information</span><textarea rows={2} value={draft.insurance} onChange={set('insurance')} disabled={busy} /></label>
          <label className="ref-field"><span>How to refer</span><textarea rows={2} value={draft.how_to_refer} onChange={set('how_to_refer')} disabled={busy} /></label>
          <button type="button" className="calm-pill" disabled={busy || !unsaved} onClick={() => void run(saveSettings)}>Save draft</button>
        </details>}
        {unsaved && <p className="agent-v2-hint" role="status">Unsaved changes. The chat answers from what’s saved; Publish saves them too.</p>}
        {error && <p className="quiet-state error" role="alert">{error}</p>}
        {physician ? <div className="agent-public-actions">
          <button type="button" className="calm-pill primary" disabled={busy} onClick={() => void run(saveThenPublish)}>{published ? 'Publish update' : 'Publish'}</button>
          {published && <button type="button" className="calm-text-button" disabled={busy} onClick={() => void run(unpublishPublicProfile)}>Unpublish</button>}
        </div> : <p className="agent-v2-hint">Only {doctor} publishes this page.</p>}
      </aside>
      <section className="agent-public-chat" aria-labelledby="public-chat-title">
        <div className="agent-public-chat-head">
          <h2 id="public-chat-title">Talk to it as a referring office</h2>
          <p>Exactly what an office would get from what’s shared{published && !preview.unpublished_changes ? '' : ' once you publish'}. Try the questions they’d ask.</p>
        </div>
        <div className="agent-public-thread" aria-live="polite" ref={thread}>
          {turns.length === 0 && <p className="agent-v2-hint">It answers only from the published page. When something isn’t there, it says so and gives the practice’s phone number.</p>}
          {turns.map((turn, index) => turn.role === 'office'
            ? <p key={index} className="agent-public-q">{turn.text}</p>
            : <p key={index} className="agent-public-a">{turn.text}</p>)}
          {asking && <p className="agent-v2-hint" role="status">Answering…</p>}
          <div ref={end} />
        </div>
        <div className="agent-public-chips">{chips.map((chip) => <button key={chip} type="button" className="calm-chip" disabled={asking} onClick={() => void ask(chip)}>{chip}</button>)}</div>
        <form className="agent-public-ask" onSubmit={(event) => { event.preventDefault(); void ask(question) }}>
          <label htmlFor="public-try" className="sr-only">Ask as a referring office</label>
          <input id="public-try" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask what an office would ask…" autoComplete="off" maxLength={500} />
          <button type="submit" className="calm-send" aria-label="Send" disabled={asking || question.trim().length < 2}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" /></svg></button>
        </form>
      </section>
    </div>
    <details className="agent-v2-fold agent-public-preview">
      <summary>See the page as offices see it</summary>
      <p className="agent-v2-hint">Preview: exactly what Publish would make public. Internal notes, urgency signals, unpublished rules and all referral data stay private.</p>
      <div className="pilot-public-preview"><PublicProfileView profile={preview.draft_snapshot} slug={preview.slug} preview /></div>
    </details>
    {status.role === null && null}
  </div>
}

export type { Proposal, ReactNode }
