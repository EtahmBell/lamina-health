import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNewestAnswer } from '../newestAnswer.ts'
import { setPracticeTimeZone } from './parts.tsx'
import { useAuth } from '../AuthProvider.tsx'
import laminaLogo from '../assets/lamina-logo-source.png'
import { IdleWarning, signInWithReason, useIdleSignOut } from '../PilotAccess.tsx'
import { getHomeCounts, type PilotStatus } from '../pilotApi.ts'
import { accountIdentity, physicianLabel, pilotPaths } from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { SyntheticNotice, useHostedSyntheticNotice } from '../SyntheticDeploymentBanner.tsx'
import { recentInboxCount, subscribeInboxCount } from './askState.ts'

type Navigate = (path: string) => void
export type QuietSection = 'home' | 'patients' | 'activity' | null

/** Three lightweight destinations, not a second EHR (principles, concept A). */
const DESTINATIONS: Array<{ id: Exclude<QuietSection, null>; label: string; path: string; icon: ReactNode }> = [
  { id: 'home', label: 'Home', path: pilotPaths.home, icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7v9H4z" /><path d="M10 20v-5h4v5" /></svg> },
  { id: 'patients', label: 'Patients', path: pilotPaths.patients, icon: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><circle cx="17" cy="9" r="2.5" /><path d="M3 20c.8-3.5 3.2-5.5 6-5.5s5.2 2 6 5.5" /><path d="M15.5 14.6c.5-.1 1-.1 1.5-.1 2.2 0 3.8 1.5 4.3 4.5" /></svg> },
  { id: 'activity', label: 'Activity', path: pilotPaths.activity, icon: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M7 14l3-3 3 3 4-5" /></svg> },
]

/** The Lamina mark: the cropped symbol (the only copper on the page) and a serif wordmark. */
export function QuietMark() {
  return <span className="quiet-mark"><span className="brand-symbol" aria-hidden="true"><img src={laminaLogo} alt="" /></span><span className="quiet-wordmark">lamina</span></span>
}

/**
 * UX rehaul shell (pilot): a top bar with Home / Patients / Activity, search and the avatar menu;
 * a bottom tab bar on phones. The synthetic notice sits quietly in the bar. Session safety (idle
 * sign-out) is unchanged. The Activity badge counts inbox items waiting on the reader, read
 * without side effects (no Home view recorded).
 */
export function QuietShell({ status, navigate, section, children }: { status: PilotStatus; navigate: Navigate; section: QuietSection; children: ReactNode }) {
  const { user, signOut } = useAuth()
  setPracticeTimeZone(status.practice?.time_zone)  // every date below is in the practice's day
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  const idleMinutes = status.practice?.idle_timeout_minutes ?? 30
  const onIdle = useCallback(() => { void signOut().then(() => navigate(signInWithReason('idle', idleMinutes))) }, [signOut, navigate, idleMinutes])
  const idle = useIdleSignOut(onIdle, idleMinutes)
  const notice = useHostedSyntheticNotice()
  const [inbox, setInbox] = useState<number | null>(null)
  const countRead = useNewestAnswer()
  // Home and Activity publish the count from the projection they already read; elsewhere the bar
  // asks for the read-only counts (shortly after the page's own requests).
  const pageCounts = section === 'home' || section === 'activity'
  const loadCounts = useCallback(() => {
    if (pageCounts) return
    countRead.read('home:counts', getHomeCounts, (counts) => setInbox(counts.inbox))
  }, [pageCounts, countRead])
  useEffect(() => {
    const unsubscribe = subscribeInboxCount((value) => countRead.show(() => setInbox(value)))
    const known = recentInboxCount(60_000)
    if (known !== null) setInbox(known)
    const timer = window.setTimeout(loadCounts, known === null ? 600 : 0)
    return () => { unsubscribe(); window.clearTimeout(timer) }
  }, [loadCounts])
  useOnPilotDataChange(loadCounts)
  const doctor = physicianLabel(status.physician_name)
  const admin = physician && Boolean(status.is_admin)
  const menu: Array<{ label: string; path?: string; onSelect?: () => void } | 'divider' | { note: string }> = [
    { label: physician ? 'Your agent' : `${doctor}’s agent`, path: pilotPaths.agent },
    { label: 'Network', path: pilotPaths.network },
    { label: 'Profile & practice', path: pilotPaths.practice },
    ...(admin ? [{ label: 'Team', path: `${pilotPaths.practice}#team` }] : []),
    ...(physician ? [{ label: 'Public physician profile', path: pilotPaths.publicProfile }, { label: 'Pilot metrics', path: pilotPaths.metrics }] : []),
    { label: 'Settings', path: `${pilotPaths.practice}#security` },
    'divider',
    { note: `${status.practice?.name ?? 'Your practice'} · ${me.role}` },
    ...(user?.email ? [{ note: user.email }] : []),
    { label: 'Sign out', onSelect: () => void signOut().then(() => navigate(pilotPaths.home)) },
  ]
  const tab = (item: typeof DESTINATIONS[number], mobile: boolean) => {
    const current = section === item.id
    const count = item.id === 'activity' && inbox ? inbox : 0
    return <a key={item.id} href={item.path} className={`quiet-nav-link ${current ? 'current' : ''}`} aria-current={current ? 'page' : undefined}
      onClick={(event) => { event.preventDefault(); navigate(item.path) }}>
      {mobile && <span className="quiet-tab-icon">{item.icon}</span>}
      <span>{item.label}</span>
      {count > 0 && <span className="quiet-count" aria-label={`${count} waiting on you`}>{count}</span>}
    </a>
  }
  return <div className="quiet">
    <header className="quiet-bar">
      <div className="quiet-bar-inner">
        <a href={pilotPaths.home} className="quiet-home" aria-label="Lamina home" onClick={(event) => { event.preventDefault(); navigate(pilotPaths.home) }}><QuietMark /></a>
        <nav className="quiet-nav" aria-label="Primary">{DESTINATIONS.map((item) => tab(item, false))}</nav>
        <SyntheticNotice {...notice} />
        <span className="quiet-role">Pilot · {me.role}</span>
        <button type="button" className="quiet-icon-button" aria-label="Find a patient" onClick={() => navigate(`${pilotPaths.patients}?find=1`)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
        </button>
        <AvatarMenu initials={me.initials} name={me.name} items={menu} navigate={navigate} />
      </div>
    </header>
    {idle.warning && <IdleWarning onStay={idle.stay} />}
    <div className="quiet-body">{children}</div>
    <nav className="quiet-tabs" aria-label="Primary">{DESTINATIONS.map((item) => tab(item, true))}</nav>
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
    <button ref={button} type="button" className="quiet-avatar-button" aria-haspopup="menu" aria-expanded={open}
      aria-label={`${name}: your agent, network, profile and settings`} onClick={() => setOpen((value) => !value)}>{initials}</button>
    {open && <div className="quiet-menu" role="menu" aria-label="Your agent, network, profile and settings">
      {items.map((item, index) => item === 'divider'
        ? <div key={index} className="quiet-menu-divider" role="separator" />
        : 'note' in item
          ? <p key={index} className="quiet-menu-note">{item.note}</p>
          : <button key={index} type="button" role="menuitem" className="quiet-menu-item"
            onClick={() => { setOpen(false); if (item.path) navigate(item.path); else item.onSelect?.() }}>{item.label}</button>)}
    </div>}
  </div>
}
