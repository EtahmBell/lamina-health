import { useCallback, useEffect, useState } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { useAuth } from '../AuthProvider.tsx'
import { ApiError } from '../api.ts'
import { greetingPrefix, timeAwareGreeting } from '../greeting.ts'
import {
  getAssistantRecent, getHome, getLearningSummary, getPracticeRules, listReferrals,
  type HomeItem, type HomeProjection, type LearningSummary, type PilotStatus, type PracticeRule, type RecentSubject, type ReferralSummary,
} from '../pilotApi.ts'
import { accountIdentity, lifecycleLine, physicianLabel, pilotErrorCopy, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { AskBox } from './AskLamina.tsx'
import { inboxCountOf } from './counts.ts'
import { PAGE_LABELS, publishInboxCount, setPendingAsk } from './askState.ts'
import { PageHead, QuietLink, Rail, RailSection, Row, SectionHead, SectionState, timeLabel } from './parts.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/** Open patients, most urgent first: the reader's move, then urgent, then soon, then newest. */
export function byUrgency(a: ReferralSummary, b: ReferralSummary): number {
  const rank = (item: ReferralSummary) => (item.phase?.needs_you ? 0 : 10) + (item.priority === 'urgent' ? 0 : item.priority === 'soon' ? 1 : 2)
  return rank(a) - rank(b) || b.received_at.localeCompare(a.received_at)
}
const CLOSED = new Set(['accepted', 'redirected', 'declined'])

/**
 * Home (mockups 1 and 6): greeting, one narrative sentence built from the same list the page shows,
 * the ask box, Needs you, While you were away, and a rail (Continue / Your patients / Your agent).
 * Every number and name comes from the server; with nothing to do it says so plainly.
 */
export function HomePage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const { user } = useAuth()
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  const [home, setHome] = useState<HomeProjection | null>(null)
  const [rules, setRules] = useState<PracticeRule[] | null>(null)
  const [error, setError] = useState('')
  const [later, setLater] = useState<string[]>([])
  const homeRead = useNewestAnswer()
  const rulesRead = useNewestAnswer()
  const load = useCallback(() => {
    // One Home request per load (the newest answer wins; see newestAnswer.ts).
    homeRead.read('home', () => getHome(), (next) => { setHome(next); setError(''); publishInboxCount(inboxCountOf(next)) },
      (err) => setError(errorText(err, 'Could not load your day')))
    rulesRead.read('rules', getPracticeRules, setRules, () => setRules([]))
  }, [homeRead, rulesRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)

  const serverSetup = (home?.needs_you ?? []).some((item) => item.kind === 'setup')
  const setupItem: HomeItem[] = rules && rules.length === 0 && !serverSetup ? [{
    kind: 'setup_rules', place: 'home', title: 'Teach Lamina your referral criteria', path: pilotPaths.agentTab('rules'), action: physician ? 'Add rules' : 'View',
    detail: physician ? 'Until you add a rule I can record referrals but can’t judge fit or completeness.' : `${doctor} hasn’t added referral rules yet, so referrals are recorded but fit and completeness aren’t judged.`,
  }] : []
  const needs = [...setupItem, ...(home?.needs_you ?? []).filter((item) => (item.place ?? 'home') === 'home')]
  const keyOf = (item: HomeItem, index: number) => `${item.kind}-${item.referral_id ?? item.proposal_id ?? item.question_id ?? index}`
  const active = needs.filter((item, index) => !later.includes(keyOf(item, index)))
  const setAside = needs.filter((item, index) => later.includes(keyOf(item, index)))
  const narrative = home?.narrative
  const focus = narrative?.focus
  const chips = [
    ...(focus ? [`Summarize ${focus.patient_name.split(/[\s,]+/)[0]}’s referral`] : []),
    physician ? 'What needs my attention today?' : 'What needs checking today?',
    'Which referrals are waiting on information?',
  ]

  return <div className="quiet-page">
    <main className="quiet-main" aria-label="Home">
      <PageHead title={me.firstName ? timeAwareGreeting(me.firstName) : `${greetingPrefix(new Date().getHours())}.`}>
        {!home && !error ? <span className="quiet-quieter">Reviewing what’s come in for your practice…</span>
          : error && !home ? <>Couldn’t load your day, so what needs you may not be shown. <span className="quiet-quieter">Try again below.</span></>
          : narrative ? <>{narrative.lead}{focus && <> {focus.before}<QuietLink to={focus.path} navigate={navigate}><span className="quiet-name-chip">{focus.patient_name}</span></QuietLink>{focus.after}</>}
            {narrative.tail && <> <span className="quiet-quieter">{narrative.tail}</span></>}</> : null}
      </PageHead>
      <AskBox page="home" navigate={navigate} label={physician ? 'Ask Lamina or give it a task' : `Ask ${doctor}’s agent or give it a task`}
        placeholder={physician ? 'e.g. What’s missing for a referral? Or prepare a request…' : 'e.g. What needs checking today?'}
        dockPlaceholder={physician ? 'Ask Lamina or give it a task…' : `Ask ${doctor}’s agent…`} chips={chips} />

      <section aria-labelledby="home-needs">
        <SectionHead id="home-needs" title="Needs you" count={home ? `${needs.length} ${needs.length === 1 ? 'item' : 'items'}` : undefined} />
        <SectionState loading={!home && !error && 'Gathering what needs you…'} error={error} onRetry={load}
          empty={home && needs.length === 0 && (physician ? 'Nothing needs you right now. I’ll keep watching.' : 'Nothing needs you right now.')} />
        {active.length > 0 && <div className="quiet-list">{active.map((item) => {
          const key = keyOf(item, needs.indexOf(item))
          return <Row key={key} title={item.title} detail={item.detail} status={item.status}>
            <button type="button" className="quiet-button" onClick={() => setLater((current) => [...current, key])} aria-label={`Later: ${item.title}`}>Later</button>
            <button type="button" className="quiet-button primary" onClick={() => navigate(item.path)} aria-label={`${item.action ?? 'Open'}: ${item.title}`}>{item.action ?? 'Open'}</button>
          </Row>
        })}</div>}
        {setAside.length > 0 && <details className="quiet-later"><summary>Set aside for now ({setAside.length}) · still needs you</summary>
          <div className="quiet-list">{setAside.map((item) => <Row key={keyOf(item, needs.indexOf(item))} title={item.title} detail={item.detail} status={item.status}>
            <button type="button" className="quiet-button primary" onClick={() => navigate(item.path)}>{item.action ?? 'Open'}</button>
          </Row>)}</div></details>}
      </section>

      <section aria-labelledby="home-away">
        <SectionHead id="home-away" title="While you were away" />
        {home && home.done.length === 0 && <p className="quiet-state">Nothing new since you were last here.</p>}
        {home && home.done.length > 0 && <ul className="quiet-away">{home.done.slice(0, 6).map((entry, index) =>
          <li key={`${entry.kind}-${index}`}><button type="button" className="quiet-away-item" onClick={() => navigate(entry.path)}>
            <span className="quiet-away-when">{timeLabel(entry.at)}</span><span>{entry.title}</span></button></li>)}</ul>}
        <QuietLink to={pilotPaths.activity} navigate={navigate}>See all activity →</QuietLink>
      </section>
    </main>
    <HomeRail status={status} navigate={navigate} start={Boolean(home || error)} />
  </div>
}

/** Loads after the main list (`start`), so the page's own answer comes first on a busy server. */
function HomeRail({ status, navigate, start }: { status: PilotStatus; navigate: Navigate; start: boolean }) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  const [recent, setRecent] = useState<RecentSubject[] | null>(null)
  const [patients, setPatients] = useState<ReferralSummary[] | null>(null)
  const [summary, setSummary] = useState<LearningSummary | null | undefined>(undefined)
  const [problem, setProblem] = useState({ recent: '', patients: '' })
  const recentRead = useNewestAnswer()
  const patientsRead = useNewestAnswer()
  const summaryRead = useNewestAnswer()
  const load = useCallback(() => {
    recentRead.read('assistant:recent', getAssistantRecent, (data) => { setRecent(data.recent); setProblem((p) => ({ ...p, recent: '' })) },
      () => { setRecent([]); setProblem((p) => ({ ...p, recent: 'Couldn’t load recent conversations.' })) })
    patientsRead.read('referrals', listReferrals, (rows) => { setPatients(rows); setProblem((p) => ({ ...p, patients: '' })) },
      () => { setPatients([]); setProblem((p) => ({ ...p, patients: 'Couldn’t load patients.' })) })
    summaryRead.read('learning:summary', getLearningSummary, setSummary, () => setSummary(null))
  }, [recentRead, patientsRead, summaryRead])
  useEffect(() => { if (start) load() }, [start, load])
  useOnPilotDataChange(() => { if (start) load() })
  const top = (patients ?? []).filter((item) => !CLOSED.has(item.status)).sort(byUrgency).slice(0, 3)
  const continueTo = (subject: RecentSubject) => {
    setPendingAsk({ text: '', page: subject.page ?? 'home', send: false, from: pilotPaths.home,
      subject: subject.referral_id && subject.patient_name ? { referralId: subject.referral_id, patientName: subject.patient_name, referralType: subject.referral_type ?? '' } : null })
    navigate(pilotPaths.ask)
  }
  const line = summary?.lifecycle ? lifecycleLine(summary.lifecycle, { physician, doctor }) : null
  return <Rail label="At a glance">
    <RailSection title="Continue">
      <SectionState loading={recent === null && 'Loading…'} error={problem.recent}
        empty={recent !== null && !problem.recent && recent.length === 0 && 'Questions you ask Lamina appear here, so you can pick up where you left off.'} />
      {(recent ?? []).map((subject) => <button key={subject.key} type="button" className="quiet-card-link" onClick={() => continueTo(subject)}>
        <strong>{subject.patient_name ? `${subject.patient_name} · ${subject.referral_type}` : `Asked on ${PAGE_LABELS[subject.page ?? 'home']}`}</strong>
        <span>“{subject.question}”</span>
      </button>)}
    </RailSection>
    <RailSection title="Your patients">
      <SectionState loading={patients === null && 'Loading…'} error={problem.patients} empty={patients !== null && !problem.patients && top.length === 0 && 'No open referrals.'} />
      {top.length > 0 && <ul className="quiet-rail-list">{top.map((item) => <li key={item.id}>
        <QuietLink to={pilotPaths.referral(item.id)} navigate={navigate}>{item.patient_name}</QuietLink>
        <span className={item.phase?.needs_you ? 'quiet-mine' : ''}>{item.phase?.label ?? ''}</span>
      </li>)}</ul>}
      <QuietLink to={pilotPaths.patients} navigate={navigate}>All patients →</QuietLink>
    </RailSection>
    <RailSection title={physician ? 'Your agent' : `${doctor}’s agent`}>
      <p className="quiet-rail-line">{line ?? (summary === undefined ? 'Loading…' : 'Status unavailable right now.')}</p>
      <QuietLink to={pilotPaths.agent} navigate={navigate}>{physician ? 'How I represent you →' : `How it represents ${doctor} →`}</QuietLink>
    </RailSection>
  </Rail>
}
