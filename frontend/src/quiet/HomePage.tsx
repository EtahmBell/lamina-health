import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../AuthProvider.tsx'
import { greetingPrefix } from '../greeting.ts'
import type { HomeItem, PilotStatus } from '../pilotApi.ts'
import { accountIdentity, pilotPaths } from '../pilotState.ts'
import { useAskScope } from './AskLamina.tsx'
import { hourIn } from './dates.ts'
import { FitQuestions } from './FitQuestions.tsx'
import {
  alsoWaiting, awayLine, baseRowsFor, filterLabel, homeStory, initialState, showNext, orderLabel, toRow, visibleRows, watchLine,
  type Category, type HomeRow, type ListState,
} from './homeList.ts'
import { LEAVE_MS, NeedsRow, reducedMotion, rowHref, useAnimatedList, useNeeds, useViewportHeight } from './homeParts.tsx'
import { useFirstLoadMotion } from './motion.ts'
import { patientName } from './names.ts'
import { PageFrame } from './PageFrame.tsx'
import { QuietLink, SectionState } from './parts.tsx'
export { byUrgency } from './patients.ts'

type Navigate = (path: string) => void
type Modal = { kind: 'fit'; items: HomeItem[] } | null

/**
 * Home, quieter (boards 44-45): one column -- the greeting, "Keeping watch", one narrative sentence,
 * the Needs-you list (most urgent first; 3 rows, 2 in a short window, Show next 5 at a time up to 15, then See all), the
 * "Also waiting" line, Later with Undo, "While you were away", and the emergency footnote.
 * Every row is the same; the whole row opens the item; a row leaves Home only when the work is done
 * (or set aside with Later, until tomorrow). The list rules are pure (homeList.ts).
 */
export function HomePage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const { user } = useAuth()
  const me = accountIdentity(status, user?.email)
  const needs = useNeeds(status)
  const { home, error, load, voice, physician, sorted } = needs
  const [state, setState] = useState<ListState | null>(null)
  const [modal, setModal] = useState<Modal>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
  // 3 rows, or 2 in a window under 760px tall (re-read on resize); never fewer than the urgent items.
  const base = baseRowsFor(useViewportHeight())
  const list = state ?? initialState(sorted, base)
  const visible = visibleRows(sorted, list, voice, base)
  const also = alsoWaiting(visible.hidden, voice)
  const story = homeStory(sorted, voice)
  const motion = useFirstLoadMotion(Boolean(home || error))
  const reduced = useMemo(reducedMotion, [])
  const animated = useAnimatedList(visible.rows, (item) => toRow(item, voice).key, reduced ? 0 : LEAVE_MS)
  const firstPatient = patientName(sorted.find((item) => item.patient_name)?.patient_name)
  useAskScope('home', null, physician ? 'Ask Lamina or give it a task…' : 'Ask Lamina…', [
    ...(firstPatient ? [`Summarize ${firstPatient.split(/[\s,]+/)[0]}’s referral`] : []),
    physician ? 'What needs my attention today?' : 'What needs checking today?',
    'Which referrals are waiting on information?',
  ])
  // A filter whose rows are all done goes back to the whole list.
  useEffect(() => { if (list.filter && visible.rows.length === 0) setState({ ...list, filter: null }) }, [list.filter, visible.rows.length]) // eslint-disable-line react-hooks/exhaustive-deps
  // After Later, focus moves to Undo (the row it was on is gone).
  useEffect(() => { if (needs.undo) undoButton.current?.focus() }, [needs.undo])

  const act = (change: () => void) => { needs.clearUndo(); change() }
  const open = (row: HomeRow) => act(() => {
    // Opening never removes the row: it leaves Home only when the decision, answer or confirmation is done.
    if (row.category === 'fit') { needs.loadReferrals(); setModal({ kind: 'fit', items: [row.item] }) }
    else navigate(row.item.path)
  })
  const filterTo = (category: Category) => act(() => setState({ ...list, filter: category }))

  // The practice's hour, like every time on the page.
  const hour = hourIn(new Date())
  const greeting = me.firstName ? `${greetingPrefix(hour)}, ${me.firstName}.` : `${greetingPrefix(hour)}.`
  const chip = (item: HomeItem) => <a key={item.key ?? item.title} className="home-chip" href={rowHref(item)}
    onClick={(event) => { event.preventDefault(); navigate(rowHref(item)) }}>{patientName(item.patient_name)}</a>
  const rowsDelay = 200

  return <PageFrame label="Home" className="home-quiet" title={greeting} titleClass={motion('home-greeting')} titleStyle={motion.delay(0)}
    sub={<p className={motion('home-watch page-frame-sub')} style={motion.delay(50)}><span className="home-watch-dot" aria-hidden="true" />{watchLine(home)}</p>}>
      <p className={motion('home-narrative')} style={motion.delay(100)}>
        {!home && !error ? <span className="home-tail">Reviewing what’s come in for your practice…</span>
          : error && !home ? <>Couldn’t load your day, so what needs you may not be shown. <span className="home-tail">Try again below.</span></>
          : <>{story.lead}{story.urgent.length > 0 && <> {story.urgentLead} {story.urgent.map((item, index) => <span key={item.key ?? index}>
            {index > 0 && (index === story.urgent.length - 1 ? ' and ' : ', ')}{chip(item)}</span>)}.</>}
            {story.start && <> {chip(story.start)} has waited longest: {story.startWhy}.</>}
            {' '}<span className="home-tail">{story.tail}</span></>}
      </p>

      <section className={motion('home-needs')} style={motion.delay(150)} aria-labelledby="home-needs-label">
        <div className="home-needs-head">
          <h2 id="home-needs-label" className="home-label">Needs you{home ? ` · ${sorted.length}` : ''}</h2>
          {sorted.length > 1 && <span className="home-order">{orderLabel(sorted)}</span>}
        </div>
        <SectionState error={error} onRetry={load} />
        {list.filter && <p className="home-filter">{filterLabel(list.filter)} · <button type="button" className="home-text-button" onClick={() => act(() => setState({ ...list, filter: null }))}>Show all</button></p>}
        {home && sorted.length === 0 && !error && <p className="home-clear">That’s everything for now. I’ll bring anything new here.</p>}
        {animated.rows.length > 0 && <ul className="home-rows">
          {animated.rows.map(({ key, item, phase, order, height }) => <NeedsRow key={key} row={toRow(item, voice)} phase={phase} height={height}
            delay={phase === 'enter' && !motion.settled ? rowsDelay + order * 60 : 0}
            rowRef={animated.track(key)} href={rowHref(item)} onOpen={open} onLater={(row) => act(() => needs.later(row))} />)}
        </ul>}
        <div className="home-status" role="status" aria-live="polite">
          {needs.undo && <>{needs.undo.name} moved to Later. <button ref={undoButton} type="button" className="home-text-button" onClick={() => needs.restore((needs.undo as { key: string }).key)}>Undo</button></>}
          {needs.notice}
        </div>
        {!list.filter && also.length > 0 && <p className="home-also">
          Also waiting:{' '}{also.map((part, index) => <span key={part.category}>
            {index > 0 && (index === also.length - 1 ? ' and ' : ', ')}
            <button type="button" className="home-text-button" onClick={() => filterTo(part.category)}>{part.text}</button>
          </span>)}.
        </p>}
        {visible.next > 0 && <button type="button" className="home-more" onClick={() => act(() => setState(showNext(list, sorted, base)))}>Show next {visible.next}</button>}
        {visible.seeAll && <button type="button" className="home-more" onClick={() => act(() => navigate(pilotPaths.needs))}>See all in Needs you</button>}
        {visible.fewer && <button type="button" className="home-text-button home-fewer" onClick={() => act(() => setState(null))}>Show fewer</button>}
      </section>

      <p className={motion('home-away')} style={motion.delay(220)}>
        {home ? awayLine(home, voice) : error ? 'Not available right now.' : 'Looking…'}{' '}
        <QuietLink to={pilotPaths.activity} navigate={navigate}>See activity</QuietLink>
      </p>
      <p className={motion('home-footnote')} style={motion.delay(260)}>Lamina isn’t for emergencies. Urgent referrals still follow your office’s usual process.</p>
    {modal?.kind === 'fit' && <FitQuestions items={modal.items} start={0} referrals={needs.referrals} voice={voice} navigate={navigate} onClose={() => setModal(null)} />}
  </PageFrame>
}
