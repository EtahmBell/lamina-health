import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import {
  answerLearningQuestion, confirmProposal, getActivity, getHome, getLearningSummary, rejectProposal,
  type ActivityEntry, type HomeProjection, type LearningSummary, type PilotStatus,
} from '../pilotApi.ts'
import { countWord, lifecycleLine, physicianLabel, pilotErrorCopy, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { AskBox, askLamina } from './AskLamina.tsx'
import { publishInboxCount } from './askState.ts'
import { inboxCountOf } from './counts.ts'
import { PageHead, QuietLink, Rail, RailSection, Row, SectionHead, SectionState, StagePill, timeLabel } from './parts.tsx'

type Navigate = (path: string) => void
type Tab = 'inbox' | 'log' | 'agent'
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/**
 * Activity (mockups 3 and 9): the inbox (communications and drafts waiting on the reader), what is
 * waiting on others, and "What I did" -- every recorded action with WHO did it and a truthful stage.
 * The rail is the agent: its status, today's question, what it learned, and the full agent pages.
 * Phones show one of Inbox / Agent log / Your agent at a time.
 */
export function ActivityPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  const [home, setHome] = useState<HomeProjection | null>(null)
  const [log, setLog] = useState<ActivityEntry[] | null>(null)
  const [error, setError] = useState({ home: '', log: '' })
  const [tab, setTab] = useState<Tab>('inbox')
  const [shown, setShown] = useState(12)
  const ticket = useRef(0)
  const shownHome = useRef(0)  // the newest response shown (an older one never replaces it)
  const shownLog = useRef(0)  // the newest response shown (an older one never replaces it)
  const load = useCallback(() => {
    const mine = ++ticket.current
    getHome(false).then((next) => { if (mine > shownHome.current) { shownHome.current = mine; setHome(next); setError((e) => ({ ...e, home: '' })); publishInboxCount(inboxCountOf(next)) } })
      .catch((err) => { if (mine > shownHome.current) setError((e) => ({ ...e, home: errorText(err, 'Could not load your inbox') })) })
    getActivity().then((data) => { if (mine > shownLog.current) { shownLog.current = mine; setLog(data.entries); setError((e) => ({ ...e, log: '' })) } })
      .catch((err) => { if (mine > shownLog.current) setError((e) => ({ ...e, log: errorText(err, 'Could not load what happened') })) })
  }, [])
  useEffect(load, [load])
  useOnPilotDataChange(load)

  const inbox = [...(home?.needs_you ?? []).filter((item) => item.place === 'inbox'), ...(home?.prepared ?? [])]
  const waiting = home?.waiting ?? []
  const question = (home?.needs_you ?? []).find((item) => item.kind === 'learning_question')
  const chips = ['Which referrals are waiting on information?', 'What needs attention today?', ...(physician ? ['What have you learned recently?'] : [])]
  const tabs: Array<[Tab, string]> = [['inbox', `Inbox${home ? ` · ${inbox.length}` : ''}`], ['log', 'Agent log'], ['agent', physician ? 'Your agent' : 'The agent']]

  return <div className={`quiet-page quiet-activity tab-${tab}`}>
    <main className="quiet-main" aria-label="Activity">
      <PageHead title="Activity">
        {!home && !error.home ? <span className="quiet-quieter">Gathering what happened…</span>
          : error.home && !home ? <>Couldn’t load your inbox, so what’s waiting may not be shown. <span className="quiet-quieter">Try again below.</span></>
          : <>{inbox.length ? `${countWord(inbox.length)} ${inbox.length === 1 ? 'thing is' : 'things are'} waiting on you here.` : 'Nothing is waiting on you here.'}{' '}
            <span className="quiet-quieter">{physician ? 'Here’s everything else I’ve done, and where each thing stands.' : `Here’s what ${doctor}’s agent and the team have done, and where each thing stands.`}</span></>}
      </PageHead>
      <AskBox page="activity" navigate={navigate} label={physician ? 'Ask about anything I’ve done' : 'Ask about anything that happened'}
        placeholder="e.g. Which referrals are waiting on the referring office?" dockPlaceholder={physician ? 'Ask about anything I’ve done…' : 'Ask about anything that happened…'} chips={chips} />

      <div className="quiet-tabs-local" role="tablist" aria-label="Activity sections">
        {tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>{label}</button>)}
      </div>

      <section className="quiet-panel panel-inbox" aria-labelledby="activity-inbox">
        <SectionHead id="activity-inbox" title="Inbox" count={home ? `${inbox.length} ${inbox.length === 1 ? 'item' : 'items'}` : undefined} />
        <SectionState loading={!home && !error.home && 'Loading your inbox…'} error={error.home} onRetry={load}
          empty={home && inbox.length === 0 && (physician ? 'No drafts or replies are waiting on you.' : 'No documents, replies or requests are waiting on you.')} />
        {inbox.length > 0 && <div className="quiet-list">{inbox.map((item, index) => <Row key={`${item.kind}-${item.referral_id ?? index}`} title={item.title} detail={item.detail} status={item.status}>
          <button type="button" className="quiet-button primary" onClick={() => navigate(item.path)} aria-label={`${item.action ?? 'Open'}: ${item.title}`}>{item.action ?? 'Open'}</button>
        </Row>)}</div>}
        {waiting.length > 0 && <p className="quiet-subsection quiet-state">{countWord(waiting.length)} {waiting.length === 1 ? 'referral is' : 'referrals are'} waiting on someone else.{' '}
          <QuietLink to={`${pilotPaths.patients}?show=waiting`} navigate={navigate}>See them in Patients →</QuietLink></p>}
      </section>

      <section className="quiet-panel panel-log" aria-labelledby="activity-log">
        <SectionHead id="activity-log" title={physician ? 'What I did' : 'What happened'} />
        <SectionState loading={!log && !error.log && 'Loading the log…'} error={error.log} onRetry={load} empty={log !== null && log.length === 0 && 'Nothing recorded yet.'} />
        {log && log.length > 0 && <ol className="quiet-log">{log.slice(0, shown).map((entry) => <li key={entry.id}>
          <span className="quiet-log-when">{timeLabel(entry.at)}</span>
          <span className="quiet-log-what">{entry.path ? <QuietLink to={entry.path} navigate={navigate}>{entry.what}</QuietLink> : entry.what}
            <span className="quiet-log-who">{entry.by_agent ? (physician ? 'by your agent' : `by ${doctor}’s agent`) : `by ${entry.actor}`}</span></span>
          {entry.stage && <StagePill label={entry.stage} />}
        </li>)}</ol>}
        {log && log.length > shown && <button type="button" className="quiet-button" onClick={() => setShown((n) => n + 20)}>Show earlier ({log.length - shown} more)</button>}
        <p className="quiet-footnote">Stages say only what Lamina recorded: a draft is “Prepared”, never “Sent”; a reply is “Received” until someone verifies it. Bookings and orders live in your own systems.</p>
      </section>
    </main>
    <div className="quiet-panel panel-agent">
      <AgentRail status={status} navigate={navigate} questionId={question?.question_id ?? null} question={question?.title ?? null} />
    </div>
  </div>
}

/** "Your agent": status, today's question (answered inline), learned this week, and the agent pages. */
function AgentRail({ status, navigate, questionId, question }: { status: PilotStatus; navigate: Navigate; questionId: string | null; question: string | null }) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  const [summary, setSummary] = useState<LearningSummary | null>(null)
  const [failed, setFailed] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = useCallback(() => { getLearningSummary().then((data) => { setSummary(data); setFailed('') }).catch((err) => setFailed(errorText(err, 'Couldn’t load what your agent learned'))) }, [])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  const act = async (run: () => Promise<unknown>) => {
    setBusy(true); setNote('')
    try { await run() } catch (err) { setNote(errorText(err, 'That didn’t work. Open Train to try again.')) } finally { setBusy(false) }
  }
  const line = summary?.lifecycle ? lifecycleLine(summary.lifecycle, { physician, doctor }) : null
  const pending = (summary?.pending_learnings ?? []).slice(0, 3)
  const confirmed = (summary?.confirmed_this_week ?? []).slice(0, 3)
  return <Rail label={physician ? 'Your agent' : `${doctor}’s agent`}>
    <section className="quiet-agent-card" aria-labelledby="activity-agent">
      <h2 id="activity-agent"><span className="quiet-dot" aria-hidden="true" />{physician ? 'Your agent' : `${doctor}’s agent`}</h2>
      <SectionState loading={!summary && !failed && 'Loading…'} error={failed} onRetry={load} />
      {line && <p className="quiet-rail-line">{line}</p>}
      {physician && question && questionId && <div className="quiet-question">
        <span className="quiet-eyebrow">Today’s question</span>
        <p>{question}</p>
        <div className="quiet-question-actions">
          <button type="button" className="quiet-pill primary" disabled={busy} onClick={() => void act(() => answerLearningQuestion(questionId, 'yes'))}>Yes</button>
          <button type="button" className="quiet-pill" disabled={busy} onClick={() => void act(() => answerLearningQuestion(questionId, 'depends'))}>It depends</button>
        </div>
        <p className="quiet-footnote">“Yes” confirms it as a rule; “It depends” leaves your rules unchanged.</p>
      </div>}
      {!physician && <p className="quiet-footnote">{doctor} answers the agent’s questions and confirms what it learns. You can suggest changes.</p>}
      {note && <p className="quiet-state error" role="alert">{note}</p>}
    </section>
    <RailSection title="Learned this week">
      {!summary && <p className="quiet-state">{failed ? 'Not available right now.' : 'Loading…'}</p>}
      {summary && confirmed.length === 0 && pending.length === 0 && <p className="quiet-state">Nothing new this week.</p>}
      <ul className="quiet-learned">
        {confirmed.map((item) => <li key={item.rule_id}>{item.referral_type} — version {item.version} <span className="quiet-quieter">· confirmed</span></li>)}
        {pending.map((proposal) => <li key={proposal.id}>“{proposal.source_text.slice(0, 90)}” <span className="quiet-quieter">· {proposal.referral_type}, not confirmed</span>
          {proposal.can_confirm && <span className="quiet-inline-actions">
            <button type="button" className="quiet-link-button" disabled={busy} onClick={() => void act(() => confirmProposal(proposal.id))}>Confirm</button>
            <button type="button" className="quiet-link-button" disabled={busy} onClick={() => void act(() => rejectProposal(proposal.id))}>Not now</button>
          </span>}</li>)}
      </ul>
    </RailSection>
    <RailSection title={physician ? 'Your agent’s pages' : 'The agent’s pages'}>
      <nav className="quiet-rail-links" aria-label="Agent pages">
        <QuietLink to={pilotPaths.agent} navigate={navigate}>{physician ? 'How I represent you →' : `How it represents ${doctor} →`}</QuietLink>
        <button type="button" className="quiet-link-button left" onClick={() => askLamina(navigate, physician ? 'How would you triage a new referral that’s missing recent labs?' : 'How would the agent triage a new referral that’s missing recent labs?', 'activity', null, false)}>{physician ? 'Test your agent →' : `Test ${doctor}’s agent →`}</button>
        <QuietLink to={pilotPaths.agentTab('teach')} navigate={navigate}>{physician ? 'Train →' : 'Suggest a change →'}</QuietLink>
        <QuietLink to={pilotPaths.agentTab('readiness')} navigate={navigate}>{physician ? 'What I’m allowed to do →' : 'What it’s allowed to do →'}</QuietLink>
        <QuietLink to={pilotPaths.intake} navigate={navigate}>Received documents (Intake) →</QuietLink>
      </nav>
    </RailSection>
  </Rail>
}
