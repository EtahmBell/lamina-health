/* Demo v2 (docs/DEMO_V2.md): the hosted synthetic demo's front door, in a pilot build made with
 * VITE_LAMINA_DEMO_SESSIONS=1 only. The landing page keeps its three cards: Physician (invite-only
 * sign-in), Explore the demo (a demo practice of the visitor's own, signed in as the fictional
 * endocrinologist, no password and no two-step) and Patient (coming later). /classic sends visitors to
 * the old demo for its last two weeks; nothing links to it. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { realSignInConfigured } from './authClient.ts'
import { DemoShellContext, type DemoShell } from './demoContext.ts'
import { DemoStartError, leaveDemo, setDemoView, startDemo, useDemoSession } from './demoSession.ts'
import { PilotApp } from './Pilot.tsx'
import { QuietMark } from './quiet/QuietShell.tsx'

type Navigate = (path: string) => void
const CLASSIC_URL = (typeof import.meta.env !== 'undefined' && import.meta.env.VITE_LAMINA_CLASSIC_URL || '').trim()
const HOME = '/me'

/** The pilot app with the demo's front door around it. */
export function DemoPilotApp({ path, params, navigate }: { path: string; params: URLSearchParams; navigate: Navigate }) {
  const demo = useDemoSession()
  const shell = useMemo<DemoShell>(() => ({ view: demo.view, staffLabel: demo.staffLabel, setView: setDemoView, leave: leaveDemo }), [demo.view, demo.staffLabel])
  const clean = path.replace(/\/+$/, '') || '/'
  if (clean === '/') return <DemoLanding navigate={navigate} />
  if (clean === '/classic') return <ClassicRedirect navigate={navigate} />
  // Public practice pages and secure sender links work without a session; everything else needs the demo
  // (or, where a pilot auth project is configured, a real sign-in).
  const open = clean.startsWith('/p/') || clean.startsWith('/r/')
  if (!open && !demo.active && !realSignInConfigured) return <DemoLanding navigate={navigate} ended={clean.startsWith('/me')} />
  return <DemoShellContext.Provider value={demo.active ? shell : null}>
    {demo.active && <DemoBanner />}<PilotApp path={path} params={params} navigate={navigate} />
  </DemoShellContext.Provider>
}

export function DemoLanding({ navigate, ended = false }: { navigate: Navigate; ended?: boolean }) {
  const demo = useDemoSession()
  const [state, setState] = useState<'idle' | 'starting' | 'error'>('idle')
  const [error, setError] = useState('')
  const [signInNote, setSignInNote] = useState(false)
  const enter = async (fresh: boolean) => {
    if (demo.active && !fresh) { navigate(HOME); return }
    setState('starting'); setError('')
    try {
      await startDemo()
      navigate(HOME)
    } catch (err) {
      setState('error')
      setError(err instanceof DemoStartError ? err.message : 'The demo couldn’t start. Please try again in a moment.')
    }
  }
  const signIn = () => { if (realSignInConfigured) navigate('/claim/sign-in'); else setSignInNote(true) }
  return <main className="quiet demo-landing">
    <header className="demo-landing-header"><QuietMark /></header>
    <section className="demo-landing-content">
      <p className="demo-eyebrow">Specialty care, connected.</p>
      <h1>Lamina</h1>
      <p className="demo-statement">Your practice’s own agent for referral intake: it reads every referral, checks it against your rules and brings you only what needs you.</p>
      {ended && <p className="demo-ended" role="status">That demo has ended. Demos reset after 24 hours — enter again for a fresh copy.</p>}
      <div className="demo-cards">
        <article className="demo-card">
          <span className="demo-card-label">Physician</span>
          {signInNote
            ? <p role="status">Physician sign-in is invite-only during the pilot. To look around, enter the demo — it needs no account.</p>
            : <p>Sign in to your practice’s workspace.</p>}
          <button type="button" className="demo-card-action" onClick={signIn} aria-expanded={realSignInConfigured ? undefined : signInNote}>Sign in <b aria-hidden="true">→</b></button>
        </article>
        <article className="demo-card primary">
          <span className="demo-card-label">Explore the demo</span>
          <p>Step into a fictional endocrinology practice as Dr. Lucy Saruhashi. Everything in it is synthetic, and it’s yours alone for 24 hours.</p>
          {state === 'starting'
            ? <p className="demo-card-progress" role="status">Opening your practice… this can take up to a minute.</p>
            : <button type="button" className="demo-card-action" onClick={() => void enter(false)}>{demo.active ? 'Continue demo' : 'Enter demo'} <b aria-hidden="true">→</b></button>}
          {demo.active && state !== 'starting' && <button type="button" className="demo-card-link" onClick={() => void enter(true)}>Start over with a fresh copy</button>}
          {error && <p className="demo-card-error" role="alert">{error}</p>}
        </article>
        <article className="demo-card disabled" aria-label="Patient — a patient experience is coming later">
          <span className="demo-card-label">Patient</span>
          <p>A patient experience is coming later.</p>
          <span className="demo-card-action muted">Coming later</span>
        </article>
      </div>
    </section>
    <p className="demo-landing-footnote">Demo · synthetic data only · no real patients or physicians</p>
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
