import { useEffect, useState, type FormEvent } from 'react'
import { fullDateLabel } from './quiet/dates.ts'
import { ApiError } from './api.ts'
import {
  answerLearningQuestion, clarifyProposal, confirmProposal, getPilotMetrics, rejectProposal,
  type LearningQuestion, type MetricSection, type Modality, type PilotMetrics, type Proposal,
} from './pilotApi.ts'
import { MODALITY_LABELS, pilotErrorCopy, pilotPaths, proposalLines, ruleFormFrom, ruleInput, type RuleForm, type Voice } from './pilotState.ts'

/* Shared by Your agent (quiet/AgentPages.tsx) and setup (PilotSetup.tsx): the proposal and question cards,
 * the whole-rule editor, and the operator-only pilot metrics page. */

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
// Calm pass: dates in the PRACTICE's time zone (quiet/dates.ts), like Home, Patients and Activity.
const formatDate = (iso: string | null | undefined) => iso ? fullDateLabel(iso) : '—'
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/* ------------------------------------------------------------------ teach */

export function ProposalSummary({ proposal, voice = { physician: true, doctor: 'the physician' } }: { proposal: Proposal; voice?: Voice }) {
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
      ? <><p><strong>Drafted as a rule:</strong> for <span>{proposal.referral_type === 'Unassigned' ? 'which referral type?' : proposal.referral_type}</span> referrals —</p><ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul></>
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

/* ----------------------------------------------------------------- rules */

export function RuleEditor({ initial, onSave, onCancel }: { initial: RuleForm; onSave: (form: RuleForm) => Promise<void>; onCancel: () => void }) {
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
    <button className="text-button back-link" onClick={() => navigate(pilotPaths.home)}>← Home</button>
    <header className="selector-header"><div><p className="eyebrow">Pilot metrics · Lamina operators only</p><h1>How the pilot is going</h1><p>All figures are counts or durations from recorded events. Lamina doesn’t estimate “time saved”.</p></div></header>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {data && <>
      <section className="agent-portrait-card pilot-weekly-card"><p className="eyebrow">This week</p><p className="agent-portrait-text">{data.weekly.text}</p></section>
      {table(data.all_time)}
    </>}
  </main>
}
