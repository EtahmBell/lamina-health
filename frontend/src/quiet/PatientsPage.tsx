import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { ApiError } from '../api.ts'
import { listReferrals, type PilotStatus, type ReferralSummary } from '../pilotApi.ts'
import { pilotErrorCopy, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { useAskScope } from './AskLamina.tsx'
import { byUrgency, PAGE_ROWS, patientRows, patientsOrderLabel, recentlyViewed, tabOf, tabRows, type PatientRow, type PatientTab } from './patients.ts'
import { PageFrame } from './PageFrame.tsx'
import { QuietLink, SectionState } from './parts.tsx'
import { referralChips, type StatusChip } from './chips.ts'
import { patientName } from './names.ts'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/**
 * Patients, in the quiet style (docs/QUIET_STYLE.md): a plain search field that filters as you type
 * (questions go through the ask bar, not here), tabs with counts -- Your move, Waiting on others, Closed --
 * and rows on one white panel (a reference list, docs/QUIET_STYLE.md): the name (sans, with the age in Small),
 * one Small line of detail, the status on the right -- a chip when it needs the physician (Urgent, Your
 * decision, Fit question, Confirm), plain Small words otherwise. No initials. About ten rows, then "Show more".
 */
export function PatientsPage({ status, navigate, params }: { status: PilotStatus; navigate: Navigate; params: URLSearchParams }) {
  const physician = status.role === 'physician'
  const [items, setItems] = useState<ReferralSummary[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<PatientTab>(() => params.get('show') === 'waiting' ? 'others' : params.get('show') === 'closed' ? 'closed' : 'mine')
  const [limit, setLimit] = useState(PAGE_ROWS)
  const [olderShown, setOlderShown] = useState(false)
  const [searching, setSearching] = useState(false)
  const find = useRef<HTMLInputElement | null>(null)
  const findId = useId()
  const listRead = useNewestAnswer()
  const load = useCallback(() => {
    listRead.read('referrals', listReferrals, (rows) => { setItems(rows); setError('') },
      (err) => setError(errorText(err, 'Could not load patients')))
  }, [listRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  useEffect(() => { if (params.get('find')) find.current?.focus() }, [params])
  useEffect(() => { setLimit(PAGE_ROWS); setOlderShown(false) }, [tab, query])
  useAskScope('patients', null, 'Ask about your patients…', [
    physician ? 'Which patients are waiting on my decision?' : 'Which referrals need checking?',
    'Which referrals are waiting on information?',
  ])

  const rows = useMemo(() => patientRows(items ?? []), [items])
  const recent = recentlyViewed(rows)
  const needle = query.trim().toLowerCase()
  const counts = {
    mine: rows.filter((row) => tabOf(row) === 'mine' && (!needle || row.search.includes(needle))).length,
    others: rows.filter((row) => tabOf(row) === 'others' && (!needle || row.search.includes(needle))).length,
    closed: rows.filter((row) => tabOf(row) === 'closed' && (!needle || row.search.includes(needle))).length,
  }
  const inMotion = rows.filter((row) => tabOf(row) !== 'closed').length
  const closedTotal = rows.length - inMotion
  // Typing searches every tab (the tabs' counts say where the matches are).
  const { shown, older } = needle
    ? { shown: rows.filter((row) => row.search.includes(needle)).sort((a, b) => Number(tabOf(a) === 'closed') - Number(tabOf(b) === 'closed') || byUrgency(a.lead, b.lead)), older: 0 }
    : tabRows(rows, tab, needle)
  const pool = tab === 'closed' && !olderShown ? shown.slice(0, shown.length - older) : shown
  const visible = pool.slice(0, limit)
  const hidden = pool.length - visible.length
  // Home's rule: "Most urgent first" only when a row in Your move is urgent, otherwise "Longest waiting first".
  const order = patientsOrderLabel(rows.filter((row) => tabOf(row) === 'mine'))
  const tabs: Array<[PatientTab, string]> = [['mine', 'Your move'], ['others', 'Waiting on others'], ['closed', 'Closed']]
  const hint = {
    mine: physician ? `${order}.` : `${order}: what’s yours to check, send or verify.`,
    others: 'Nothing for you to do. Shown so you know where each one stands.',
    closed: 'The last two weeks. Accepted referrals are booked in your scheduling system; Lamina doesn’t show them as booked.',
  }[tab]

  return <PageFrame label="Patients" className="calm-patients" title="Patients"
    sub={<p className="calm-sub page-frame-sub">{!items && !error ? 'Opening your patients…' : `${inMotion} in motion · ${closedTotal} closed · charts stay in your EHR`}</p>}>
      <div className="qs-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
        <label htmlFor={findId} className="sr-only">Find a patient</label>
        <input id={findId} ref={find} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a patient by name or problem" autoComplete="off"
          onFocus={() => setSearching(true)} onBlur={() => setSearching(false)} aria-describedby={recent.length ? `${findId}-recent` : undefined} />
      </div>
      {/* The rehaul's "Recently viewed" rail, shown where it's useful: while you look for someone. */}
      {searching && !query && recent.length > 0 && <p id={`${findId}-recent`} className="calm-recent-viewed">Recently viewed:{' '}
        {recent.map((row, index) => <span key={row.key}>{index > 0 && ', '}<a href={pilotPaths.referral(row.lead.id)} onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => { event.preventDefault(); navigate(pilotPaths.referral(row.lead.id)) }}>{patientName(row.lead.patient_name)}</a></span>)}</p>}
      <div className="qs-tabs" role="tablist" aria-label="Filter patients">
        {tabs.map(([key, label]) => <button key={key} type="button" role="tab" id={`tab-${key}`} aria-selected={tab === key && !needle} aria-controls="patients-panel"
          className="qs-tab" onClick={() => { setTab(key); setQuery('') }}>{label} · {items ? counts[key] : '…'}</button>)}
      </div>
      <section id="patients-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        <p className="qs-small patients-hint">{needle ? 'Matches in every tab.' : hint}</p>
        <SectionState loading={!items && !error && 'Opening patients…'} error={error} onRetry={load}
          empty={items !== null && shown.length === 0 && (items.length === 0
            ? 'No patients yet. They appear as referrals arrive; enter the first one your practice receives and Lamina will triage it against your rules.'
            : needle ? `No patient matches “${query}”.`
            : tab === 'mine' ? 'Nothing is your move right now.' : tab === 'others' ? 'Nobody is waiting on anyone else right now.' : 'No closed referrals in the last two weeks.')} />
        {visible.length > 0 && <ul className="qs-list-panel patients-list">{visible.map((row) => <li key={row.key}><PatientLine row={row} navigate={navigate} /></li>)}</ul>}
        {hidden > 0 && <button type="button" className="qs-more" onClick={() => setLimit((n) => n + PAGE_ROWS)}>Show {Math.min(hidden, PAGE_ROWS)} more</button>}
        {tab === 'closed' && hidden <= 0 && older > 0 && !olderShown && <button type="button" className="qs-more" onClick={() => setOlderShown(true)}>Show {older} older closed {older === 1 ? 'referral' : 'referrals'}</button>}
      </section>
      <p className="calm-new"><QuietLink to={pilotPaths.newReferral} navigate={navigate}>+ New referral</QuietLink></p>
  </PageFrame>
}

/** The quiet marker, at the start of the second line (desktop: the detail line; phones: the status line). */
function DuplicateTag({ reasons, phone = false }: { reasons: string[]; phone?: boolean }) {
  return <span className={`calm-tag ${phone ? 'calm-only-phone' : 'calm-only-wide'}`} title={`Possible duplicate record (${reasons.join(', ')}) — check it on the patient record; nothing is merged automatically`}>Possible duplicate</span>
}

function PatientLine({ row, navigate }: { row: PatientRow; navigate: Navigate }) {
  const { lead } = row
  const duplicate = lead.possible_duplicate  // per patient: every referral in the row is the same patient
  const status = `${lead.phase?.label ?? lead.status}${row.untold ? ' · referring office not told yet' : ''}`
  // Each segment stays together ("1 item still open" never splits at a line end); lines break only between segments.
  // A long name in the status words is shortened to "Dr. Testwell" so the line never clips mid-name.
  const { chips, rest } = referralChips(lead.phase, lead.urgent, lead.urgent_source)
  const words = chips.length ? `${rest}${rest && row.untold ? ' · ' : ''}${row.untold ? 'referring office not told yet' : ''}` : status
  const shownStatus = words.replace(/\bDr\. (?:[A-Z][\w'’-]* )+([A-Z][\w'’-]*)/g, 'Dr. $1').split(' · ').map((part) => part.replace(/ /g, ' ')).join(' · ')
  const detail = [lead.referral_type, lead.reason, row.others > 0 ? `${row.others + 1} referrals` : '']
    .filter(Boolean).join(' · ')
  return <a className="qs-row patients-row" href={pilotPaths.referral(lead.id)} onClick={(event) => { event.preventDefault(); navigate(pilotPaths.referral(lead.id)) }}>
    <span className="qs-row-text">
      <span className="qs-row-title patients-name">{patientName(lead.patient_name)}{lead.patient_age != null && <span className="qs-small patients-age">{lead.patient_age}</span>}</span>
      <span className="qs-row-sub patients-detail" title={detail}>{duplicate && <DuplicateTag reasons={duplicate.reasons} />}{detail}</span>
    </span>
    <span className={`qs-row-meta patients-status ${lead.phase?.needs_you && !chips.length ? 'mine' : ''}`} title={status}>{duplicate && <DuplicateTag reasons={duplicate.reasons} phone />}
      {chips.length > 0 && <Chips chips={chips} />}{shownStatus && <span className="patients-words">{shownStatus}</span>}</span>
  </a>
}

/** The status chips, Urgent first. Each carries its full words (colour is never the only signal). */
export function Chips({ chips }: { chips: StatusChip[] }) {
  return <span className="qs-chips">{chips.map((chip) => <span key={chip.tone + chip.text} className={`qs-chip ${chip.tone}`} role="img" aria-label={chip.label} title={chip.label}>{chip.text}</span>)}</span>
}
