import { useEffect, useState, type FormEvent } from 'react'
import laminaLogo from './assets/lamina-logo-source.png'
import { askLamina } from './quiet/AskLamina.tsx'
import { fullDateLabel } from './quiet/dates.ts'
import { ApiError } from './api.ts'
import {
  answerLearningQuestion, clarifyProposal, confirmProposal, createPracticeRule, getPilotMetrics, getPracticeRules,
  getPublicProfilePreview, getTeaching, listReferrals, publishPublicProfile, rejectProposal, retirePracticeRule,
  revisePracticeRule, savePublicProfileSettings, setRulePublishable, teachAgent, unpublishPublicProfile,
  type LearningQuestion, type MetricSection, type Modality, type PilotMetrics, type PilotStatus, type PracticeRule,
  type Proposal, type PublicProfilePreview, type ReferralSummary,
  getLearningSummary, getRepresentation, type LearningSummary, type Representation,
} from './pilotApi.ts'
import {
  AGENT_TABS, emptyRuleForm, isClosed, MODALITY_LABELS, physicianLabel, pilotErrorCopy, layerNote, lifecycleLine, representationItemText, pilotPaths, proposalLines,
  representationGroups, representationPortrait, ruleFormFrom, ruleInput, setupProgressLine,
  itemKindEffect, itemKindLabel, TOPIC_LABELS, type AgentTab, type RuleForm, type Voice,
} from './pilotState.ts'
import { useOnPilotDataChange } from './pilotSync.ts'
import { PageLoading } from './pilotUi.tsx'
import { PublicProfileView } from './PublicPages.tsx'
import { ReadinessTab } from './PilotReadiness.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
// Calm pass: dates in the PRACTICE's time zone (quiet/dates.ts), like Home, Patients and Activity.
const formatDate = (iso: string | null | undefined) => iso ? fullDateLabel(iso) : '—'
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/* ------------------------------------------------------------------ teach */

function ProposalSummary({ proposal, voice = { physician: true, doctor: 'the physician' } }: { proposal: Proposal; voice?: Voice }) {
  const lines = proposalLines(proposal.content)
  // Whose words these are, and who confirms — in the reader's voice.
  const fromStaff = proposal.suggested_by_role === 'staff'
  // Run 2: "your" only when the reader wrote it. A practice-wide learning seen by another physician
  // names its author, or (learned from corrections) says it came from the practice's corrections.
  const someoneElses = voice.physician && proposal.mine === false && proposal.by_you === false
  const whose = someoneElses ? (proposal.author_name ? `${proposal.author_name}’s` : 'a colleague’s') : voice.physician ? 'your' : `${voice.doctor}’s`
  const origin = proposal.source === 'onboarding' ? `From ${whose} setup answer`
    : proposal.source === 'correction_pattern' ? (someoneElses ? 'Learned from repeated corrections in the practice' : `Learned from ${whose} repeated corrections`)
    : fromStaff ? `From ${proposal.suggested_by_name ?? 'a staff member'}’s suggestion` : `From ${whose} instruction`
  const pending = someoneElses && proposal.can_confirm === false ? 'not active until an admin physician confirms'
    : voice.physician ? 'not active until you confirm' : `not active until ${voice.doctor} confirms`
  return <div className="pilot-proposal-body">
    {/* A person's words are quoted; text Lamina drafted from a correction pattern is not, and
        its values are shown in plain language. */}
    {proposal.source === 'correction_pattern'
      ? <p className="pilot-proposal-basis">{proposal.source_text.replace(/\bin_person\b/g, 'in-person').replace(/\beconsult\b/g, 'eConsult')}</p>
      : <p className="pilot-quote">“{proposal.source_text}”</p>}
    {proposal.structured
      ? <><p><strong>Drafted as a rule:</strong> for <em>{proposal.referral_type === 'Unassigned' ? 'which referral type?' : proposal.referral_type}</em> referrals —</p><ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul></>
      : <p className="muted-note">I couldn’t turn this into a structured rule, so I kept it as a note. {voice.physician ? 'Edit it into a rule if you want me to act on it.' : `Only ${voice.doctor} can turn it into a rule.`}</p>}
    {/* What was NOT turned into a rule (negations, exceptions, vague recency) — check before confirming. */}
    {(proposal.review_notes ?? []).length > 0 && <div className="pilot-panel"><p><strong>Check before confirming</strong></p><ul>{(proposal.review_notes ?? []).map((note) => <li key={note}>{note}</li>)}</ul></div>}
    {proposal.content.modality_notes && <p className="muted-note">Kept as a note (not applied by triage): {proposal.content.modality_notes}</p>}
    {/* What it's based on, in words -- never a bare percentage. */}
    {proposal.suggested && <p><span className="pilot-suggested-tag">Suggested</span> <span className="muted-note">A common {proposal.referral_type} referral type for your specialty — confirm it only if it fits you.</span></p>}
    {proposal.suggested_by_role === 'staff' && <p><span className="pilot-suggested-tag">Staff suggestion</span> <span className="muted-note">Suggested by {proposal.suggested_by_name ?? 'a staff member'}. It changes nothing unless a physician confirms it.</span></p>}
    <p className="muted-note">{proposal.source === 'onboarding' ? `${origin} · ${pending}`
      : `${origin}${proposal.source === 'correction_pattern' && proposal.basis ? ` · ${proposal.basis}` : ''} · ${pending}`}</p>
  </div>
}

export function ProposalCard({ proposal, referralTypes, onChange, extraActions }: { proposal: Proposal; referralTypes: string[]; onChange: () => void; extraActions?: React.ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState('')
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<RuleForm>(() => ruleFormFrom({ referral_type: proposal.referral_type === 'Unassigned' ? '' : proposal.referral_type, content: proposal.content }))
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await action(); onChange() } catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(false) }
  }
  const set = (key: keyof RuleForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((current) => ({ ...current, [key]: event.target.value }))
  return <section className="pilot-card pilot-proposal">
    <ProposalSummary proposal={proposal} />
    {proposal.clarification && <div className="pilot-panel">
      <h3>{proposal.clarification.question}</h3>
      <div className="pilot-actions">{proposal.clarification.options.map((option) => <button key={option} className="button-secondary" disabled={busy} onClick={() => void run(() => clarifyProposal(proposal.id, option))}>{option}</button>)}</div>
      <div className="pilot-inline-form"><label><span>Or name a new referral type</span><input value={answer} onChange={(event) => setAnswer(event.target.value)} disabled={busy} /></label>
        <button className="text-button" disabled={busy || !answer.trim()} onClick={() => void run(() => clarifyProposal(proposal.id, answer.trim()))}>Use this type</button></div>
    </div>}
    {editing && <div className="pilot-panel auth-form pilot-form">
      <label><span>Referral type</span><input list="pilot-teach-types" value={form.referralType} onChange={set('referralType')} /></label>
      <datalist id="pilot-teach-types">{referralTypes.map((type) => <option key={type} value={type} />)}</datalist>
      <label><span>Required — one per line; each item’s own time window after “|” (e.g. “Recent lab result | 90”)</span><textarea rows={3} value={form.required} onChange={set('required')} /></label>
      <label><span>Helpful but not required — one per line, optional “| days”</span><textarea rows={2} value={form.helpful} onChange={set('helpful')} /></label>
      <label><span>Urgency signals — one per line</span><textarea rows={2} value={form.urgent} onChange={set('urgent')} /></label>
      <label><span>Also called — other names for this referral type, one per line</span><textarea rows={2} value={form.aliases} onChange={set('aliases')} /></label>
      <label><span>Note (not used by triage)</span><input value={form.note} onChange={set('note')} /></label>
      <label><span>Scope</span><select value={form.scopePolicy} onChange={set('scopePolicy')}><option value="">Not stated</option><option value="accept">I see these</option><option value="out_of_scope">Out of scope</option><option value="case_by_case">I decide case by case</option></select></label>
      <label><span>Preferences (suggested only, never block) — one per line</span><textarea rows={2} value={form.preferences} onChange={set('preferences')} /></label>
      <label><span>Exceptions (kept as notes, not applied) — one per line</span><textarea rows={2} value={form.exceptions} onChange={set('exceptions')} /></label>
      <label><span>Decisions you keep for yourself — one per line</span><textarea rows={2} value={form.judgment} onChange={set('judgment')} /></label>
      <label><span>Outside scope — one per line</span><textarea rows={2} value={form.outsideScope} onChange={set('outsideScope')} /></label>
      <label><span>Good fit — one per line</span><textarea rows={2} value={form.goodFit} onChange={set('goodFit')} /></label>
      <label><span>Default modality</span><select value={form.modality} onChange={set('modality')}>{Object.entries(MODALITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <div className="onboarding-actions"><button className="button-primary" disabled={busy || !form.referralType.trim()} onClick={() => void run(() => confirmProposal(proposal.id, ruleInput(form)))}>Confirm edited rule</button><button className="text-button" onClick={() => setEditing(false)}>Cancel</button></div>
    </div>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {!editing && <div className="pilot-actions">
      {proposal.structured && !proposal.clarification && <button className="button-primary" disabled={busy} onClick={() => void run(() => confirmProposal(proposal.id))}>Confirm</button>}
      <button className="button-secondary" disabled={busy} onClick={() => setEditing(true)}>Edit</button>
      <button className="text-button" disabled={busy} onClick={() => void run(() => rejectProposal(proposal.id))}>Reject</button>
      {extraActions}
    </div>}
  </section>
}

export function QuestionCard({ question, onChange, proposal, referralTypes = [] }: {
  question: LearningQuestion; onChange: () => void
  /** The drafted rule the question is about: shown HERE, once (not again as a pending card). */
  proposal?: Proposal; referralTypes?: string[]
}) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [depends, setDepends] = useState(false)
  const [error, setError] = useState('')
  const answer = async (value: 'yes' | 'depends' | 'ignore') => {
    setBusy(true); setError('')
    try { await answerLearningQuestion(question.id, value, note); onChange() } catch (err) { setError(errorText(err, 'Could not save your answer.')) } finally { setBusy(false) }
  }
  return <section className="agent-learned-this-week-card pilot-question">
    <p className="eyebrow">A question from your agent</p>
    <h3 className="pilot-question-text">{question.question}</h3>
    <p className="muted-note">I’ll ask at most one question like this a day. Nothing changes unless you say yes.</p>
    {proposal && <div className="pilot-question-draft"><ProposalSummary proposal={proposal} /></div>}
    {depends && <label className="pilot-inline-label"><span>When does it apply? (optional)</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="pilot-actions">
      <button className="button-primary" disabled={busy} onClick={() => void answer('yes')}>Yes</button>
      {proposal && <button className="button-secondary" disabled={busy} onClick={() => setEditing((value) => !value)} aria-expanded={editing}>{editing ? 'Close' : 'Edit'}</button>}
      {!depends ? <button className="button-secondary" disabled={busy} onClick={() => setDepends(true)}>Not always / Depends</button>
        : <button className="button-secondary" disabled={busy} onClick={() => void answer('depends')}>Save “depends”</button>}
      <button className="text-button" disabled={busy} onClick={() => void answer('ignore')}>Ignore</button>
    </div>
    {editing && proposal && <ProposalCard proposal={proposal} referralTypes={referralTypes} onChange={onChange} />}
  </section>
}

// Staff see the same tab as a read-only view of what the agent is allowed to do.
const tabLabel = (tab: AgentTab, physician: boolean) => ({ overview: 'Overview', teach: physician ? 'Train' : 'Suggest', rules: 'Rules', readiness: physician ? 'Readiness' : 'Capabilities' })[tab]

/** My Agent, in the demo's structure: agent hero, Overview / Train / Rules tabs. Overview
 * follows the demo's order — learning band, current representation, the agent's real
 * recent work, what it learned this week, then the detailed representation. Every learning
 * count comes from ONE backend summary (`/representation/summary`). */
export function AgentPage({ status, navigate, tab }: { status: PilotStatus; navigate: Navigate; tab: AgentTab }) {
  const [teaching, setTeaching] = useState<Awaited<ReturnType<typeof getTeaching>> | null>(null)
  const [rules, setRules] = useState<PracticeRule[] | null>(null)
  const [referrals, setReferrals] = useState<ReferralSummary[] | null>(null)
  const [weekly, setWeekly] = useState<string | null>(null)
  const [summary, setSummary] = useState<LearningSummary | null>(null)
  const [representation, setRepresentation] = useState<Representation | null>(null)
  const [error, setError] = useState('')
  const physician = status.role === 'physician'
  const loadTeaching = () => getTeaching().then(setTeaching).catch((err) => setError(errorText(err, 'Could not load your agent')))
  const loadRules = () => getPracticeRules().then(setRules).catch((err) => setError(errorText(err, 'Could not load rules')))
  const loadRepresentation = () => {
    getLearningSummary().then(setSummary).catch((err) => setError(errorText(err, 'Could not load what your agent learned')))
    getRepresentation().then(setRepresentation).catch((err) => setError(errorText(err, 'Could not load your representation')))
  }
  const reload = () => { void loadTeaching(); void loadRules(); loadRepresentation() }
  useEffect(() => {
    reload()
    listReferrals().then(setReferrals).catch(() => setReferrals([]))
    if (physician) getPilotMetrics().then((data) => setWeekly(data.weekly.text)).catch(() => setWeekly(null))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Proposals confirmed from chat, Home, or here: every view re-reads the backend.
  useOnPilotDataChange(() => { reload(); listReferrals().then(setReferrals).catch(() => undefined) })
  const practice = status.practice
  const lifecycle = summary?.lifecycle
  const trainBadge = summary ? summary.counts.pending_learnings + summary.counts.open_questions : 0
  const doctor = physicianLabel(status.physician_name)
  return <main className="page-shell agent-page pilot-agent-page">
    <section className="agent-identity" aria-label={physician ? 'Your agent' : `${doctor}’s agent`}>
      <span className="agent-identity-mark" aria-hidden="true"><span className="brand-symbol"><img src={laminaLogo} alt="" /></span></span>
      <div>
        <p className="eyebrow">{physician ? 'Your physician agent' : `${doctor}’s agent`}</p>
        <h1>{practice?.name ?? 'Your practice'}</h1>
        <p className="agent-identity-line">{practice?.specialty ? `${practice.specialty} · ` : ''}{physician
          ? 'Represents how you and your practice work. It recommends; you decide.'
          : `Represents how ${doctor} and the practice work. It recommends; ${doctor} decides. You can suggest changes for ${doctor} to confirm.`}</p>
        {lifecycle?.label && <p className="pilot-lifecycle-line agent-status-line"><span className={`pilot-lifecycle-dot state-${lifecycle.state ?? 'none'}`} aria-hidden="true" />{lifecycleLine(lifecycle, { physician, doctor })}</p>}
      </div>
    </section>
    <nav className="agent-tabs" aria-label="My Agent sections">{AGENT_TABS.map((item) => <button key={item} className={tab === item ? 'active' : ''} aria-current={tab === item ? 'page' : undefined} onClick={() => navigate(pilotPaths.agentTab(item))}>{tabLabel(item, physician)}{item === 'teach' && trainBadge > 0 ? ` · ${trainBadge}` : ''}</button>)}</nav>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {tab === 'overview' && <AgentOverview status={status} navigate={navigate} rules={rules} summary={summary} representation={representation} referrals={referrals} weekly={weekly} />}
    {tab === 'teach' && <TeachTab physician={physician} doctor={doctor} data={teaching} summary={summary} navigate={navigate} onChange={reload} />}
    {tab === 'rules' && <RulesTab physician={physician} rules={rules} onChange={reload} />}
    {tab === 'readiness' && <ReadinessTab physician={physician} doctor={doctor} navigate={navigate} />}
  </main>
}

function AgentOverview({ status, navigate, rules, summary, representation, referrals, weekly }: {
  status: PilotStatus; navigate: Navigate; rules: PracticeRule[] | null; summary: LearningSummary | null
  representation: Representation | null; referrals: ReferralSummary[] | null; weekly: string | null
}) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  // Staff read the physician's agent in the third person.
  const whose = physician ? 'your' : `${doctor}’s`
  if (!rules || !summary || !representation) return <PageLoading label="Opening your agent…" />
  const lifecycle = summary.lifecycle
  const open = (referrals ?? []).filter((item) => !isClosed(item.status))
  const triaged = (referrals ?? []).filter((item) => item.fit !== null)
  // Only claim "triaged against the confirmed representation" when something is confirmed.
  const hasConfirmed = representation.types.some((type) => representationGroups(type).confirmed.length > 0)
  const { counts } = summary
  const triagedLine = !referrals ? null : referrals.length === 0
    ? 'No referrals yet: this fills in once your practice enters or receives its first referral.'
    : hasConfirmed
      ? `${plural(triaged.length, 'referral triaged', 'referrals triaged')} against ${whose} confirmed representation · ${plural(open.length, 'open now', 'open now')}${open.filter((item) => item.status === 'needs_information').length ? ` · ${plural(open.filter((item) => item.status === 'needs_information').length, 'waiting on the referring office', 'waiting on the referring office')}` : ''}`
      : `${plural(referrals.length, 'referral recorded', 'referrals recorded')}, not judged against a representation (nothing is confirmed yet).`
  return <div className="agent-overview-v3">
    {/* Resume entry: the one "your move" while the agent doesn't represent the physician yet. */}
    {physician && lifecycle.state === 'initializing' && <section className="pilot-setup-resume" aria-label="Agent setup">
      <div><p className="eyebrow">Set up your agent</p>
        <h2>Finish telling your agent how you practise</h2>
        <p>{setupProgressLine(lifecycle)}. Until you confirm it, your agent records referrals but doesn’t represent you.</p></div>
      <button className="button-primary" onClick={() => navigate(pilotPaths.setup(lifecycle.next_stage ?? 'review'))}>Continue setup <span>→</span></button>
    </section>}
    {triagedLine && <p className="agent-activity-line">{triagedLine}{weekly ? <> · <button type="button" className="text-button" onClick={() => navigate(pilotPaths.metrics)}>This week’s metrics</button></> : null}
      {referrals && referrals.length > 0 && <> · <button type="button" className="text-button" onClick={() => navigate(pilotPaths.patients)}>Patients</button></>}</p>}

    <section className="agent-section" aria-labelledby="agent-represents">
      <h2 id="agent-represents">{physician ? 'How your agent currently represents you' : `How ${doctor}’s agent currently represents the practice`}</h2>
      <p className="agent-portrait-text">{representationPortrait(status.practice, representation)}</p>
      <p className="page-intro">{physician
        ? 'Built only from what you confirmed. Requirements and scope drive triage; preferences and your judgment shape suggestions and explanations. Every recommendation cites the version it used.'
        : `Built only from what ${doctor} confirmed. Requirements and scope drive triage; preferences and ${doctor}’s judgment shape suggestions and explanations. Every recommendation cites the version it used.`}</p>
      <PracticeRepresentation representation={representation} navigate={navigate} physician={physician} doctor={doctor} />
    </section>

    <section className="agent-section" aria-labelledby="agent-learned">
      <h2 id="agent-learned">{physician ? 'Learned recently, and open questions' : `What ${doctor}’s agent learned recently`}</h2>
      {/* Every number here comes from the one summary endpoint -- the same one Home and the Train badge use. */}
      <ul className="pilot-learned-counts" aria-label="This week">
        <li><strong>{counts.confirmed_this_week}</strong> newly confirmed this week</li>
        <li><strong>{counts.pending_learnings}</strong> pending {counts.pending_learnings === 1 ? 'learning' : 'learnings'}</li>
        <li><strong>{counts.open_questions}</strong> {counts.open_questions === 1 ? 'question' : 'questions'} for {physician ? 'today' : `${doctor} today`}</li>
        {counts.queued_questions > 0 && <li><strong>{counts.queued_questions}</strong> queued</li>}
      </ul>
      {counts.queued_questions > 0 && <p className="muted-note">{physician ? 'Your agent asks' : `The agent asks ${doctor}`} one question a day; {plural(counts.queued_questions, 'more question waits', 'more questions wait')} for the coming days.</p>}
      {summary.confirmed_this_week.length > 0 && <ul className="learned-this-week-list">{summary.confirmed_this_week.slice(0, 5).map((item) => <li key={item.rule_id}>
        <span>{item.referral_type} — version {item.version} confirmed {formatDate(item.confirmed_at)}{item.layer === 'physician' ? ' · just you' : ''}</span>
        <button type="button" className="text-button" onClick={() => navigate(pilotPaths.agentTab('rules'))}>{physician ? 'Review →' : 'View →'}</button>
      </li>)}</ul>}
      {counts.pending_learnings + counts.open_questions === 0 && counts.confirmed_this_week === 0
        && <p className="muted-note">{physician ? 'Nothing new this week, and nothing needs your input right now.' : `Nothing new this week, and nothing is waiting for ${doctor}.`}</p>}
    </section>

    <section className="agent-entry-points" aria-label={physician ? 'Work with your agent' : `Work with ${doctor}’s agent`}>
      <button type="button" className="agent-entry" onClick={() => navigate(pilotPaths.agentTab('teach'))}>
        <strong>{physician ? 'Train' : 'Suggest'}{counts.pending_learnings + counts.open_questions > 0 ? ` · ${counts.pending_learnings + counts.open_questions} waiting` : ''}</strong>
        <span>{physician ? 'Review what it learned from your corrections, answer its questions, or teach it directly.' : `Suggest something; it stays a suggestion until ${doctor} confirms it.`}</span>
      </button>
      <button type="button" className="agent-entry" onClick={() => askLamina(navigate, physician ? 'How would you triage a new referral that’s missing recent labs?' : 'How would the agent triage a new referral that’s missing recent labs?', 'agent', null, false)}>
        <strong>Test</strong>
        <span>Ask it how it would handle a case; it answers from {whose} confirmed statements, in the conversation.</span>
      </button>
      <button type="button" className="agent-entry" onClick={() => navigate(pilotPaths.agentTab('readiness'))}>
        <strong>Readiness</strong>
        <span>What it may do on {physician ? 'your' : `${doctor}’s`} behalf, and how it has done in shadow mode.</span>
      </button>
    </section>
  </div>
}

/** The demo's practice-representation sections, fed by the confirmed representation only:
 * statements grouped by referral type, each labelled with its kind, plus honest unknowns. */
function PracticeRepresentation({ representation, navigate, physician, doctor }: { representation: Representation; navigate: Navigate; physician: boolean; doctor: string }) {
  // Role-aware: staff read the physician's statements about the physician.
  const voice = { physician, doctor }
  const types = representation.types.filter((type) => representationGroups(type).confirmed.length > 0)
  if (!types.length) return <p className="agent-empty-note">Nothing confirmed yet, so your agent can record referrals but can’t judge fit or completeness.{physician && <> <button type="button" className="text-button" onClick={() => navigate(pilotPaths.setup())}>Start setup →</button></>}</p>
  return <div className="practice-tab">
    <section className="practice-section practice-section-focus">
      <h3 className="practice-section-heading">Referral types</h3>
      <div className="practice-chip-group prominent pilot-representation-chips">{types.map((type) => <span className="practice-chip" key={type.referral_type}>{type.referral_type}{type.scope_policy === 'out_of_scope' ? ' · out of scope' : type.scope_policy === 'case_by_case' ? ' · case by case' : ''}</span>)}</div>
    </section>
    <ul className="pilot-representation-summary" aria-label="At a glance, by referral type">{types.map((type) => {
      const { confirmed } = representationGroups(type)
      const required = confirmed.filter((item) => item.kind === 'hard_requirement')
      const judgment = confirmed.filter((item) => item.kind === 'physician_judgment')
      return <li key={type.referral_type}>
        <strong>{type.referral_type}</strong>
        {required.length > 0 && <span>Needs: {required.map((item) => representationItemText(item.text, voice)).join('; ')}</span>}
        {judgment.length > 0 && <span>Always comes to {physician ? 'you' : doctor}: {judgment.map((item) => representationItemText(item.text, voice)).join('; ')}</span>}
        {type.unknown_topics.length > 0 && <span className="pilot-unknown-line">{physician ? 'Not answered yet' : `${doctor} hasn’t said yet`}: {type.unknown_topics.map((topic) => TOPIC_LABELS[topic].toLowerCase().replace(/^what you need/, 'what’s needed')).join(', ')}</span>}
      </li>
    })}</ul>
    <details className="pilot-representation-details">
      <summary>Show every confirmed statement, with versions ({types.length} referral types)</summary>
    {types.map((type) => { const { confirmed } = representationGroups(type); return <section key={type.referral_type} className="practice-section pilot-representation-type">
      <h3 className="practice-section-heading">{type.referral_type}{type.aliases.length > 0 && <small className="muted-note"> · also {type.aliases.join(', ')}</small>}</h3>
      <ul className="pilot-statement-list">{confirmed.map((item, index) => <li key={`${item.rule_id}-${index}`}>
        <span className={`pilot-kind-tag kind-${item.kind}`}>{itemKindLabel(item, voice)}</span>
        <span>{representationItemText(item.text, voice)}</span>
        <small className="muted-note">{itemKindEffect(item, voice)} · v{item.version}{layerNote(item.layer, voice) ? ` · ${layerNote(item.layer, voice)}` : ''}</small>
      </li>)}</ul>
      {physician && type.unknown_topics.length > 0 && <p className="pilot-unknown-line">Not answered yet: {type.unknown_topics.map((topic) => TOPIC_LABELS[topic].toLowerCase()).join(', ')}. Your agent says these aren’t confirmed yet.</p>}
    </section> })}
    </details>
    {physician && representation.conflicts.length > 0 && <section className="practice-section"><h3 className="practice-section-heading">Conflicts to review</h3>
      <ul className="pilot-statement-list">{representation.conflicts.map((conflict, index) => <li key={index}><span className="pilot-kind-tag">Conflict</span><span>{conflict.referral_type}: practice and your own statements disagree ({conflict.kind === 'scope_policy' ? 'scope' : 'a requirement'}). Your agent won’t choose between them.</span></li>)}</ul></section>}
    {physician && <p className="muted-note">Representation version {representation.version?.version ?? '—'}. <button type="button" className="text-button" onClick={() => navigate(pilotPaths.setup('review'))}>Review everything →</button></p>}
  </div>
}

function TeachTab({ physician, doctor, data, summary, navigate, onChange }: { physician: boolean; doctor: string; data: Awaited<ReturnType<typeof getTeaching>> | null; summary: LearningSummary | null; navigate: Navigate; onChange: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const teach = async (event: FormEvent) => {
    event.preventDefault()
    if (text.trim().length < 3) return
    setBusy(true); setError('')
    try { await teachAgent(text.trim()); setText(''); onChange() } catch (err) { setError(errorText(err, 'Could not interpret that.')) } finally { setBusy(false) }
  }
  // Pending learnings = the summary's list (teaching + corrections). Unreviewed setup answers
  // are reviewed in setup, not here.
  const pendingIds = new Set((summary?.pending_learnings ?? []).map((item) => item.id))
  // The learning the agent is asking about today is shown ONCE: inside its question (with Edit
  // there), never again as a pending card. It is counted once too, as the question.
  const asked = data?.question?.proposal_id
  const askedProposal = (data?.proposals ?? []).find((proposal) => proposal.id === asked)
  // A non-admin physician also sees practice-wide learnings read-only (an admin confirms them);
  // they are not counted as that physician's own learnings.
  const readOnlyPracticeWide = (proposal: Proposal) => physician && proposal.can_confirm === false && proposal.layer !== 'physician' && !proposal.setup_stage
  const learnings = (data?.proposals ?? []).filter((proposal) => (pendingIds.has(proposal.id) || readOnlyPracticeWide(proposal)) && proposal.id !== asked)
  const setupPending = summary?.counts.setup_pending ?? 0
  return <div className="pilot-teach-tab">
    <p className="page-intro">{physician
      ? 'Train your agent: tell it how you want referrals handled, and review what it learned from your corrections. Every instruction becomes a proposal you confirm; nothing changes triage until you do.'
      : `Suggest how ${doctor}’s agent should handle referrals. A suggestion goes to ${doctor} as a pending learning; nothing changes triage unless ${doctor} confirms it.`}</p>
    {physician && summary?.lifecycle.state === 'initializing' && <p className="agent-empty-note">Setup isn’t finished. <button type="button" className="text-button" onClick={() => navigate(pilotPaths.setup(summary.lifecycle.next_stage ?? 'review'))}>Continue setup →</button></p>}
    {physician && setupPending > 0 && <p className="muted-note">{plural(setupPending, 'setup answer is', 'setup answers are')} waiting in setup review. <button type="button" className="text-button" onClick={() => navigate(pilotPaths.setup('review'))}>Review them →</button></p>}
    {physician && data?.question && <QuestionCard question={data.question} proposal={askedProposal} referralTypes={data?.referral_types ?? []} onChange={onChange} />}
    {!physician && data?.question && <section className="agent-learned-this-week-card pilot-question">
      <p className="eyebrow">Waiting for {doctor}’s answer</p>
      {/* The agent's question was written TO the physician: shown as a quote, attributed. */}
      <p className="muted-note">{doctor}’s agent asked {doctor}:</p>
      <blockquote className="pilot-question-text pilot-quote">“{data.question.question}”</blockquote>
      {askedProposal && <ProposalSummary proposal={askedProposal} voice={{ physician, doctor }} />}
    </section>}
    <form className="pilot-teach-composer" onSubmit={(event) => void teach(event)}>
      <label><span className="practice-subheading">{physician ? 'Teach your agent' : `Suggest something to ${doctor}`}</span><textarea rows={2} value={text} onChange={(event) => setText(event.target.value)} placeholder={physician ? 'e.g. I usually want a recent A1c before reviewing diabetes referrals.' : 'e.g. The office usually sends the A1c separately; could we ask for it up front?'} maxLength={2000} disabled={busy} aria-describedby="teach-privacy-hint" /></label>
      <p className="muted-note pilot-teach-hint" id="teach-privacy-hint">Avoid patient names or identifiers.</p>
      {error && <p className="error-banner" role="alert">{error}</p>}
      <div className="pilot-actions"><button className="button-primary" type="submit" disabled={busy || text.trim().length < 3}>{busy ? 'Saving…' : physician ? 'Teach' : `Send to ${doctor}`} <span>→</span></button></div>
    </form>
    <h2 className="pilot-subhead">Pending learnings</h2>
    {data && learnings.length === 0 && <p className="agent-empty-note">Nothing pending.</p>}
    {learnings.map((proposal) => <div id={`proposal-${proposal.id}`} key={proposal.id}>{physician && proposal.can_confirm !== false
      ? <ProposalCard proposal={proposal} referralTypes={data?.referral_types ?? []} onChange={onChange} />
      : <section className="pilot-card"><ProposalSummary proposal={proposal} voice={{ physician, doctor }} />
        {/* A non-admin physician sees practice-wide learnings read-only: an admin physician confirms them. */}
        {physician && <p className="muted-note">Practice-wide — an admin physician confirms practice-wide statements. You can teach your own version instead.</p>}</section>}</div>)}
  </div>
}

/* ----------------------------------------------------------------- rules */

function RuleEditor({ initial, onSave, onCancel }: { initial: RuleForm; onSave: (form: RuleForm) => Promise<void>; onCancel: () => void }) {
  const [form, setForm] = useState<RuleForm>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key: keyof RuleForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((current) => ({ ...current, [key]: event.target.value }))
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.referralType.trim()) { setError('Name the referral type.'); return }
    setBusy(true); setError('')
    try { await onSave(form) } catch (err) { setError(errorText(err, 'Could not save the rule.')) } finally { setBusy(false) }
  }
  return <form className="auth-form pilot-form pilot-card" onSubmit={(event) => void save(event)}>
    <label><span>Referral type</span><input value={form.referralType} onChange={set('referralType')} placeholder="e.g. Diabetes management" disabled={busy} /></label>
    <label><span>Also called — other names offices use for this type, one per line</span><textarea rows={2} value={form.aliases} onChange={set('aliases')} placeholder="Other names referring offices use" disabled={busy} /></label>
    <label><span>Good fit — one per line</span><textarea rows={3} value={form.goodFit} onChange={set('goodFit')} placeholder="Type 2 diabetes not at goal on two agents" disabled={busy} /></label>
    <label><span>Outside my scope — one per line</span><textarea rows={2} value={form.outsideScope} onChange={set('outsideScope')} placeholder="Type 1 diabetes pump management" disabled={busy} /></label>
    <label><span>Required before review — one per line, optional “| days” for recency</span><textarea rows={3} value={form.required} onChange={set('required')} placeholder={'Recent HbA1c | 180\nCurrent medication list'} disabled={busy} /></label>
    <label><span>Helpful but not required</span><textarea rows={2} value={form.helpful} onChange={set('helpful')} placeholder="Glucose log" disabled={busy} /></label>
    <label><span>Urgency signals — one per line</span><textarea rows={2} value={form.urgent} onChange={set('urgent')} placeholder="Recent DKA admission" disabled={busy} /></label>
    <label><span>Scope</span><select value={form.scopePolicy} onChange={set('scopePolicy')} disabled={busy}><option value="">Not stated</option><option value="accept">I see these</option><option value="out_of_scope">Out of scope</option><option value="case_by_case">I decide case by case</option></select></label>
    <label><span>Preferences (suggested only, never block) — one per line</span><textarea rows={2} value={form.preferences} onChange={set('preferences')} disabled={busy} /></label>
    <label><span>Decisions you keep for yourself — one per line</span><textarea rows={2} value={form.judgment} onChange={set('judgment')} disabled={busy} /></label>
    <label><span>Exceptions (kept as notes, not applied) — one per line</span><textarea rows={2} value={form.exceptions} onChange={set('exceptions')} disabled={busy} /></label>
    <div className="pilot-form-row">
      <label><span>Default modality</span><select value={form.modality} onChange={set('modality')} disabled={busy}>{(Object.keys(MODALITY_LABELS) as Modality[]).map((value) => <option key={value} value={value}>{MODALITY_LABELS[value]}</option>)}</select></label>
      <label><span>Note</span><input value={form.note} onChange={set('note')} disabled={busy} /></label>
    </div>
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="onboarding-actions"><button className="button-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save rule'}</button><button className="text-button" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

/** Referral rules: the ONE operational rule store triage reads. Edits create a new
 * version; retired rules stop applying. Only physicians change rules (hidden for staff). */
function RulesTab({ physician, rules, onChange }: { physician: boolean; rules: PracticeRule[] | null; onChange: () => void }) {
  const [editing, setEditing] = useState<'new' | string | null>(null)
  const [error, setError] = useState('')
  return <div className="pilot-rules-tab">
    <div className="pilot-section-head"><p className="page-intro">How Lamina triages each kind of referral. Every triage cites the rule version it used; edits create a new version and never rewrite history.</p>
      {physician && editing === null && <button className="button-primary" onClick={() => setEditing('new')}>Add rule <span>+</span></button>}</div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {editing === 'new' && <RuleEditor initial={emptyRuleForm()} onCancel={() => setEditing(null)} onSave={async (form) => { await createPracticeRule(ruleInput(form)); setEditing(null); onChange() }} />}
    {!rules && <PageLoading label="Opening rules…" />}
    {rules && rules.length === 0 && editing === null && <p className="agent-empty-note">{physician ? 'No rules yet. Add one rule per referral type you receive.' : 'The physician hasn’t added referral rules yet.'}</p>}
    {(rules ?? []).map((rule) => editing === rule.id
      ? <RuleEditor key={rule.id} initial={ruleFormFrom(rule)} onCancel={() => setEditing(null)} onSave={async (form) => { await revisePracticeRule(rule.id, ruleInput(form)); setEditing(null); onChange() }} />
      : <section key={rule.id} className="pilot-card pilot-rule">
        <div className="pilot-section-head"><div><h2>{rule.referral_type}</h2><p className="muted-note">Version {rule.version} · {rule.physician_confirmed ? 'physician-confirmed' : rule.operational_status.replace('_', ' ')} · since {formatDate(rule.confirmed_at ?? rule.created_at)}</p></div>
          {physician && <div className="onboarding-actions"><button className="text-button" onClick={() => setEditing(rule.id)}>Edit</button><button className="text-button" onClick={() => void retirePracticeRule(rule.id).then(onChange).catch((err) => setError(errorText(err, 'Could not retire rule.')))}>Retire</button></div>}</div>
        <dl className="pilot-facts">
          {(rule.content.aliases ?? []).length > 0 && <div><dt>Also called</dt><dd>{(rule.content.aliases ?? []).join('; ')}</dd></div>}
          {rule.content.good_fit.length > 0 && <div><dt>Good fit</dt><dd>{rule.content.good_fit.join('; ')}</dd></div>}
          {rule.content.redirect.length > 0 && <div><dt>Outside scope</dt><dd>{rule.content.redirect.join('; ')}</dd></div>}
          {rule.content.required.length > 0 && <div><dt>Required</dt><dd>{rule.content.required.map((item) => item.freshness_days ? `${item.label} (≤${item.freshness_days} days)` : item.label).join('; ')}</dd></div>}
          {rule.content.helpful.length > 0 && <div><dt>Helpful</dt><dd>{rule.content.helpful.map((item) => item.label).join('; ')}</dd></div>}
          {rule.content.urgent_signals.length > 0 && <div><dt>Urgent if</dt><dd>{rule.content.urgent_signals.join('; ')}</dd></div>}
          <div><dt>Modality</dt><dd>{MODALITY_LABELS[rule.content.modality]}</dd></div>
        </dl>
      </section>)}
  </div>
}

/* --------------------------------------------------------- public profile */

export function PublicSettingsPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const [preview, setPreview] = useState<PublicProfilePreview | null>(null)
  const [draft, setDraft] = useState<{ slug: string; intro: string; insurance: string; how_to_refer: string; hours: string; locations: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const physician = status.role === 'physician'
  const draftFrom = (next: PublicProfilePreview) => ({ slug: next.slug, intro: next.settings.intro, insurance: next.settings.insurance, how_to_refer: next.settings.how_to_refer, hours: next.settings.hours, locations: next.settings.locations.join('\n') })
  // keepDraft: refresh the preview without discarding fields the physician is still editing.
  const apply = (next: PublicProfilePreview, keepDraft = false) => {
    setPreview(next)
    if (!keepDraft) setDraft(draftFrom(next))
  }
  useEffect(() => { getPublicProfilePreview().then((next) => apply(next)).catch((err) => setError(errorText(err, 'Could not load the public profile'))) }, [])
  const run = async (action: () => Promise<PublicProfilePreview | unknown>, keepDraft = false) => {
    setBusy(true); setError('')
    try { const result = await action(); apply(result && typeof result === 'object' && 'slug' in result ? result as PublicProfilePreview : await getPublicProfilePreview(), keepDraft) }
    catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(false) }
  }
  const back = <button className="text-button back-link" onClick={() => navigate(pilotPaths.practice)}>← Profile &amp; practice</button>
  if (!preview || !draft) return <main className="page-shell selector-page">{back}{error ? <div className="error-banner" role="alert">{error}</div> : <PageLoading label="Opening your public page…" />}</main>
  const publicUrl = `${window.location.origin}${pilotPaths.publicPage(preview.slug)}`
  const set = (key: keyof typeof draft) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft({ ...draft, [key]: event.target.value })
  const saved = draftFrom(preview)
  const unsaved = (Object.keys(saved) as (keyof typeof saved)[]).some((key) => saved[key] !== draft[key])
  const saveSettings = () => savePublicProfileSettings({ slug: draft.slug, intro: draft.intro, insurance: draft.insurance, how_to_refer: draft.how_to_refer, hours: draft.hours, locations: draft.locations.split('\n').map((line) => line.trim()).filter(Boolean) })
  // Publishing always includes the edits on screen: save them first, then publish.
  const saveThenPublish = async () => { if (unsaved) await saveSettings(); return publishPublicProfile() }
  return <main className="page-shell selector-page pilot-public-settings">
    {back}
    <header className="selector-header">
      <div><p className="eyebrow">Public physician profile</p><h1>How colleagues and referring offices see you</h1>
        <p>{preview.status === 'published' ? <>Live at <a href={pilotPaths.publicPage(preview.slug)} target="_blank" rel="noreferrer">{publicUrl}</a> · version {preview.published_version?.version}</> : preview.status === 'unpublished' ? 'Unpublished — the page is offline.' : 'Not published yet.'}{preview.unpublished_changes && preview.status === 'published' ? ' · You have changes that aren’t live yet.' : ''}</p></div>
      {physician && <div className="onboarding-actions">
        <button className="button-primary" disabled={busy} onClick={() => void run(saveThenPublish)}>{preview.status === 'published' ? 'Publish update' : 'Publish'}</button>
        {preview.status === 'published' && <button className="text-button" disabled={busy} onClick={() => void run(unpublishPublicProfile)}>Unpublish</button>}
      </div>}
    </header>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <p className="page-intro">Only what you see in the preview is ever public. Internal notes, urgency signals, unpublished rules, and all referral data stay private.</p>
    <div className={physician ? 'pilot-detail-grid' : ''}>
      {physician && <section className="pilot-card">
        <h2>What to publish</h2>
        <h3>Referral rules</h3>
        {preview.rules.length === 0 && <p className="muted-note">Add referral rules first.</p>}
        {preview.rules.map((rule) => <label key={rule.id} className="pilot-check"><input type="checkbox" checked={rule.publishable} disabled={busy} onChange={(event) => void run(() => setRulePublishable(rule.id, event.target.checked), true)} /> {rule.referral_type} <small className="muted-note">v{rule.version}</small></label>)}
        <form className="auth-form pilot-form" onSubmit={(event) => { event.preventDefault(); void run(saveSettings) }}>
          <label><span>Page address</span><input value={draft.slug} onChange={set('slug')} /></label>
          <label><span>Short introduction</span><textarea rows={2} value={draft.intro} onChange={set('intro')} /></label>
          <label><span>Locations — one per line</span><textarea rows={2} value={draft.locations} onChange={set('locations')} /></label>
          <label><span>Hours</span><input value={draft.hours} onChange={set('hours')} /></label>
          <label><span>Insurance information</span><textarea rows={2} value={draft.insurance} onChange={set('insurance')} /></label>
          <label><span>How to refer</span><textarea rows={2} value={draft.how_to_refer} onChange={set('how_to_refer')} /></label>
          {unsaved && <p className="muted-note" role="status">Unsaved changes — the preview updates when you save. Publish saves them too.</p>}
          <button className="button-secondary" type="submit" disabled={busy || !unsaved}>Save draft</button>
        </form>
      </section>}
      <section className="pilot-card pilot-public-preview"><p className="eyebrow">Preview — exactly what will be public</p><PublicProfileView profile={preview.draft_snapshot} slug={preview.slug} preview /></section>
    </div>
  </main>
}

/* ----------------------------------------------------------------- metrics */

const SECTION_TITLES: Record<MetricSection, string> = {
  usage: 'Usage', referral_quality: 'Referral quality', agent_trust: 'Agent trust', learning: 'Learning',
  public: 'Public page', operations: 'Operations (hours, median)',
}
const label = (key: string) => key.replace(/_/g, ' ').replace(/^./, (char) => char.toUpperCase())
const show = (value: unknown) => value == null ? '—' : typeof value === 'object' ? (Object.entries(value as Record<string, unknown>).map(([k, v]) => `${label(k)}: ${v}`).join(', ') || '—') : String(value)

export function MetricsPage({ navigate }: { navigate: Navigate }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getPilotMetrics>> | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { getPilotMetrics().then(setData).catch((err) => setError(errorText(err, 'Could not load metrics'))) }, [])
  const table = (metrics: PilotMetrics) => (Object.keys(SECTION_TITLES) as MetricSection[]).map((section) => <section key={section} className="profile-section-v2">
    <div className="profile-section-heading"><h2>{SECTION_TITLES[section]}</h2></div>
    <dl className="pilot-facts">{Object.entries(metrics[section]).map(([key, value]) => <div key={key}><dt>{label(key)}</dt><dd>{show(value)}</dd></div>)}</dl>
  </section>)
  return <main className="page-shell profile-page pilot-metrics-page">
    <button className="text-button back-link" onClick={() => navigate(pilotPaths.practice)}>← Profile &amp; practice</button>
    <header className="selector-header"><div><p className="eyebrow">Pilot metrics</p><h1>How the pilot is going</h1><p>All figures are counts or durations from recorded events. Lamina doesn’t estimate “time saved”.</p></div></header>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {data && <>
      <section className="agent-portrait-card pilot-weekly-card"><p className="eyebrow">This week</p><p className="agent-portrait-text">{data.weekly.text}</p></section>
      {table(data.all_time)}
    </>}
  </main>
}
