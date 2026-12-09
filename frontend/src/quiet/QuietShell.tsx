import { useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { signOutAndEndTrust } from '../trustedBrowser.ts'
import { useNewestAnswer } from '../newestAnswer.ts'
import { setPracticeTimeZone } from './parts.tsx'
import { useAuth } from '../AuthProvider.tsx'
import laminaLogo from '../assets/lamina-logo-source.png'
import { IdleWarning, signInWithReason, useIdleSignOut } from '../PilotAccess.tsx'
import { getHomeCounts, type PilotStatus } from '../pilotApi.ts'
import { accountIdentity, physicianLabel, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { SyntheticNotice, useHostedSyntheticNotice } from '../SyntheticDeploymentBanner.tsx'
import { DemoShellContext } from '../demoContext.ts'
import { AskBar, useCurrentAskScope } from './AskLamina.tsx'
import { PANEL_CLOSED, panelReducer, recentWaitingCount, registerPanelHost, setPanelOpen, subscribeWaitingCount, type AskSubject } from './askState.ts'
import { ConversationPanel } from './ConversationPanel.tsx'
import { SettingsDialog, settingsSectionFrom, type SettingsSection } from './Settings.tsx'

type Navigate = (path: string) => void
export type QuietSection = 'home' | 'patients' | 'activity' | null

/** Three lightweight destinations, not a second EHR (principles, concept A). */
const DESTINATIONS: Array<{ id: Exclude<QuietSection, null>; label: string; path: string; icon: ReactNode }> = [
  { id: 'home', label: 'Home', path: pilotPaths.home, icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-6 8 6v8H4z" /></svg> },
  { id: 'patients', label: 'Patients', path: pilotPaths.patients, icon: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c1.2-3.5 4-5 7-5s5.8 1.5 7 5" /></svg> },
  { id: 'activity', label: 'Activity', path: pilotPaths.activity, icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h11M4 17h7" /></svg> },
]

/** The old app's mark (main): the cropped source logo and the letter-spaced uppercase LAMINA wordmark. */
export function QuietMark() {
  return <span className="calm-brand"><span className="brand-symbol" aria-hidden="true"><img src={laminaLogo} alt="" /></span><span className="calm-wordmark">LAMINA</span></span>
}

/**
 * The calm shell (pilot): a top bar (mark · Home / Patients / Activity · avatar menu), one centred
 * page column, ONE small ask bar at the bottom of every page (in the layout's flow, never over
 * content), and the conversation panel on the right. Sending from the bar opens the panel: the page
 * column shrinks and shifts left (380 ms ease-out) and the bar hides; closing reverses it. Phones:
 * a bottom tab bar, the ask bar pinned above it, and the panel as a full-screen sheet.
 * Session safety (idle sign-out) is unchanged. The Home badge counts what waits on the reader,
 * read without side effects (no Home view recorded).
 */
export function QuietShell({ status, navigate, section, children, onStatusChanged }: { status: PilotStatus; navigate: Navigate; section: QuietSection; children: ReactNode; onStatusChanged?: () => void }) {
  const { user, signOut } = useAuth()
  setPracticeTimeZone(status.practice?.time_zone)  // every date below is in the practice's day
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  const doctor = physicianLabel(status.physician_name)
  // Demo v2: a demo practice has no idle sign-out (it ends after 24 hours instead).
  const demo = useContext(DemoShellContext)
  const idleMinutes = demo ? 24 * 60 : status.practice?.idle_timeout_minutes ?? 30
  const onIdle = useCallback(() => { void signOut().then(() => navigate(signInWithReason('idle', idleMinutes))) }, [signOut, navigate, idleMinutes])
  const idle = useIdleSignOut(onIdle, idleMinutes)
  const notice = useHostedSyntheticNotice()
  const path = typeof window === 'undefined' ? '' : window.location.pathname
  const onConversationPage = path === pilotPaths.ask

  // ---- the Home badge: what waits on the reader (Home publishes it; elsewhere the read-only counts)
  const [waiting, setWaiting] = useState<number | null>(null)
  const countRead = useNewestAnswer()
  const loadCounts = useCallback(() => {
    if (section === 'home') return
    countRead.read('home:counts', getHomeCounts, (counts) => setWaiting(counts.inbox + counts.needs_you))
  }, [section, countRead])
  useEffect(() => {
    const unsubscribe = subscribeWaitingCount((value) => countRead.show(() => setWaiting(value)))
    const known = recentWaitingCount(60_000)
    if (known !== null) setWaiting(known)
    const timer = window.setTimeout(loadCounts, known === null ? 600 : 0)
    return () => { unsubscribe(); window.clearTimeout(timer) }
  }, [loadCounts])
  useOnPilotDataChange(loadCounts)

  // ---- the conversation panel (one thread; it stays open across pages until closed)
  const [panel, dispatch] = useReducer(panelReducer, PANEL_CLOSED)
  const barInput = useRef<HTMLInputElement>(null)
  useEffect(() => registerPanelHost((ask) => dispatch({ type: 'open', ask })), [])
  useEffect(() => { setPanelOpen(panel.open) }, [panel.open])
  useEffect(() => () => setPanelOpen(false), [])
  const closePanel = useCallback(() => { dispatch({ type: 'close' }); window.setTimeout(() => barInput.current?.focus({ preventScroll: true }), 40) }, [])
  const taken = useCallback(() => dispatch({ type: 'taken' }), [])
  const scope = useCurrentAskScope()
  const page = scope?.page ?? (section ?? 'home')
  const [general, setGeneral] = useState(false)
  useEffect(() => { setGeneral(false) }, [scope?.subject?.referralId])
  const subject: AskSubject | null = general ? null : scope?.subject ?? null
  const placeholder = scope?.placeholder ?? (physician ? 'Ask Lamina or give it a task…' : 'Ask Lamina…')
  const chips = scope?.chips ?? [physician ? 'What needs my attention today?' : 'What needs checking today?', 'Which referrals are waiting on information?']
  const ask = (text: string) => dispatch({ type: 'open', ask: { text, page, subject, send: true, from: path } })

  // A new page starts at the top of its own column.
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => { scroller.current?.scrollTo?.({ top: 0 }) }, [path])

  // ---- Settings: ONE pop-up (You · Practice · Team · Sign-in and security). /me/practice and its old
  // #team / #security links land here with ?settings=<section>; the parameter is dropped once open.
  const [settings, setSettings] = useState<SettingsSection | null>(() => {
    const wanted = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('settings')
    return wanted ? settingsSectionFrom(wanted) : null
  })
  useEffect(() => {
    if (typeof window === 'undefined' || !new URLSearchParams(window.location.search).has('settings')) return
    const url = new URL(window.location.href)
    url.searchParams.delete('settings')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])
  // ux-agent (agent_mockups 10): Your agent · Network · Settings, then the name · practice, then Sign out.
  // Received documents are reached from staff's Home tasks and Activity's Documents filter; pilot metrics
  // are operator data and never in a practice menu.
  const menu: Array<MenuItem> = [
    { label: physician ? 'Your agent' : `${doctor}’s agent`, path: pilotPaths.agent },
    { label: 'Network', path: pilotPaths.network },
    { label: 'Settings', onSelect: () => setSettings('you') },
    'divider',
    { note: `${me.name} · ${status.practice?.name ?? 'Your practice'}` },
    // Signing out here ends this browser's 12-hour trust (the idle sign-out above keeps it).
    ...(demo ? [] : [{ label: 'Sign out', onSelect: () => void signOutAndEndTrust(signOut).then(() => navigate(pilotPaths.home)) }]),
  ]
  if (demo) {
    // Demo v2: the same practice through the staff member's eyes, and back; leaving returns to the landing page.
    menu.splice(3, 0, physician
      ? { label: `View as ${demo.staffLabel}`, onSelect: () => { demo.setView('staff'); navigate(pilotPaths.home) } }
      : { label: `View as ${doctor}`, onSelect: () => { demo.setView('physician'); navigate(pilotPaths.home) } })
    menu.push({ label: 'Leave demo', onSelect: () => { demo.leave(); navigate('/') } })
  }
  const tab = (item: typeof DESTINATIONS[number], mobile: boolean) => {
    const current = section === item.id
    const count = item.id === 'home' && !current && waiting ? waiting : 0
    return <a key={item.id} href={item.path} className={`calm-nav-link ${current ? 'current' : ''}`} aria-current={current ? 'page' : undefined}
      onClick={(event) => { event.preventDefault(); navigate(item.path) }}>
      {mobile && <span className="calm-tab-icon">{item.icon}</span>}
      <span>{item.label}</span>
      {count > 0 && <span className="calm-count" aria-label={`${count} waiting on you`}>{count}</span>}
    </a>
  }
  const showBar = !panel.open && !onConversationPage
  return <div className={`quiet calm-shell ${panel.open ? 'panel-open' : ''}`}>
    <div className="calm-column">
      <header className="calm-bar">
        <div className="calm-bar-inner">
          <a href={pilotPaths.home} className="calm-home" aria-label="Lamina, home" onClick={(event) => { event.preventDefault(); navigate(pilotPaths.home) }}><QuietMark /></a>
          <nav className="calm-nav" aria-label="Primary">{DESTINATIONS.map((item) => tab(item, false))}</nav>
          {/* Demo v2: the demo banner already says it; the note stays for an "AI limited" notice. */}
          {(!demo || notice.limited) && <SyntheticNotice {...notice} />}
          <AvatarMenu initials={me.initials} name={me.name} items={menu} navigate={navigate} />
        </div>
      </header>
      {idle.warning && <IdleWarning onStay={idle.stay} />}
      <div className="calm-scroll" ref={scroller}><div className="quiet-body">{children}</div></div>
      {showBar && <AskBar onAsk={ask} placeholder={placeholder} subject={subject} onClearSubject={() => setGeneral(true)} inputRef={barInput} />}
      <nav className="calm-tabs" aria-label="Primary">{DESTINATIONS.map((item) => tab(item, true))}</nav>
    </div>
    {settings && <SettingsDialog status={status} navigate={navigate} section={settings} onClose={() => setSettings(null)} onChanged={() => onStatusChanged?.()} />}
    {!onConversationPage && <ConversationPanel state={panel} onClose={closePanel} onTaken={taken} navigate={navigate} physician={physician} doctor={doctor}
      page={page} chips={chips} scopeSubject={subject} />}
  </div>
}

type MenuItem = { label: string; path?: string; onSelect?: () => void } | 'divider' | { note: string }

/** Profile, your agent and settings: a real menu (buttons, Escape and outside-click close it). */
function AvatarMenu({ initials, name, items, navigate }: { initials: string; name: string; items: MenuItem[]; navigate: Navigate }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return undefined
    const onClick = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onClick); document.removeEventListener('keydown', onKey) }
  }, [open])
  return <div className="quiet-avatar" ref={ref}>
    <button ref={button} type="button" className="calm-avatar-button" aria-haspopup="menu" aria-expanded={open}
      aria-label={`${name}: your agent, network and settings`} onClick={() => setOpen((value) => !value)}>{initials}</button>
    {open && <div className="quiet-menu" role="menu" aria-label="Account">
      {items.map((item, index) => item === 'divider'
        ? <div key={index} className="quiet-menu-divider" role="separator" />
        : 'note' in item
          ? <p key={index} className="quiet-menu-note">{item.note}</p>
          : <button key={index} type="button" role="menuitem" className="quiet-menu-item"
            onClick={() => { setOpen(false); if (item.path) navigate(item.path); else item.onSelect?.() }}>{item.label}</button>)}
    </div>}
  </div>
}
