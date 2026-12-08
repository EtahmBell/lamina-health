import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { useAuth } from '../AuthProvider.tsx'
import { ApiError } from '../api.ts'
import { greetingPrefix } from '../greeting.ts'
import { hourIn } from './dates.ts'
import {
  getHome, getLearningSummary, getPracticeRules, listReferrals,
  type HomeItem, type HomeProjection, type LearningSummary, type PilotStatus, type PracticeRule, type ReferralSummary,
} from '../pilotApi.ts'
import { accountIdentity, physicianLabel, pilotErrorCopy, pilotPaths, shortDoctor, withShortDoctor } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { useAskScope } from './AskLamina.tsx'
import { publishWaitingCount } from './askState.ts'
import { FitQuestions } from './FitQuestions.tsx'
import { calmHome, itemKey, narrativeOf, waitingItems, type GroupId, type Voice } from './needs.ts'
import { RowText } from './RowText.tsx'
import { referralHref, reviewTarget } from './agentView.ts'
import { ReviewPopup } from './ReviewPopup.tsx'
import { usePhone } from './slots.ts'
import { SeeAll } from './SeeAll.tsx'
import { QuietLink, SectionState } from './parts.tsx'
import { useFirstLoadMotion } from './motion.ts'
import { agentModeLine, movingLine } from './homeLines.ts'
export { byUrgency } from './patients.ts'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

type Modal = { kind: 'all'; focus?: GroupId } | { kind: 'fit'; start: number; items: HomeItem[] } | { kind: 'review'; referralId: string } | null

/**
 * Home (calm pass, mockups 1-4): the greeting, ONE narrative sentence, at most three Needs-you
 * rows (plain, hairline dividers), one "Also waiting" line, a "Moving without you" paragraph and
 * the agent's mode. Everything waiting on the reader is here and nowhere else; anything not in a
 * row is one click away (See all, the fit-question pop-up). Fades up on the first load only.
 */
export function HomePage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const { user } = useAuth()
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  // Staff: the full name once (the footer's agent line), then "Dr. Testwell" in rows, Also waiting and See all.
  const voice: Voice = { physician, doctor: physician ? doctor : shortDoctor(status.physician_name) }
  const [home, setHome] = useState<HomeProjection | null>(null)
  const [rules, setRules] = useState<PracticeRule[] | null>(null)
  const [summary, setSummary] = useState<LearningSummary | null | undefined>(undefined)
  const [referrals, setReferrals] = useState<ReferralSummary[] | null>(null)
  const [error, setError] = useState('')
  const [later, setLater] = useState<string[]>([])
  const [modal, setModal] = useState<Modal>(null)
  const homeRead = useNewestAnswer()
  const rulesRead = useNewestAnswer()
  const summaryRead = useNewestAnswer()
  const referralsRead = useNewestAnswer()
  const load = useCallback(() => {
    // One Home request per load (the newest answer wins; see newestAnswer.ts).
    homeRead.read('home', () => getHome(), (next) => { setHome(next); setError('') },
      (err) => setError(errorText(err, 'Could not load your day')))
    rulesRead.read('rules', getPracticeRules, setRules, () => setRules([]))
    summaryRead.read('learning:summary', getLearningSummary, setSummary, () => setSummary(null))
  }, [homeRead, rulesRead, summaryRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  const loadReferrals = useCallback(() => { referralsRead.read('referrals', listReferrals, setReferrals, () => setReferrals([])) }, [referralsRead])

  const serverSetup = (home?.needs_you ?? []).some((item) => item.kind === 'setup')
  const setupItem: HomeItem[] = rules && rules.length === 0 && !serverSetup ? [{
    kind: 'setup_rules', place: 'home', title: 'Teach Lamina your referral criteria', path: pilotPaths.agentTab('rules'), action: physician ? 'Add rules' : 'View',
    detail: physician ? 'Until you add a rule I can record referrals but can’t judge fit or completeness.' : `${doctor} hasn’t added referral rules yet, so referrals are recorded but fit and completeness aren’t judged.`,
  }] : []
  const items = useMemo(() => (home ? waitingItems(home, setupItem) : []).map((item) => physician ? item : {
    ...item, title: withShortDoctor(item.title, status.physician_name), detail: item.detail ? withShortDoctor(item.detail, status.physician_name) : item.detail,
    status: item.status ? withShortDoctor(item.status, status.physician_name) : item.status,
  }), [home, setupItem.length, physician]) // eslint-disable-line react-hooks/exhaustive-deps
  const calm = useMemo(() => calmHome(items, voice, later), [items, later, physician, doctor]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (home) publishWaitingCount(items.length) }, [home, items.length])
  const story = narrativeOf(calm, voice)
  const phone = usePhone()
  const alsoShown = calm.also.slice(0, phone ? 1 : 2)
  const alsoMore = calm.also.slice(phone ? 1 : 2).reduce((sum, phrase) => sum + (Number.parseInt(phrase.text, 10) || 1), 0) + calm.setAside
  const motion = useFirstLoadMotion(Boolean(home || error))
  useAskScope('home', null, physician ? 'Ask Lamina or give it a task…' : 'Ask Lamina…', [
    ...(story.start?.item?.patient_name ? [`Summarize ${story.start.item.patient_name.split(/[\s,]+/)[0]}’s referral`] : []),
    physician ? 'What needs my attention today?' : 'What needs checking today?',
    'Which referrals are waiting on information?',
  ])

  const toggleLater = (key: string) => setLater((current) => current.includes(key) ? current.filter((value) => value !== key) : [...current, key])
  const openFit = (start = 0) => { loadReferrals(); setModal({ kind: 'fit', start, items: calm.fit }) }
  const go = (item: HomeItem | null) => {
    if (!item) { openFit(0); return }
    const referralId = reviewTarget(item)
    if (referralId) setModal({ kind: 'review', referralId })
    else navigate(item.path)
  }
  // The practice's hour, like every time on the page.
  const hour = hourIn(new Date())
  const greeting = me.firstName ? `${greetingPrefix(hour)}, ${me.firstName}.` : `${greetingPrefix(hour)}.`
  // The whole sequence ends near 700 ms: greeting 0, narrative 60, heading 120, rows 160 + 60 each.
  const rowDelay = (index: number) => 160 + index * 60

  return <div className="calm-page calm-home-page">
    <main className="calm-main" aria-label="Home">
      <h1 className={motion('calm-h1')} style={motion.delay(0)}>{greeting}</h1>
      <p className={motion('calm-narrative')} style={motion.delay(60)}>
        {!home && !error ? <span className="calm-quiet">Reviewing what’s come in for your practice…</span>
          : error && !home ? <>Couldn’t load your day, so what needs you may not be shown. <span className="calm-quiet">Try again below.</span></>
          : <>{story.lead}{story.start && <> Start with {story.start.item
            ? story.start.item.patient_name
              ? <><QuietLink to={referralHref(story.start.item, pilotPaths.referral) ?? story.start.item.path} navigate={navigate}>{story.start.name}</QuietLink>: {story.why}.</>
              : <><QuietLink to={story.start.item.path} navigate={navigate}>{story.start.item.kind === 'intake_waiting' ? 'the received documents in Intake' : story.start.name.charAt(0).toLowerCase() + story.start.name.slice(1)}</QuietLink>.</>
            : <><button type="button" className="calm-inline-link" onClick={() => openFit(0)}>your {calm.fit.length === 1 ? 'fit question' : `${calm.fit.length} fit questions`}</button>.</>}</>}</>}
      </p>

      <section className="calm-section calm-needs" aria-labelledby="home-needs">
        <div className={motion('calm-section-head')} style={motion.delay(120)}>
          <h2 id="home-needs" className="calm-label">Needs you</h2>
          {home && calm.total > 0 && <button type="button" className="calm-text-button" onClick={() => setModal({ kind: 'all' })}>See all {calm.total}</button>}
        </div>
        <SectionState error={error} onRetry={load}
          empty={home && calm.total === 0 && (physician ? 'Nothing is waiting. I’ll say when something comes back to you.' : 'Nothing is waiting on you.')} />
        {calm.rows.length > 0 && <ul className="calm-rows">{calm.rows.map((row, index) => <li key={row.key} className={motion('calm-row')} style={motion.delay(rowDelay(index))}>
          <RowText name={row.name} reason={row.reason} href={referralHref(row.item, pilotPaths.referral)} navigate={navigate} />
          {row.item && <button type="button" className="calm-pill" onClick={() => toggleLater(row.key)} aria-label={`Later: ${row.name}`}>Later</button>}
          <button type="button" className="calm-pill primary" onClick={() => go(row.item)} aria-label={`${row.action}: ${row.name}`}>{row.action}</button>
        </li>)}</ul>}
        {/* One line (ux-agent): at most two phrases, the rest is "N more" in See all. */}
        {home && (calm.also.length > 0 || calm.setAside > 0) && <p className={motion('calm-also')} style={motion.delay(rowDelay(calm.rows.length))}>
          Also waiting:{' '}
          {alsoShown.map((phrase, index) => <span key={phrase.group}>
            {index > 0 && (index === alsoShown.length - 1 && !alsoMore ? ' and ' : ', ')}
            <button type="button" className="calm-inline-link" onClick={() => phrase.group === 'fit' ? openFit(0) : setModal({ kind: 'all', focus: phrase.group })}>{phrase.text}</button>
          </span>)}
          {alsoMore > 0 && <>{alsoShown.length ? ' and ' : ''}<button type="button" className="calm-inline-link" onClick={() => setModal({ kind: 'all' })}>{alsoMore} more</button></>}.
        </p>}
      </section>

      <section className={`calm-section ${motion('')}`} style={motion.delay(rowDelay(calm.rows.length) + 20)} aria-labelledby="home-moving">
        <h2 id="home-moving" className="calm-label">Moving without you</h2>
        <p className="calm-moving">{home ? movingLine(home, voice) : error ? 'Not available right now.' : 'Looking…'}{' '}
          <QuietLink to={pilotPaths.activity} navigate={navigate}>See activity</QuietLink></p>
      </section>

      <p className={motion('calm-footer')} style={motion.delay(rowDelay(calm.rows.length) + 40)}>
        {agentModeLine(summary, voice, doctor)}{' '}
        <QuietLink to={pilotPaths.agent} navigate={navigate}>{physician ? 'How it represents you' : `How it represents ${doctor}`}</QuietLink>
      </p>
    </main>
    {modal?.kind === 'all' && <SeeAll calm={calm} voice={voice} later={later} focus={modal.focus} onClose={() => setModal(null)} onLater={toggleLater} navigate={navigate}
      onOpen={(item) => { const referralId = reviewTarget(item); if (referralId) setModal({ kind: 'review', referralId }); else { setModal(null); navigate(item.path) } }}
      onAnswer={(item) => { loadReferrals(); setModal({ kind: 'fit', start: Math.max(0, calm.fit.findIndex((fit) => itemKey(fit) === itemKey(item))), items: calm.fit }) }} />}
    {modal?.kind === 'review' && <ReviewPopup referralId={modal.referralId} status={status} navigate={navigate} onClose={() => setModal(null)} />}
    {modal?.kind === 'fit' && <FitQuestions items={modal.items} start={modal.start} referrals={referrals} voice={voice} navigate={navigate} onClose={() => setModal(null)} />}
  </div>
}
