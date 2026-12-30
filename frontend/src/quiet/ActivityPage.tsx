import { useCallback, useEffect, useState } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { ApiError } from '../api.ts'
import { getActivity, type ActivityEntry, type ActivitySummary, type PilotStatus } from '../pilotApi.ts'
import { pilotErrorCopy, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { useAskScope } from './AskLamina.tsx'
import { displayNames } from './names.ts'
import { ACTIVITY_PAGE, byDay, earlierPage, matchesFilter, shortNumberLabel, stageOf, weekStart, type ActivityFilter } from './activity.ts'
import { useFirstLoadMotion } from './motion.ts'
import { PageFrame } from './PageFrame.tsx'
import { clockLabel, HelpTip, QuietLink, SectionState, timeStamp } from './parts.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/** The old footnote, now behind the "?" beside the title (v3 mockup 4). */
export const ACTIVITY_HELP = 'Every action shows its true stage: a draft is “Prepared · not sent” until someone sends it, and a reply is “Received” until someone checks it. Bookings and orders live in your own systems.'

/**
 * Activity, in the quiet style (docs/QUIET_STYLE.md): one summary line counted from today's real events
 * (practice time zone), four numbers with their labels under them, the filters as tabs, then TODAY and
 * EARLIER THIS WEEK (or EARLIER) as hairline rows, ten at a time ("Show next 10"). Each row: the time,
 * what happened (and who), its stage in words with its dot. The footnote is behind the "?".
 */
export function ActivityPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const [log, setLog] = useState<ActivityEntry[] | null>(null)
  const [summary, setSummary] = useState<ActivitySummary | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const [todayShown, setTodayShown] = useState(ACTIVITY_PAGE)
  const [shown, setShown] = useState(ACTIVITY_PAGE)
  const logRead = useNewestAnswer()
  const load = useCallback(() => {
    logRead.read('activity', getActivity, (data) => { setLog(data.entries); setSummary(data.summary ?? null); setError('') },
      (err) => setError(errorText(err, 'Could not load what happened')))
  }, [logRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  // A new filter starts each list from its first ten again.
  useEffect(() => { setShown(ACTIVITY_PAGE); setTodayShown(ACTIVITY_PAGE) }, [filter])
  const motion = useFirstLoadMotion(Boolean(log || error))
  useAskScope('activity', null, physician ? 'Ask about anything Lamina did…' : 'Ask about anything that happened…',
    ['Which referrals are waiting on information?', 'What happened today?'])

  const entries = (log ?? []).filter((entry) => matchesFilter(entry, filter))
  const days = byDay(entries, summary)
  const today = earlierPage(days.today, todayShown)
  // Earlier this week (and older): yesterday and before, newest first, ten at a time.
  const earlier = [...days.yesterday, ...days.earlier]
  const page = earlierPage(earlier, shown)
  const weekOnly = days.earlier.every((entry) => (entry.day ?? '') >= weekStart(summary))
  const filters: Array<[ActivityFilter, string]> = [['all', 'All'], ['lamina', 'By Lamina'], ['people', 'By people'], ['sent', 'Sent'], ['received', 'Received'], ['documents', 'Documents']]

  return <PageFrame label="Activity" className="calm-activity" title="Activity" headClass="calm-title-row" aside={<HelpTip text={ACTIVITY_HELP} />}
    sub={<p className={motion('calm-narrative page-frame-sub')} style={motion.delay(0)}>{summary ? summary.sentence : error && !log ? 'Couldn’t load what happened today.' : <span className="calm-quiet">Gathering what happened…</span>}</p>}>
      {/* Labels under the numbers; the numbers top-aligned, so a label on two lines never moves its number. */}
      {summary && <dl className="activity-numbers">{summary.numbers.map((number, index) => <div key={number.key} className={motion('activity-number')} style={motion.delay(120 + index * 60)}>
        <dt className="qs-small">{shortNumberLabel(number)}</dt><dd className="qs-number">{number.value}</dd>
      </div>)}</dl>}
      <div className="qs-tabs activity-filters" role="group" aria-label="Filter activity">
        {filters.map(([key, label]) => <button key={key} type="button" className="qs-tab" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
      </div>
      {/* ux-agent: received documents left the menu; they are one click from here (and from staff's Home tasks). */}
      {filter === 'documents' && <p className="calm-documents-note">Every received document (fax, email, upload) is in <QuietLink to={pilotPaths.intake} navigate={navigate}>Received documents</QuietLink>, including any still waiting to be routed.</p>}
      <SectionState loading={!log && !error && 'Loading what happened…'} error={error} onRetry={load} />

      {log && <>
        <section className="activity-day" aria-labelledby="activity-today">
          <div className="qs-head"><h2 id="activity-today" className="qs-label">Today</h2></div>
          {today.rows.length === 0 ? <p className="qs-small activity-empty">{filter === 'all' ? 'Nothing recorded yet today.' : 'Nothing like that today.'}</p>
            : <EntryList entries={today.rows} navigate={navigate} />}
          {today.more > 0 && <button type="button" className="qs-more" onClick={() => setTodayShown((count) => count + ACTIVITY_PAGE)}>Show next {today.more}</button>}
        </section>
        {earlier.length > 0 && <section className="activity-day" aria-labelledby="activity-earlier">
          <div className="qs-head"><h2 id="activity-earlier" className="qs-label">{weekOnly ? 'Earlier this week' : 'Earlier'} · <span className="activity-count">{earlier.length}</span></h2></div>
          <EntryList entries={page.rows} navigate={navigate} withDay />
          {page.more > 0 && <button type="button" className="qs-more" onClick={() => setShown((count) => count + ACTIVITY_PAGE)}>Show next {page.more}</button>}
        </section>}
      </>}
  </PageFrame>
}

function EntryList({ entries, navigate, withDay = false }: { entries: ActivityEntry[]; navigate: Navigate; withDay?: boolean }) {
  return <ul className="qs-rows activity-log">{entries.map((entry) => {
    const stage = stageOf(entry)
    const who = entry.by_agent ? 'Lamina' : entry.by_reader ? 'You' : entry.actor
    // Names a fax wrote in capitals ("WHITFIELD, DANA M") read normally; the stored text is unchanged.
    const what = displayNames(entry.what)
    return <li key={entry.id} className="qs-row activity-row">
      {/* Today: the clock under TODAY. Earlier: the one time format ("Yesterday, 4:01 AM", "Dec 18, 4:01 PM"). */}
      <span className={`activity-when${withDay ? ' dated' : ''}`}>{withDay ? timeStamp(entry.at) : clockLabel(entry.at)}</span>
      <span className="qs-body activity-what">{entry.path ? <QuietLink to={entry.path} navigate={navigate}>{what}</QuietLink> : what}<span className="activity-who"> · {who}</span></span>
      <span className="qs-small activity-stage"><span className={`calm-dot ${stage.dot}`} aria-hidden="true" />{stage.words}</span>
    </li>
  })}</ul>
}
