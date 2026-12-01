import { useCallback, useEffect, useState } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { ApiError } from '../api.ts'
import { getActivity, type ActivityEntry, type ActivitySummary, type PilotStatus } from '../pilotApi.ts'
import { physicianLabel, pilotErrorCopy, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { askLamina, useAskScope } from './AskLamina.tsx'
import { byDay, matchesFilter, stageOf, TODAY_ROWS, weekStart, type ActivityFilter } from './activity.ts'
import { useFirstLoadMotion } from './motion.ts'
import { clockLabel, QuietLink, SectionState, timeLabel } from './parts.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/**
 * Activity (calm pass, mockup 6): one summary sentence counted from today's real events (practice
 * time zone), four quiet numbers, filter pills, then Today (six lines, then "Show all"), Yesterday
 * folded and Earlier this week folded. Each line: time, what happened (and who), its stage in words.
 */
export function ActivityPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  const [log, setLog] = useState<ActivityEntry[] | null>(null)
  const [summary, setSummary] = useState<ActivitySummary | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const [allToday, setAllToday] = useState(false)
  const [open, setOpen] = useState({ yesterday: false, earlier: false })
  const logRead = useNewestAnswer()
  const load = useCallback(() => {
    logRead.read('activity', getActivity, (data) => { setLog(data.entries); setSummary(data.summary ?? null); setError('') },
      (err) => setError(errorText(err, 'Could not load what happened')))
  }, [logRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  const motion = useFirstLoadMotion(Boolean(log || error))
  useAskScope('activity', null, physician ? 'Ask about anything Lamina did…' : 'Ask about anything that happened…',
    ['Which referrals are waiting on information?', 'What happened today?'])

  const entries = (log ?? []).filter((entry) => matchesFilter(entry, filter))
  const days = byDay(entries, summary)
  const today = allToday ? days.today : days.today.slice(0, TODAY_ROWS)
  const weekOnly = days.earlier.every((entry) => (entry.day ?? '') >= weekStart(summary))
  const filters: Array<[ActivityFilter, string]> = [['all', 'All'], ['lamina', 'By Lamina'], ['people', 'By people'], ['sent', 'Sent'], ['received', 'Received'], ['documents', 'Documents']]

  return <div className="calm-page calm-activity">
    <main className="calm-main" aria-label="Activity">
      <h1 className="calm-h1">Activity</h1>
      <p className={motion('calm-narrative')} style={motion.delay(0)}>{summary ? summary.sentence : error && !log ? 'Couldn’t load what happened today.' : <span className="calm-quiet">Gathering what happened…</span>}</p>
      {summary && <dl className="calm-numbers">{summary.numbers.map((number, index) => <div key={number.key} className={motion('calm-number')} style={motion.delay(120 + index * 60)}>
        <dt>{number.label}</dt><dd>{number.value}</dd>
      </div>)}</dl>}
      <div className="calm-filters" role="group" aria-label="Filter activity">
        {filters.map(([key, label]) => <button key={key} type="button" className={`calm-filter ${filter === key ? 'on' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
      </div>
      {/* ux-agent: received documents left the menu; they are one click from here (and from staff's Home tasks). */}
      {filter === 'documents' && <p className="calm-documents-note">Every received document (fax, email, upload) is in <QuietLink to={pilotPaths.intake} navigate={navigate}>Received documents</QuietLink>, including any still waiting to be routed.</p>}
      <SectionState loading={!log && !error && 'Loading what happened…'} error={error} onRetry={load} />

      {log && <>
        <section className="calm-section" aria-labelledby="activity-today">
          <div className="calm-section-head">
            <h2 id="activity-today" className="calm-label">Today</h2>
            {days.today.length > TODAY_ROWS && <button type="button" className="calm-text-button" aria-expanded={allToday} onClick={() => setAllToday((value) => !value)}>{allToday ? 'Show fewer' : `Show all ${days.today.length}`}</button>}
          </div>
          {today.length === 0 ? <p className="quiet-state">{filter === 'all' ? 'Nothing recorded yet today.' : 'Nothing like that today.'}</p>
            : <EntryList entries={today} navigate={navigate} />}
        </section>
        <FoldedDay id="activity-yesterday" title="Yesterday" entries={days.yesterday} open={open.yesterday} navigate={navigate}
          onToggle={() => setOpen((value) => ({ ...value, yesterday: !value.yesterday }))} />
        <FoldedDay id="activity-earlier" title={weekOnly ? 'Earlier this week' : 'Earlier'} entries={days.earlier} open={open.earlier} navigate={navigate}
          onToggle={() => setOpen((value) => ({ ...value, earlier: !value.earlier }))} />
      </>}

      <p className="calm-footer">A draft is “Prepared · not sent” until someone sends it; a reply is “Received” until someone verifies it. Bookings and orders live in your own systems.</p>
      <nav className="calm-footer-links" aria-label={physician ? 'Your agent' : `${doctor}’s agent`}>
        <QuietLink to={pilotPaths.agent} navigate={navigate}>{physician ? 'How your agent represents you' : `How it represents ${doctor}`}</QuietLink>
        <QuietLink to={pilotPaths.agentTab('overview')} navigate={navigate}>{physician ? 'Teach your agent' : 'Suggest a change'}</QuietLink>
        <button type="button" className="calm-text-button" onClick={() => askLamina(navigate, physician ? 'How would you triage a new referral that’s missing recent labs?' : 'How would the agent triage a new referral that’s missing recent labs?', 'activity', null, false)}>{physician ? 'Test your agent' : `Test ${doctor}’s agent`}</button>
        <QuietLink to={pilotPaths.agentTab('capabilities')} navigate={navigate}>What it’s allowed to do</QuietLink>
      </nav>
    </main>
  </div>
}

function FoldedDay({ id, title, entries, open, onToggle, navigate }: { id: string; title: string; entries: ActivityEntry[]; open: boolean; onToggle: () => void; navigate: Navigate }) {
  if (entries.length === 0) return null
  return <section className="calm-section calm-folded" aria-labelledby={id}>
    <div className="calm-section-head">
      <h2 id={id} className="calm-label">{title}</h2>
      <button type="button" className="calm-text-button" aria-expanded={open} aria-controls={`${id}-list`} onClick={onToggle}>{open ? 'Hide' : `Show ${entries.length}`}</button>
    </div>
    {open && <div id={`${id}-list`}><EntryList entries={entries} navigate={navigate} withDay={title !== 'Yesterday'} /></div>}
  </section>
}

function EntryList({ entries, navigate, withDay = false }: { entries: ActivityEntry[]; navigate: Navigate; withDay?: boolean }) {
  return <ul className="calm-log">{entries.map((entry) => {
    const stage = stageOf(entry)
    const who = entry.by_agent ? 'Lamina' : entry.by_reader ? 'You' : entry.actor
    return <li key={entry.id}>
      <span className="calm-log-when">{withDay ? timeLabel(entry.at) : clockLabel(entry.at)}<span className="calm-log-who calm-only-phone"> · {who}</span></span>
      <span className="calm-log-what">{entry.path ? <QuietLink to={entry.path} navigate={navigate}>{entry.what}</QuietLink> : entry.what}<span className="calm-log-who calm-only-wide"> · {who}</span></span>
      <span className="calm-log-stage"><span className={`calm-dot ${stage.dot}`} aria-hidden="true" />{stage.words}</span>
    </li>
  })}</ul>
}
