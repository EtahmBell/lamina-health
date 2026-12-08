import { useCallback, useEffect, useState } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { ApiError } from '../api.ts'
import { getActivity, type ActivityEntry, type ActivitySummary, type PilotStatus } from '../pilotApi.ts'
import { pilotErrorCopy, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { useAskScope } from './AskLamina.tsx'
import { byDay, EARLIER_PAGE, earlierPage, matchesFilter, stageOf, TODAY_ROWS, weekStart, type ActivityFilter } from './activity.ts'
import { useFirstLoadMotion } from './motion.ts'
import { clockLabel, HelpTip, QuietLink, SectionState, timeLabel } from './parts.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/** The old footnote, now behind the "?" beside the title (v3 mockup 4). */
export const ACTIVITY_HELP = 'Every action shows its true stage: a draft is “Prepared · not sent” until someone sends it, and a reply is “Received” until someone checks it. Bookings and orders live in your own systems.'

/**
 * Activity (v3 mockup 4): one summary sentence counted from today's real events (practice time zone),
 * four quiet numbers, filter pills, then Today (six lines, then "Show all") and Earlier this week (or
 * Earlier), ten lines at a time: "Show 10 more" and "Show all N" -- never every row at once by default.
 * Each line: time, what happened (and who), its stage in words. The footnote is behind the "?".
 */
export function ActivityPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const [log, setLog] = useState<ActivityEntry[] | null>(null)
  const [summary, setSummary] = useState<ActivitySummary | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const [allToday, setAllToday] = useState(false)
  const [shown, setShown] = useState(EARLIER_PAGE)
  const logRead = useNewestAnswer()
  const load = useCallback(() => {
    logRead.read('activity', getActivity, (data) => { setLog(data.entries); setSummary(data.summary ?? null); setError('') },
      (err) => setError(errorText(err, 'Could not load what happened')))
  }, [logRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  // A new filter starts the earlier list from its first ten again.
  useEffect(() => { setShown(EARLIER_PAGE) }, [filter])
  const motion = useFirstLoadMotion(Boolean(log || error))
  useAskScope('activity', null, physician ? 'Ask about anything Lamina did…' : 'Ask about anything that happened…',
    ['Which referrals are waiting on information?', 'What happened today?'])

  const entries = (log ?? []).filter((entry) => matchesFilter(entry, filter))
  const days = byDay(entries, summary)
  const today = allToday ? days.today : days.today.slice(0, TODAY_ROWS)
  // Earlier this week (and older): yesterday and before, newest first, ten at a time.
  const earlier = [...days.yesterday, ...days.earlier]
  const page = earlierPage(earlier, shown)
  const weekOnly = days.earlier.every((entry) => (entry.day ?? '') >= weekStart(summary))
  const filters: Array<[ActivityFilter, string]> = [['all', 'All'], ['lamina', 'By Lamina'], ['people', 'By people'], ['sent', 'Sent'], ['received', 'Received'], ['documents', 'Documents']]

  return <div className="calm-page calm-activity">
    <main className="calm-main" aria-label="Activity">
      <div className="calm-title-row"><h1 className="calm-h1">Activity</h1><HelpTip text={ACTIVITY_HELP} /></div>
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
        {earlier.length > 0 && <section className="calm-section" aria-labelledby="activity-earlier">
          <div className="calm-section-head calm-section-head-start">
            <h2 id="activity-earlier" className="calm-label">{weekOnly ? 'Earlier this week' : 'Earlier'}</h2>
            <span className="calm-count-note">{earlier.length} {earlier.length === 1 ? 'action' : 'actions'}</span>
          </div>
          <EntryList entries={page.rows} navigate={navigate} withDay />
          {page.more > 0 && <div className="calm-more-row">
            <button type="button" className="calm-text-button" onClick={() => setShown((count) => count + EARLIER_PAGE)}>Show {page.more} more</button>
            <button type="button" className="calm-text-button calm-text-button-muted" onClick={() => setShown(page.total)}>Show all {page.total}</button>
          </div>}
        </section>}
      </>}
    </main>
  </div>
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
