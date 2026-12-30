import { useEffect, useMemo, useRef, useState } from 'react'
import type { HomeItem, PilotStatus } from '../pilotApi.ts'
import { pilotPaths } from '../pilotState.ts'
import { useAskScope } from './AskLamina.tsx'
import { FitQuestions } from './FitQuestions.tsx'
import { orderLabel, toRow, type HomeRow } from './homeList.ts'
import { LEAVE_MS, NeedsRow, reducedMotion, rowHref, useAnimatedList, useNeeds } from './homeParts.tsx'
import { itemKey } from './needs.ts'
import { QuietLink, SectionState } from './parts.tsx'

type Navigate = (path: string) => void

/**
 * Needs you, all of it (boards 44-45): where Home's "See all in Needs you" leads once Home shows its 15
 * rows. The same rows, in the same order, with Later; below, what was set aside today (back on Home
 * tomorrow), each with Bring back.
 */
export function NeedsPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const needs = useNeeds(status)
  const { home, error, load, voice, physician, sorted } = needs
  const [modal, setModal] = useState<HomeItem[] | null>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
  const reduced = useMemo(reducedMotion, [])
  const animated = useAnimatedList(sorted, (item) => toRow(item, voice).key, reduced ? 0 : LEAVE_MS)
  const later = (home?.later ?? []).filter((item) => !sorted.some((other) => (other.key ?? itemKey(other)) === (item.key ?? itemKey(item))))
  useAskScope('home', null, physician ? 'Ask Lamina or give it a task…' : 'Ask Lamina…', [physician ? 'What needs my attention today?' : 'What needs checking today?'])
  useEffect(() => { if (needs.undo) undoButton.current?.focus() }, [needs.undo])
  const open = (row: HomeRow) => {
    needs.clearUndo()
    if (row.category === 'fit') { needs.loadReferrals(); setModal([row.item]) } else navigate(row.item.path)
  }

  return <div className="calm-page page-frame home-quiet">
    <main className="page-frame-main" aria-label="Needs you">
      <p className="home-back"><QuietLink to={pilotPaths.home} navigate={navigate} label="Back to Home">← Home</QuietLink></p>
      <h1 className="page-frame-title home-greeting">Needs you</h1>
      <section className="home-needs" aria-labelledby="needs-all-label">
        <div className="home-needs-head">
          <h2 id="needs-all-label" className="home-label">Needs you{home ? ` · ${sorted.length}` : ''}</h2>
          {sorted.length > 1 && <span className="home-order">{orderLabel(sorted)}</span>}
        </div>
        <SectionState error={error} onRetry={load} loading={!home && !error && 'Loading…'} />
        {home && sorted.length === 0 && <p className="home-clear">That’s everything for now. I’ll bring anything new here.</p>}
        {animated.rows.length > 0 && <ul className="home-rows">
          {animated.rows.map(({ key, item, phase, height }) => <NeedsRow key={key} row={toRow(item, voice)} phase={phase === 'enter' && animated.firstLoad ? 'stay' : phase}
            height={height} rowRef={animated.track(key)} href={rowHref(item)} onOpen={open} onLater={(row) => { needs.clearUndo(); needs.later(row) }} />)}
        </ul>}
        <div className="home-status" role="status" aria-live="polite">
          {needs.undo && <>{needs.undo.name} moved to Later. <button ref={undoButton} type="button" className="home-text-button" onClick={() => needs.restore((needs.undo as { key: string }).key)}>Undo</button></>}
          {needs.notice}
        </div>
      </section>
      {later.length > 0 && <section className="home-later" aria-labelledby="needs-later-label">
        <h2 id="needs-later-label" className="home-later-title">Later today · back on Home tomorrow</h2>
        <ul className="home-later-list">{later.map((item) => {
          const row = toRow(item, voice)
          return <li key={row.key}><span>{row.name}</span>
            <button type="button" className="home-text-button" onClick={() => needs.restore(row.key)} aria-label={`Bring back: ${row.name}`}>Bring back</button></li>
        })}</ul>
      </section>}
    </main>
    {modal && <FitQuestions items={modal} start={0} referrals={needs.referrals} voice={voice} navigate={navigate} onClose={() => setModal(null)} />}
  </div>
}
