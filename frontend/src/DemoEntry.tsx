/* Demo v2 (docs/DEMO_V2.md): the hosted synthetic demo's way in, in a pilot build made with
 * VITE_LAMINA_DEMO_SESSIONS=1 only. The front door is the landing page (src/marketing), with "Try the
 * demo" in its header and hero; the sign-in page offers "Explore the demo"; /demo starts it straight away
 * (one link for interviewers). All of them call the same enterDemo() through DemoDoorContext, which only
 * this file provides -- so a build without demo sessions shows none of them. A demo practice of the
 * visitor's own, signed in as the fictional endocrinologist: no password, no two-step, no Supabase.
 * /classic sends visitors to the old demo for its last two weeks; nothing links to it. */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { realSignInConfigured } from './authClient.ts'
import { DemoDoorContext, DemoShellContext, type DemoDoor, type DemoShell } from './demoContext.ts'
import { DEMO_START_FAILED, DemoStartError, demoConfirmVisit, enterDemo, leaveDemo, scheduleDemoConfirm, setDemoView, startDemo, useDemoSession } from './demoSession.ts'
import { PilotApp } from './Pilot.tsx'
import { QuietMark } from './quiet/QuietShell.tsx'

type Navigate = (path: string) => void
const CLASSIC_URL = (typeof import.meta.env !== 'undefined' && import.meta.env.VITE_LAMINA_CLASSIC_URL || '').trim()
const HOME = '/me'
export const DEMO_PATH = '/demo'

type DoorState = { status: 'idle' | 'starting' | 'error'; error: string }

/** The one enter-demo action every entry point shares: resume a live demo, or start one, then Home. */
export function useDemoDoorState(navigate: Navigate) {
  const [state, setState] = useState<DoorState>({ status: 'idle', error: '' })
  const busy = useRef(false)
  const enter = useCallback(() => {
    if (busy.current) return  // a second click while starting does nothing (and enterDemo shares one request anyway)
    busy.current = true
    setState({ status: 'starting', error: '' })
    enterDemo().then(() => {
      busy.current = false
      setState({ status: 'idle', error: '' })
      navigate(HOME)
    }, (err: unknown) => {
      busy.current = false
      setState({ status: 'error', error: err instanceof DemoStartError ? err.message : DEMO_START_FAILED })
    })
  }, [navigate])
  const dismiss = useCallback(() => setState({ status: 'idle', error: '' }), [])
  const door = useMemo<DemoDoor>(() => ({ enter, starting: state.status === 'starting' }), [enter, state.status])
  return { door, state, dismiss }
}

/** The pilot app with the demo's ways in around it. */
export function DemoPilotApp({ path, params, navigate }: { path: string; params: URLSearchParams; navigate: Navigate }) {
  const demo = useDemoSession()
  const { door, state, dismiss } = useDemoDoorState(navigate)
  const shell = useMemo<DemoShell>(() => ({ view: demo.view, staffLabel: demo.staffLabel, setView: setDemoView, leave: leaveDemo,
    afterVisitRequest: (referralId, onDone) => scheduleDemoConfirm(referralId, onDone),
    // DEV ONLY: a production build compiles this to undefined (import.meta.env.DEV is false), so no button shows.
    confirmVisitNow: import.meta.env.DEV ? demoConfirmVisit : undefined }), [demo.view, demo.staffLabel])
  const clean = path.replace(/\/+$/, '') || '/'
  if (clean === '/classic') return <ClassicRedirect navigate={navigate} />
  if (clean === DEMO_PATH) return <DemoDirect door={door} state={state} navigate={navigate} />
  // The landing page, sign-in, public practice pages and secure sender links work without a session;
  // everything else needs the demo (or, where a pilot auth project is configured, a real sign-in).
  const open = clean === '/' || clean.startsWith('/claim/') || clean.startsWith('/p/') || clean.startsWith('/r/')
  if (!open && !demo.active && !realSignInConfigured) return <DemoEnded door={door} state={state} navigate={navigate} />
  return <DemoDoorContext.Provider value={door}>
    <DemoShellContext.Provider value={demo.active ? shell : null}>
      {demo.active && <DemoBanner />}<PilotApp path={path} params={params} navigate={navigate} />
      {state.status !== 'idle' && <DemoStarting state={state} onRetry={door.enter} onClose={dismiss} overlay />}
    </DemoShellContext.Provider>
  </DemoDoorContext.Provider>
}

/**
 * "Setting up your demo practice…" (calm fade), or the demo-start error with Try again. The same view
 * for every entry point: over the page they were on, or as the /demo page itself.
 */
export function DemoStarting({ state, onRetry, onClose, overlay = false, closeLabel = 'Close' }: {
  state: DoorState; onRetry: () => void; onClose: () => void; overlay?: boolean; closeLabel?: string
}) {
  return <div className={`quiet demo-start${overlay ? ' overlay' : ''}`} role={overlay ? 'dialog' : undefined} aria-modal={overlay || undefined} aria-label="Demo">
    <div className="demo-start-card">
      <QuietMark />
      {state.status === 'error'
        ? <>
          <p className="demo-start-error" role="alert">{state.error}</p>
          <div className="demo-start-actions">
            <button type="button" className="demo-start-button primary" onClick={onRetry}>Try again</button>
            <button type="button" className="demo-start-button" onClick={onClose}>{closeLabel}</button>
          </div>
        </>
        : <p className="demo-start-status" role="status">Setting up your demo practice…</p>}
      <p className="demo-start-note">A fictional practice with synthetic patients. No sign-up. Resets after 24 hours.</p>
    </div>
  </div>
}

/** /demo: one link that starts the demo (or resumes this browser's) and lands on Lucy's Home. */
function DemoDirect({ door, state, navigate }: { door: DemoDoor; state: DoorState; navigate: Navigate }) {
  const started = useRef(false)
  useLayoutEffect(() => { if (!started.current) { started.current = true; door.enter() } }, [door])
  return <DemoStarting state={state.status === 'idle' ? { status: 'starting', error: '' } : state} onRetry={door.enter}
    onClose={() => navigate('/')} closeLabel="Go to the home page" />
}

/** A workspace link without a demo (it ended, or was never started): say so, and offer a fresh one. */
function DemoEnded({ door, state, navigate }: { door: DemoDoor; state: DoorState; navigate: Navigate }) {
  if (state.status !== 'idle') return <DemoStarting state={state} onRetry={door.enter} onClose={() => navigate('/')} closeLabel="Go to the home page" />
  return <main className="quiet demo-start">
    <div className="demo-start-card">
      <QuietMark />
      <p className="demo-start-status" role="status">That demo has ended. Demos reset after 24 hours.</p>
      <div className="demo-start-actions">
        <button type="button" className="demo-start-button primary" onClick={door.enter}>Try the demo</button>
        <button type="button" className="demo-start-button" onClick={() => navigate('/')}>Go to the home page</button>
      </div>
      <p className="demo-start-note">A fictional practice with synthetic patients. No sign-up. Resets after 24 hours.</p>
    </div>
  </main>
}

function ClassicRedirect({ navigate }: { navigate: Navigate }) {
  useLayoutEffect(() => { if (CLASSIC_URL.startsWith('https://')) window.location.replace(CLASSIC_URL) }, [])
  if (CLASSIC_URL.startsWith('https://')) return <main className="quiet demo-landing"><p className="demo-landing-footnote">Opening the classic demo…</p></main>
  return <main className="quiet demo-landing"><section className="demo-landing-content">
    <h1>Classic demo</h1>
    <p className="demo-statement">The classic demo has been retired. The new demo shows the same practice in today’s Lamina.</p>
    <button type="button" className="demo-card-action" onClick={() => navigate('/')}>Go to the demo <b aria-hidden="true">→</b></button>
  </section></main>
}

/** "Demo · synthetic data · resets after 24 hours · Start over": a strip above every demo page. */
export function DemoBanner() {
  const demo = useDemoSession()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const strip = useRef<HTMLDivElement>(null)
  const visible = demo.active
  useLayoutEffect(() => {
    const root = document.documentElement
    const node = strip.current
    if (!visible || !node) { root.style.setProperty('--demo-banner-h', '0px'); return undefined }
    const publish = () => root.style.setProperty('--demo-banner-h', `${Math.ceil(node.getBoundingClientRect().height)}px`)
    publish()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish)
    observer?.observe(node)
    return () => { observer?.disconnect(); root.style.setProperty('--demo-banner-h', '0px') }
  }, [visible, confirming])
  if (!visible) return null
  const startOver = async () => {
    setBusy(true); setError('')
    try {
      await startDemo()
      window.location.assign(HOME)
    } catch (err) {
      setBusy(false)
      setError(err instanceof DemoStartError ? err.message : 'Couldn’t start over. Please try again.')
    }
  }
  return <div ref={strip} className="demo-banner" role="region" aria-label="Demo">
    <span>Demo · synthetic data · resets after 24 hours{demo.view === 'staff' && <> · viewing as {demo.staffLabel}</>}</span>
    {busy ? <span role="status"> · Starting over…</span>
      : confirming
        ? <span className="demo-banner-confirm"> · Clear everything you’ve done and start again?
          <button type="button" onClick={() => void startOver()}>Start over</button>
          <button type="button" onClick={() => setConfirming(false)}>Keep going</button></span>
        : <> · <button type="button" onClick={() => setConfirming(true)}>Start over</button></>}
    {error && <span role="alert"> · {error}</span>}
  </div>
}
