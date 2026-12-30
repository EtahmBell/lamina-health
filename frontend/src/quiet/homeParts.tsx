import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from 'react'
import { ApiError } from '../api.ts'
import { useNewestAnswer } from '../newestAnswer.ts'
import {
  deferHomeItem, getHome, getPracticeRules, listReferrals, restoreHomeItem,
  type HomeItem, type HomeProjection, type PilotStatus, type PracticeRule, type ReferralSummary,
} from '../pilotApi.ts'
import { physicianLabel, pilotErrorCopy, pilotPaths, shortDoctor, withShortDoctor } from '../pilotState.ts'
import { notifyPilotDataChanged, useOnPilotDataChange } from '../pilotSync.ts'
import { publishWaitingCount } from './askState.ts'
import { sortNeeds, toRow, type HomeRow } from './homeList.ts'
import { itemKey, waitingItems, type Voice } from './needs.ts'
import { homeStepChip } from './chips.ts'

/* Home, quieter (boards 44-45): the parts Home and the full Needs-you list share -- the data, Later with
 * Undo, the row, the urgent tag, and the list motion. The list rules themselves are pure (homeList.ts). */

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

/** "· waiting 3 days" never splits after its dot (and the CSS keeps the whole segment on one line). */
const NBSP = String.fromCharCode(160)

export const ENTER_MS = 420
export const LEAVE_MS = 320
export const UNDO_MS = 8000
export const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* ------------------------------------------------------------------------------------ the data */

export type Undo = { key: string; name: string } | null

/**
 * Everything waiting on the reader, sorted the one way (homeList.sortNeeds), with Later kept on the
 * server: a row set aside disappears at once (optimistic), Undo brings it back in its place.
 */
export function useNeeds(status: PilotStatus) {
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  // Staff: the full name once, then "Dr. Testwell" in rows.
  const voice: Voice = useMemo(() => ({ physician, doctor: physician ? doctor : shortDoctor(status.physician_name) }), [physician, doctor, status.physician_name])
  const [home, setHome] = useState<HomeProjection | null>(null)
  const [rules, setRules] = useState<PracticeRule[] | null>(null)
  const [referrals, setReferrals] = useState<ReferralSummary[] | null>(null)
  const [error, setError] = useState('')
  const [hiddenNow, setHiddenNow] = useState<string[]>([])  // set aside, server not yet re-read
  const [backNow, setBackNow] = useState<string[]>([])  // brought back (Undo), server not yet re-read
  const [undo, setUndo] = useState<Undo>(null)
  const [notice, setNotice] = useState('')
  const homeRead = useNewestAnswer()
  const rulesRead = useNewestAnswer()
  const referralsRead = useNewestAnswer()
  const load = useCallback(() => {
    // One Home request per load (the newest answer wins; see newestAnswer.ts).
    homeRead.read('home', () => getHome(), (next) => { setHome(next); setError('') },
      (err) => setError(errorText(err, 'Could not load your day')))
    rulesRead.read('rules', getPracticeRules, setRules, () => setRules([]))
  }, [homeRead, rulesRead])
  useEffect(load, [load])
  useOnPilotDataChange(load)
  const loadReferrals = useCallback(() => { referralsRead.read('referrals', listReferrals, setReferrals, () => setReferrals([])) }, [referralsRead])

  const serverSetup = (home?.needs_you ?? []).some((item) => item.kind === 'setup')
  const setupItem: HomeItem[] = rules && rules.length === 0 && !serverSetup ? [{
    kind: 'setup_rules', place: 'home', title: 'Teach Lamina your referral criteria', path: pilotPaths.agentTab('rules'), action: physician ? 'Add rules' : 'View',
    detail: physician ? 'Until you add a rule I can record referrals but can’t judge fit or completeness.' : `${doctor} hasn’t added referral rules yet, so referrals are recorded but fit and completeness aren’t judged.`,
  }] : []
  const restored = (home?.later ?? []).filter((item) => backNow.includes(item.key ?? itemKey(item)))
  const all = useMemo(() => (home ? waitingItems(home, [...setupItem, ...restored]) : []).map((item) => physician ? item : {
    ...item, title: withShortDoctor(item.title, status.physician_name), detail: item.detail ? withShortDoctor(item.detail, status.physician_name) : item.detail,
    status: item.status ? withShortDoctor(item.status, status.physician_name) : item.status,
    urgent_source: item.urgent_source ? { ...item.urgent_source, text: withShortDoctor(item.urgent_source.text, status.physician_name) } : item.urgent_source,
  }), [home, setupItem.length, restored.length, physician]) // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortNeeds(all.filter((item) => !hiddenNow.includes(item.key ?? itemKey(item))), voice), [all, hiddenNow, voice])
  useEffect(() => { if (home) publishWaitingCount(sorted.length) }, [home, sorted.length])

  // Later and Undo for one item go to the server in order: an Undo clicked before the Later request has
  // finished waits for it, so the server never ends up holding a deferral the reader took back.
  const pending = useRef(new Map<string, Promise<unknown>>())
  const later = useCallback((row: HomeRow) => {
    setNotice('')
    setHiddenNow((keys) => [...keys, row.key])
    setUndo({ key: row.key, name: row.name })
    const request = deferHomeItem(row.key).then(() => notifyPilotDataChanged()).catch((err) => {
      setHiddenNow((keys) => keys.filter((key) => key !== row.key))
      setUndo(null)
      setNotice(`Couldn’t move ${row.name} to Later: ${errorText(err, 'please try again')}`)
    })
    pending.current.set(row.key, request)
  }, [])
  const restore = useCallback((key: string) => {
    setUndo(null)
    setNotice('')
    setHiddenNow((keys) => keys.filter((value) => value !== key))
    setBackNow((keys) => [...keys, key])
    const before = pending.current.get(key) ?? Promise.resolve()
    pending.current.delete(key)
    before.then(() => restoreHomeItem(key)).then(() => notifyPilotDataChanged()).catch((err) => setNotice(`Couldn’t bring it back: ${errorText(err, 'please try again')}`))
  }, [])
  // The server's answer is the truth once it arrives: an item it no longer lists isn't held back here.
  useEffect(() => {
    if (!home) return
    const deferred = new Set((home.later ?? []).map((item) => item.key))
    setHiddenNow((keys) => keys.filter((key) => !deferred.has(key) && all.some((item) => (item.key ?? itemKey(item)) === key)))
    setBackNow((keys) => keys.filter((key) => deferred.has(key)))
  }, [home]) // eslint-disable-line react-hooks/exhaustive-deps
  // The Undo line goes after ~8 seconds (or on the next action: clearUndo).
  useEffect(() => {
    if (!undo) return undefined
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS)
    return () => window.clearTimeout(timer)
  }, [undo])
  const clearUndo = useCallback(() => { setUndo(null); setNotice('') }, [])

  return { home, error, load, voice, physician, doctor, sorted, referrals, loadReferrals, later, restore, undo, clearUndo, notice }
}

/* ------------------------------------------------------------------------------- the list motion */

export type Animated<T> = { key: string; item: T; phase: 'enter' | 'stay' | 'leave'; order: number; height: number }

/** The window's height, re-read on resize (Home starts with fewer rows in a short window). */
const resizeSubscribe = (listener: () => void) => {
  if (typeof window === 'undefined') return () => undefined
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}
export function useViewportHeight(): number {
  return useSyncExternalStore(resizeSubscribe, () => (typeof window === 'undefined' ? Infinity : window.innerHeight), () => Infinity)
}

/**
 * Rows that appear fade in (Show next, Undo, the first load); rows that go (Later, completion, Show
 * fewer) fade out and collapse their height so the rows below slide up. With reduced motion, changes
 * are instant (leaveMs 0). Pure bookkeeping on keys; the CSS does the motion.
 */
export function useAnimatedList<T>(items: T[], keyOf: (item: T) => string, leaveMs: number) {
  const keys = items.map(keyOf)
  const signature = keys.join('\n')
  const previous = useRef<string[] | null>(null)
  const lastItems = useRef(new Map<string, T>())
  const heights = useRef(new Map<string, number>())
  const elements = useRef(new Map<string, HTMLElement>())
  const enteredAt = useRef(new Map<string, number>())
  const timers = useRef<number[]>([])
  const [leaving, setLeaving] = useState<Array<{ key: string; item: T; index: number; height: number }>>([])
  const firstLoad = previous.current === null
  const now = Date.now()
  keys.forEach((key) => { if (!enteredAt.current.has(key) && !(previous.current ?? []).includes(key)) enteredAt.current.set(key, now) })

  useLayoutEffect(() => {
    const before = previous.current
    if (before) {
      const gone = before.map((key, index) => ({ key, index })).filter(({ key }) => !keys.includes(key))
      gone.forEach(({ key }) => enteredAt.current.delete(key))
      if (gone.length && leaveMs > 0) {
        const goneKeys = new Set(gone.map(({ key }) => key))
        setLeaving((current) => [...current.filter((entry) => !goneKeys.has(entry.key) && !keys.includes(entry.key)),
          ...gone.flatMap(({ key, index }) => lastItems.current.has(key) ? [{ key, index, item: lastItems.current.get(key) as T, height: heights.current.get(key) ?? 0 }] : [])])
        timers.current.push(window.setTimeout(() => setLeaving((current) => current.filter((entry) => !goneKeys.has(entry.key))), leaveMs))
      }
    }
    previous.current = keys
  }, [signature]) // eslint-disable-line react-hooks/exhaustive-deps
  // Every commit: remember each row's content and height (a leaving row keeps both while it goes).
  useLayoutEffect(() => {
    lastItems.current = new Map(items.map((item) => [keyOf(item), item]))
    for (const [key, element] of elements.current) heights.current.set(key, element.offsetHeight)
  })
  useEffect(() => () => { timers.current.forEach((timer) => window.clearTimeout(timer)) }, [])

  const present: Animated<T>[] = items.map((item, order) => {
    const key = keyOf(item)
    const since = enteredAt.current.get(key)
    return { key, item, order, height: 0, phase: since !== undefined && now - since < ENTER_MS + 700 ? 'enter' : 'stay' }
  })
  const merged = [...present]
  for (const entry of leaving.filter((value) => !keys.includes(value.key)).sort((a, b) => a.index - b.index)) {
    merged.splice(Math.min(entry.index, merged.length), 0, { key: entry.key, item: entry.item, order: entry.index, height: entry.height, phase: 'leave' })
  }
  const track = (key: string) => (element: HTMLElement | null) => { if (element) elements.current.set(key, element); else elements.current.delete(key) }
  return { rows: merged, firstLoad, track }
}

/* --------------------------------------------------------------------------------------- the row */

/**
 * One Needs-you row, the same wherever it is: the name (a real link), one reason line with the wait,
 * Later and the item's own action. The whole row opens the item (a click handler on the row plus the
 * name link -- never a wrapping link around the buttons); the buttons stop the click there.
 */
export function NeedsRow({ row, phase = 'stay', delay = 0, height = 0, rowRef, onOpen, onLater, href }: {
  row: HomeRow; phase?: 'enter' | 'stay' | 'leave'; delay?: number; height?: number; href: string
  rowRef?: (element: HTMLElement | null) => void; onOpen: (row: HomeRow) => void; onLater?: (row: HomeRow) => void
}) {
  const leaving = phase === 'leave'
  const stop = (action: () => void) => (event: MouseEvent) => { event.stopPropagation(); action() }
  const style = (leaving ? { '--row-h': `${height}px` } : phase === 'enter' && delay ? { animationDelay: `${delay}ms` } : undefined) as CSSProperties | undefined
  return <li ref={rowRef} className={`home-row ${phase === 'enter' ? 'home-row-in' : ''} ${leaving ? 'home-row-out' : ''}`.replace(/\s+/g, ' ').trim()}
    style={style} aria-hidden={leaving || undefined} inert={leaving || undefined} data-key={row.key}
    aria-label={`${row.name}: ${row.status}${row.wait ? `, ${row.wait}` : ''}`}
    onClick={leaving ? undefined : () => onOpen(row)}>
    <div className="home-row-text">
      <span className="home-row-name">
        <a className="home-row-link" href={href} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onOpen(row) }}>{row.name}</a>
        {row.urgent && row.urgentSource && <UrgentTag source={row.urgentSource} />}
        {HOME_STEP_CHIPS && <StepChip row={row} />}
      </span>
      <span className="home-row-reason"><span className="home-row-why">{row.reason}</span>{row.wait && <>{' '}<span className="home-row-wait">{`· ${row.wait}`.replace(' ', NBSP)}</span></>}</span>
    </div>
    <div className="home-row-actions">
      {onLater && <button type="button" className="home-button" onClick={stop(() => onLater(row))} aria-label={`Later: ${row.name}`}>Later</button>}
      <button type="button" className="home-button primary" onClick={stop(() => onOpen(row))} aria-label={`${row.action}: ${row.name}`}>{row.action}</button>
    </div>
    <span className="home-row-chevron" aria-hidden="true">›</span>
  </li>
}

/** Home's own step chips (Your decision · Fit question · Confirm) beside the name, after "Urgent". Tried and
 * left off: on Home every row already says its step on its button (Review / Answer / Confirm), so a chip on
 * every row was noise (ui-review/network-patients/screens-1440/tried-home-busy-with-step-chips.png). Home
 * keeps "Urgent" only; Patients shows the step chips. */
export const HOME_STEP_CHIPS = false
function StepChip({ row }: { row: HomeRow }) {
  const chip = homeStepChip(row.category, row.item.kind, row.status)
  return chip && <span className={`qs-chip ${chip.tone}`} role="img" aria-label={chip.label} title={chip.label}>{chip.text}</span>
}

/**
 * "Urgent": a small copper pill. Hover or keyboard focus shows who marked it (the physician's own rule,
 * or the referring office). Focusable, with the source in its accessible name.
 */
export function UrgentTag({ source }: { source: string }) {
  return <span className="home-urgent" tabIndex={0} role="note" aria-label={`Urgent: ${source}`} onClick={(event) => event.stopPropagation()}>
    Urgent<span className="home-urgent-tip" aria-hidden="true">{source}</span>
  </span>
}

/** Where the row's name link points: the referral page, or the item's own page. */
export const rowHref = (item: HomeItem) => item.referral_id ? pilotPaths.referral(item.referral_id) : item.path

export type { Navigate }
