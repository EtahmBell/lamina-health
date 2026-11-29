import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { ApiError } from '../api.ts'
import { listReferrals, type PilotStatus, type ReferralSummary } from '../pilotApi.ts'
import { countWord, physicianLabel, pilotErrorCopy, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { AskBox } from './AskLamina.tsx'
import { looksLikeQuestion } from './askState.ts'
import { byUrgency } from './HomePage.tsx'
import { initialsOf, PageHead, QuietLink, Rail, RailSection, SectionState, timeLabel, whenLabel } from './parts.tsx'

type Navigate = (path: string) => void
type Filter = 'all' | 'mine' | 'waiting' | 'recent'
const CLOSED = new Set(['accepted', 'redirected', 'declined'])
const RECENT_DAYS = 14
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/** One row per patient: their most urgent referral leads; others are counted, not hidden. */
type PatientRow = { key: string; lead: ReferralSummary; others: number; viewedAt: string | null; open: boolean; search: string }

export function patientRows(items: ReferralSummary[]): PatientRow[] {
  const groups = new Map<string, ReferralSummary[]>()
  for (const item of items) {
    const key = item.patient_id ? `patient:${item.patient_id}` : `referral:${item.id}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return [...groups.entries()].map(([key, referrals]) => {
    const open = referrals.filter((item) => !CLOSED.has(item.status))
    const lead = [...(open.length ? open : referrals)].sort(byUrgency)[0]
    const viewed = referrals.map((item) => item.viewed_at).filter(Boolean).sort().pop() ?? null
    return {
      key, lead, others: referrals.length - 1, viewedAt: viewed, open: open.length > 0,
      search: referrals.map((item) => `${item.patient_name} ${item.referral_type} ${item.reason ?? ''} ${item.sender_name}`).join(' ').toLowerCase(),
    }
  })
}

/**
 * Patients (mockups 2, 4, 8): a summary sentence, one box to find (names, problems) or ask
 * (questions go to the agent), filters mapped to the shared status vocabulary, patient-oriented
 * rows, and a rail. No upcoming-bookings section: Lamina has no confirmed bookings (no scheduler link).
 */
export function PatientsPage({ status, navigate, params }: { status: PilotStatus; navigate: Navigate; params: URLSearchParams }) {
  const physician = status.role === 'physician'
  const [items, setItems] = useState<ReferralSummary[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>(() => params.get('show') === 'waiting' ? 'waiting' : params.get('show') === 'mine' ? 'mine' : 'all')
  const find = useRef<HTMLInputElement | null>(null)
  const listRead = useNewestAnswer()
  const load = useCallback(() => {
    listRead.read('referrals', listReferrals, (rows) => { setItems(rows); setError('') },
      (err) => setError(errorText(err, 'Could not load patients')))
  }, [listRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  useEffect(() => { if (params.get('find')) find.current?.focus() }, [params])

  const rows = useMemo(() => patientRows(items ?? []), [items])
  const recentCutoff = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString()
  const is = {
    mine: (row: PatientRow) => row.open && Boolean(row.lead.phase?.needs_you),
    waiting: (row: PatientRow) => row.open && !row.lead.phase?.needs_you && row.lead.phase?.owner !== 'none',
    recent: (row: PatientRow) => Boolean(row.viewedAt && row.viewedAt >= recentCutoff),
  }
  const counts = { mine: rows.filter(is.mine).length, waiting: rows.filter(is.waiting).length }
  const open = rows.filter((row) => row.open).length
  const needle = query.trim().toLowerCase()
  const shown = rows
    .filter((row) => filter === 'all' || is[filter](row))
    .filter((row) => !needle || row.search.includes(needle))
    .sort((a, b) => filter === 'recent' ? (b.viewedAt ?? '').localeCompare(a.viewedAt ?? '')
      : Number(b.open) - Number(a.open) || byUrgency(a.lead, b.lead))
  const recent = rows.filter(is.recent).sort((a, b) => (b.viewedAt ?? '').localeCompare(a.viewedAt ?? '')).slice(0, 5)
  const accepted = rows.some((row) => row.lead.status === 'accepted')
  const chips = [
    ...(counts.mine ? [physician ? 'Which patients are waiting on my decision?' : 'Which referrals need checking?'] : []),
    'Which referrals are waiting on information?',
    'Who needs follow-up?',
  ]
  const filters: Array<[Filter, string]> = [['all', `All · ${rows.length}`], ['mine', `Your move · ${counts.mine}`], ['waiting', `Waiting on others · ${counts.waiting}`], ['recent', 'Seen recently']]
  const closed = rows.length - open

  return <div className="quiet-page">
    <main className="quiet-main" aria-label="Patients">
      <div className="quiet-head-row">
        <PageHead title="Patients">
          {!items && !error ? <span className="quiet-quieter">Opening your patients…</span>
            : <>{open ? `${countWord(open)} ${open === 1 ? 'patient' : 'patients'} in motion.` : 'No patients in motion right now.'}{' '}
              <span className="quiet-quieter">{counts.mine ? `${countWord(counts.mine)} ${counts.mine === 1 ? 'is' : 'are'} your move` : 'None are your move'}{counts.waiting ? `, ${countWord(counts.waiting).toLowerCase()} ${counts.waiting === 1 ? 'is' : 'are'} waiting on someone else` : ''}{closed ? `; ${closed} closed` : ''}. Charts stay in your EHR.</span></>}
        </PageHead>
        <button type="button" className="quiet-button" onClick={() => navigate(pilotPaths.newReferral)}>New referral +</button>
      </div>
      <AskBox page="patients" navigate={navigate} label="Find or ask about a patient" icon={<svg className="quiet-spark" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>}
        placeholder="A name, a problem, or a question like “who’s waiting on information?”" dockPlaceholder="Ask about your patients…"
        chips={chips} onFilter={setQuery} isQuestion={looksLikeQuestion} inputRef={find} />

      <section aria-label="Patient list">
        <div className="quiet-filters" role="group" aria-label="Show">
          {filters.map(([key, label]) => <button key={key} type="button" className={`quiet-filter ${filter === key ? 'on' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
        </div>
        <SectionState loading={!items && !error && 'Opening patients…'} error={error} onRetry={load}
          empty={items !== null && shown.length === 0 && (items.length === 0
            ? 'No patients yet. They appear as referrals arrive; enter the first one your practice receives and Lamina will triage it against your rules.'
            : needle ? `No patient matches “${query}”.` : 'Nobody here right now.')} />
        {shown.length > 0 && <div className="quiet-patients">{shown.map((row) => <PatientLine key={row.key} row={row} navigate={navigate} physician={physician} doctor={physicianLabel(status.physician_name)} />)}</div>}
        {accepted && <p className="quiet-footnote">Accepted referrals wait for booking in your scheduling system — scheduling isn’t connected to Lamina yet, so nothing here is shown as booked.</p>}
        {items && items.length > 0 && <p className="quiet-footnote">Patient details are as recorded on each referral; Lamina doesn’t keep a chart. Each person’s full record stays in your EHR.</p>}
      </section>
    </main>
    <Rail label="Patients at a glance">
      <RailSection title="Your move">
        <p className="quiet-rail-line">{!items ? 'Loading…' : counts.mine ? `${countWord(counts.mine)} ${counts.mine === 1 ? 'patient is' : 'patients are'} your move.` : 'Nothing is your move right now.'}</p>
        {counts.mine > 0 && filter !== 'mine' && <button type="button" className="quiet-link-button left" onClick={() => setFilter('mine')}>Show only these →</button>}
      </RailSection>
      <RailSection title="Recently viewed">
        {recent.length === 0 ? <p className="quiet-state">{items ? 'Patients you open appear here.' : 'Loading…'}</p>
          : <ul className="quiet-rail-list">{recent.map((row) => <li key={row.key}><QuietLink to={pilotPaths.referral(row.lead.id)} navigate={navigate}>{row.lead.patient_name}</QuietLink><span>{timeLabel(row.viewedAt)}</span></li>)}</ul>}
      </RailSection>
    </Rail>
  </div>
}

/** The Next line follows the owner, so it never contradicts the status words. */
function nextLine(lead: ReferralSummary, physician: boolean, doctor: string): string | null | undefined {
  const phase = lead.phase
  if (phase?.key === 'to_check' && physician && !phase.needs_you) return 'Staff check it, then you decide'
  if (phase?.key === 'ready' || phase?.key === 'conflict' || phase?.key === 'fit_question' || phase?.key === 'flagged') return physician ? 'Your decision' : `${doctor} decides`
  return lead.standing?.next_step_now
}

function PatientLine({ row, navigate, physician, doctor }: { row: PatientRow; navigate: Navigate; physician: boolean; doctor: string }) {
  const { lead } = row
  const next = nextLine(lead, physician, doctor)
  const duplicate = lead.possible_duplicate  // per patient: every referral in the row is the same patient
  return <a className="quiet-patient" href={pilotPaths.referral(lead.id)} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.referral(lead.id)) }}>
    <span className="quiet-initials" aria-hidden="true">{initialsOf(lead.patient_name)}</span>
    <span className="quiet-patient-main">
      <span className="quiet-patient-name">{lead.patient_name}{lead.patient_age != null && <span className="quiet-quieter"> · {lead.patient_age}</span>}
        {duplicate && <span className="quiet-flag" title={`Possible duplicate record (${duplicate.reasons.join(', ')}) — check it on the patient record; nothing is merged automatically`}>Possible duplicate</span>}</span>
      <span className="quiet-patient-problem">{lead.referral_type}{lead.reason ? ` · ${lead.reason}` : ''}</span>
    </span>
    <span className="quiet-patient-status">
      <span className={`quiet-status-word ${lead.phase?.needs_you ? 'mine' : ''}`}>{lead.phase?.label ?? lead.status}</span>
      <span className="quiet-patient-next">{next ? `Next: ${next}` : CLOSED.has(lead.status) ? `Referral received ${whenLabel(lead.received_at)}` : ''}{row.others > 0 ? ` · ${row.others} more ${row.others === 1 ? 'referral' : 'referrals'}` : ''}</span>
    </span>
  </a>
}
