import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from './AuthProvider.tsx'
import { ApiError } from './api.ts'
import { ClaimShell, signInPath, signUpPath } from './Claim.tsx'
import { greetingPrefix, timeAwareGreeting } from './greeting.ts'
import { LaminaMark } from './LaminaMark.tsx'
import { PhysicianOnboardingPage } from './Onboarding.tsx'
import { AccessEndedPage, IdleWarning, JoinPracticePage, MfaPage, PilotSignInPage, PilotSignUpPage, SecuritySection, signInWithReason, useIdleSignOut } from './PilotAccess.tsx'
import { AgentPage, MetricsPage, PublicSettingsPage } from './PilotAgent.tsx'
import { IntakePage, PatientPage } from './PilotIntake.tsx'
import { AgentScopeContext, useAgentScope, type AgentScope } from './agentScope.tsx'
import { NetworkPage } from './PilotNetwork.tsx'
import { SetupPage } from './PilotSetup.tsx'
import { AccountMenu, AgentDock, AgentNavIcon, AgentOrb, ForYouNavIcon, HomeNavIcon, IntakeNavIcon, LaminaShell, NetworkNavIcon, PageError, PageLoading, type DockCard, type DockReply, type NavEntry } from './pilotUi.tsx'
import { useOnPilotDataChange, usePilotDataVersion } from './pilotSync.ts'
import { PublicProfilePage, PublicReferralPage, SenderStatusPage } from './PublicPages.tsx'
import {
  correctTriage, createPractice, createReferral, decideReferral, deactivateMember,
  escalateReferral, flagAgentItem, getPilotStatus, markOfficeNotified, getPracticeMembers, getPracticeRules, getReferral, markReferralReady, markReferralSeen, resolveCorrectionConflict,
  inviteMember, listReferrals, openReferralDocument, recordReferralItem,
  requestInformation, setMemberAdmin, retriageReferral, revokeInvitation, updatePractice, uploadReferralDocument,
  type EffectiveTriage, type Fit, type Modality, type NextStep, type PilotStatus, type PracticeFields,
  type AgentItem, type PracticeInvitation, type PracticeMember, type PracticeRule, type Priority, type OfficeNotification, type ReferralDetail, type TriageChange,
  type ReferralSummary, type RequirementAssessment, getHome, teachAgent, editInformationRequest,
  sendInformationRequest, cancelInformationRequest, resolveInformationRequest, reissueRequestLink, setReferralType, verifyReferralItem,
  type HomeItem, type HomeProjection, type InformationRequest,
  getAssistant, sendAssistantMessage, type AgentCardExecute, type AgentReplyBody,
} from './pilotApi.ts'
import {
  accountIdentity, actorText, canUse, conflictDecider, conflictText, conflictWording, historyHighlights, changeText, correctionText, countWord, emptyReferralForm, eventLabel, itemLabel, FIT_LABELS, isClosed, physicianLabel,
  MODALITY_LABELS, NEXT_STEP_LABELS, patientInitials, patientWorkSections, pilotErrorCopy, pilotPaths, PRIORITY_LABELS, proposalLines,
  receivedReferralWorkItem, REQUIREMENT_STATE_LABELS, referralFormErrors, referralPayload, resolveAgentTab,
  resolvePilotRoute, resolveSetupStage, itemKindLabel, layerNote, representationItemText, statementText, STATUS_LABELS,
  dockMessagesFrom, displayTemplate, INVITATION_DAYS, invitationLink, readyAnywayLine, readyCheck, setReferralPrefill, takeReferralPrefill, turnsForReferral,
  type PatientWorkItem, type ReferralForm,
} from './pilotState.ts'

type Navigate = (path: string) => void

const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
const formatDate = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'
const formatDateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const logTime = (iso: string | undefined) => {
  if (!iso) return 'Earlier'
  const date = new Date(iso)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/* ------------------------------------------------------------------- app */

/** The entire pilot-mode frontend. Only onboarding, join, sign-in, and /me/* pilot
 * routes resolve; every synthetic demo path redirects to the pilot home. */
export function PilotApp({ path, params, navigate }: { path: string; params: URLSearchParams; navigate: Navigate }) {
  const route = resolvePilotRoute(path)
  useEffect(() => { if (route.kind === 'redirect') navigate(route.to) }, [route.kind]) // eslint-disable-line react-hooks/exhaustive-deps
  // The shared index.html carries the demo's "Consult Network" title; pilot pages (including the
  // public practice and sender pages that referring offices see) are simply "Lamina".
  useEffect(() => { document.title = 'Lamina' }, [])
  switch (route.kind) {
    case 'redirect': return <main className="page-shell owner-gate"><p className="muted-note">Opening Lamina…</p></main>
    case 'auth': return route.page === 'sign-in' ? <PilotSignInPage navigate={navigate} params={params} /> : <PilotSignUpPage navigate={navigate} params={params} />
    case 'join': return <JoinPracticePage navigate={navigate} params={params} />
    case 'onboarding':
    case 'home': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="home" agentDock><PilotHomePage status={status} navigate={navigate} /></PilotShell>}</PilotGate>
    case 'for_you': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="for-you" agentDock><ForYouPage status={status} navigate={navigate} /></PilotShell>}</PilotGate>
    case 'patients': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="patients" agentDock><PatientsPage navigate={navigate} /></PilotShell>}</PilotGate>
    case 'intake': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="intake"><IntakePage status={status} navigate={navigate} params={params} /></PilotShell>}</PilotGate>
    case 'patient': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="patients" agentDock><PatientPage id={route.id} navigate={navigate} /></PilotShell>}</PilotGate>
    case 'network': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="network" agentDock><NetworkPage status={status} navigate={navigate} /></PilotShell>}</PilotGate>
    case 'new_referral': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="patients"><NewReferralPage navigate={navigate} /></PilotShell>}</PilotGate>
    case 'referral': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="patients" agentDock><ReferralDetailPage id={route.id} status={status} navigate={navigate} /></PilotShell>}</PilotGate>
    case 'practice': return <PilotGate navigate={navigate} params={params}>{(status, reload) => <PilotShell status={status} navigate={navigate} section="profile"><ProfilePage status={status} reload={reload} navigate={navigate} /></PilotShell>}</PilotGate>
    case 'agent': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="agent" agentDock><AgentPage status={status} navigate={navigate} tab={resolveAgentTab(params.get('tab'))} /></PilotShell>}</PilotGate>
    case 'setup': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="agent"><SetupPage status={status} navigate={navigate} stage={params.get('stage') ? resolveSetupStage(params.get('stage')) : null} /></PilotShell>}</PilotGate>
    case 'rules': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="agent" agentDock><AgentPage status={status} navigate={navigate} tab="rules" /></PilotShell>}</PilotGate>
    case 'public_settings': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="profile"><PublicSettingsPage status={status} navigate={navigate} /></PilotShell>}</PilotGate>
    case 'metrics': return <PilotGate navigate={navigate} params={params}>{(status) => <PilotShell status={status} navigate={navigate} section="profile"><MetricsPage navigate={navigate} /></PilotShell>}</PilotGate>
    case 'public_profile': return <PublicProfilePage slug={route.slug} navigate={navigate} />
    case 'public_refer': return <PublicReferralPage slug={route.slug} navigate={navigate} />
    case 'sender': return <SenderStatusPage token={route.token} />
  }
}

/* ------------------------------------------------------------------ gate */

/** Server-derived gate: sign in → two-step sign-in → (invitation | confirm profile → approved
 * request → practice setup) → approval → workspace. Invite-only: no open self-service practice. */
function PilotGate({ navigate, params, children }: { navigate: Navigate; params: URLSearchParams; children: (status: PilotStatus, reload: () => void) => ReactNode }) {
  const { configured, loading, user, signOut } = useAuth()
  const [status, setStatus] = useState<PilotStatus | null>(null)
  const [error, setError] = useState('')
  const [signedOut, setSignedOut] = useState(false)
  const reload = useCallback(() => {
    getPilotStatus().then((next) => { setStatus(next); setError(''); setSignedOut(false) }).catch((err) => {
      // A session revoked elsewhere ("sign out everywhere", deactivation, MFA reset): say so plainly.
      if (err instanceof ApiError && err.status === 401) setSignedOut(true)
      setError(errorText(err, 'Could not open your workspace'))
    })
  }, [])
  // Keyed on the account, not the session object: a token refresh must not reload (or remount) the workspace.
  useEffect(() => { setStatus(null); if (user) reload() }, [user?.id, reload]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!configured) return <ClaimShell navigate={navigate}><div className="onboarding-panel"><p className="muted-note">Authentication is not configured in this environment.</p></div></ClaimShell>
  if (loading) return <ClaimShell navigate={navigate}><div className="onboarding-panel"><p className="muted-note">Checking your session…</p></div></ClaimShell>
  if (!user) return <ClaimShell navigate={navigate}><div className="onboarding-panel">
    <p className="eyebrow">Lamina pilot · invite-only</p>
    <h1>Your physician agent</h1>
    <p>Lamina works alongside you and your practice. It learns how you work, prepares what it can (today, starting with incoming referrals), and brings you only the decisions that need you.</p>
    <div className="onboarding-actions">
      <button className="button-primary" onClick={() => navigate(signInPath(pilotPaths.home))}>Sign in <span>→</span></button>
      <button className="text-button" onClick={() => navigate(signUpPath(pilotPaths.home))}>Request pilot access</button>
    </div>
    <p className="muted-note">Joining a practice? Open the invitation link you were sent. New practices are set up by invitation from the Lamina team, or after the team approves a request.</p>
  </div></ClaimShell>
  if (error) return <ClaimShell navigate={navigate}><div className="onboarding-panel">
    {signedOut && <><p className="eyebrow">Lamina pilot</p><h1>You’ve been signed out</h1></>}
    <div className="error-banner" role="alert">{error}</div>
    {signedOut
      ? <button className="button-primary" onClick={() => void signOut().then(() => navigate(signInWithReason('revoked')))}>Sign in again <span>→</span></button>
      : <button className="text-button" onClick={reload}>Try again</button>}
  </div></ClaimShell>
  if (!status) return <ClaimShell navigate={navigate}><div className="onboarding-panel"><p className="muted-note">Opening your workspace…</p></div></ClaimShell>

  switch (status.next_step) {
    case 'mfa': return <MfaPage status={status} navigate={navigate} onVerified={reload} />
    case 'access_ended': return <AccessEndedPage status={status} navigate={navigate} />
    case 'physician_onboarding': return <PhysicianOnboardingPage navigate={navigate} params={params} onConfirmed={reload}
      context={status.invitation ? <p className="pilot-access-note" role="note">You’re joining <strong>{status.invitation.practice_name}</strong> as a physician. Confirm your own professional profile — only you can; staff accounts can’t.</p> : undefined} />
    case 'practice_setup': return <PracticeSetupPage status={status} navigate={navigate} onCreated={reload} />
    case 'pilot_pending':
    case 'practice_pending': return <PendingPage status={status} navigate={navigate} reload={reload} />
    case 'unavailable': return <ClaimShell navigate={navigate}><div className="onboarding-panel"><p className="eyebrow">Lamina pilot</p><h1>Workspace unavailable</h1><p>This account can’t open a pilot workspace right now. Contact the Lamina team if you believe this is a mistake.</p></div></ClaimShell>
    case 'workspace': return <>{children(status, reload)}</>
  }
}

function PracticeFieldsForm({ initial, submitLabel, busyLabel, onSubmit, onCancel }: { initial: Partial<PracticeFields>; submitLabel: string; busyLabel: string; onSubmit: (fields: PracticeFields) => Promise<void>; onCancel?: () => void }) {
  const [fields, setFields] = useState<PracticeFields>({ name: initial.name ?? '', specialty: initial.specialty ?? '', website: initial.website ?? '', address: initial.address ?? '', phone: initial.phone ?? '', contact_email: initial.contact_email ?? '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key: keyof PracticeFields) => (event: React.ChangeEvent<HTMLInputElement>) => setFields((current) => ({ ...current, [key]: event.target.value }))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!fields.name?.trim()) { setError('Enter the practice name.'); return }
    setBusy(true); setError('')
    try { await onSubmit(fields) } catch (err) { setError(errorText(err, 'Could not save the practice.')) } finally { setBusy(false) }
  }
  return <form className="auth-form pilot-form" onSubmit={(event) => void submit(event)} aria-busy={busy}>
    <label><span>Practice name</span><input value={fields.name ?? ''} onChange={set('name')} required disabled={busy} /></label>
    <label><span>Specialty</span><input value={fields.specialty ?? ''} onChange={set('specialty')} disabled={busy} /></label>
    <label><span>Address</span><input value={fields.address ?? ''} onChange={set('address')} disabled={busy} /></label>
    <div className="pilot-form-row">
      <label><span>Phone</span><input value={fields.phone ?? ''} onChange={set('phone')} disabled={busy} /></label>
      <label><span>Referral contact email</span><input type="email" value={fields.contact_email ?? ''} onChange={set('contact_email')} disabled={busy} /></label>
    </div>
    <label><span>Website</span><input value={fields.website ?? ''} onChange={set('website')} disabled={busy} /></label>
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="onboarding-actions">
      <button className="button-primary" type="submit" disabled={busy}>{busy ? busyLabel : submitLabel} <span>→</span></button>
      {onCancel && <button className="text-button" type="button" onClick={onCancel} disabled={busy}>Cancel</button>}
    </div>
  </form>
}

function PracticeSetupPage({ status, navigate, onCreated }: { status: PilotStatus; navigate: Navigate; onCreated: () => void }) {
  const defaults = status.practice_defaults
  const identity = status.physician_onboarding.confirmed_identity?.identity
  return <ClaimShell navigate={navigate}><div className="onboarding-panel">
    <p className="eyebrow">Step 3 · Your practice</p>
    <h1>Set up your practice</h1>
    <p>Referrals, rules, and your team belong to the practice. {identity ? `We prefilled what NPPES lists for ${identity.display_name}.` : ''} Confirm or edit it — nothing here is published.</p>
    {defaults?.source && <p className="muted-note">{defaults.source}</p>}
    <PracticeFieldsForm initial={defaults ?? {}} submitLabel="Create practice" busyLabel="Creating…" onSubmit={async (fields) => { await createPractice(fields); onCreated() }} />
    <p className="muted-note">You can invite staff after the practice is created.</p>
  </div></ClaimShell>
}

function PendingPage({ status, navigate, reload }: { status: PilotStatus; navigate: Navigate; reload: () => void }) {
  const staff = status.next_step === 'practice_pending'
  // No practice yet: an access request the Lamina team reviews (invite-only).
  if (!status.practice) return <ClaimShell navigate={navigate}><div className="onboarding-panel">
    <p className="eyebrow">Pilot access request</p>
    <h1>Your request is with the Lamina team</h1>
    <p>Your professional profile is confirmed. Lamina opens new practices by invitation or after the team reviews a request; once yours is approved, you’ll set up your practice here.</p>
    <p className="muted-note">You don’t need to do anything else. No referral or patient information is stored until then.</p>
    <button className="text-button" onClick={reload}>Check status again</button>
  </div></ClaimShell>
  return <ClaimShell navigate={navigate}><div className="onboarding-panel">
    <p className="eyebrow">Pilot approval</p>
    <h1>{status.practice?.name ?? 'Your practice'} is awaiting approval</h1>
    <p>{staff
      ? 'You’ve joined this practice. Its workspace opens once Lamina approves the practice’s physician.'
      : status.role === 'physician' && !status.is_admin
      ? 'You’ve joined this practice and confirmed your professional profile. Your workspace opens here once the Lamina team approves your physician account.'
      : 'Your professional profile is confirmed and your practice is set up. Lamina is onboarding a small number of pilot practices; your workspace opens here once the team approves your account.'}</p>
    <p className="muted-note">No referral or patient information is available until approval.</p>
    <button className="text-button" onClick={reload}>Check status again</button>
  </div></ClaimShell>
}

/* ----------------------------------------------------------------- shell */

/** The demo's five general physician destinations, in the demo's order. Patients is the
 * clinical workspace (today: received referrals as patient work items); Network is the
 * pilot's own page and shows only real relationships — never the demo roster. */
const navFor = (physician: boolean, doctor: string): NavEntry[] => [
  { id: 'home', title: 'Home', icon: <HomeNavIcon />, path: pilotPaths.home },
  { id: 'for-you', title: 'For you', icon: <ForYouNavIcon />, path: pilotPaths.forYou },
  // Run 3: received documents (upload, fax, email) waiting to be routed.
  { id: 'intake', title: 'Intake', icon: <IntakeNavIcon />, path: pilotPaths.intake },
  { id: 'patients', title: 'Patients', icon: '✦', path: pilotPaths.patients },
  { id: 'network', title: 'Network', icon: <NetworkNavIcon />, path: pilotPaths.network },
  // Staff see the physician's agent in the third person; the phone tab bar uses the short label.
  { id: 'agent', title: physician ? 'Your Agent' : `${doctor}’s agent`, shortTitle: physician ? 'Your Agent' : 'Agent', icon: <AgentNavIcon />, path: pilotPaths.agent },
]

/** The demo's agent-first physician shell around real pilot pages. Physician-only
 * destinations (public page, metrics) are hidden for staff, never shown disabled. */
function PilotShell({ status, navigate, section, agentDock = false, children }: { status: PilotStatus; navigate: Navigate; section: string; agentDock?: boolean; children: ReactNode }) {
  const { user, signOut } = useAuth()
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  // Session safety: idle sign-out on this device, with a warning first.
  const idleMinutes = status.practice?.idle_timeout_minutes ?? 30
  const onIdle = useCallback(() => { void signOut().then(() => navigate(signInWithReason('idle', idleMinutes))) }, [signOut, navigate, idleMinutes])
  const idle = useIdleSignOut(onIdle, idleMinutes)
  const account = <AccountMenu initials={me.initials} name={me.name} items={[
    { label: 'Profile & practice', onSelect: () => navigate(pilotPaths.practice) },
    ...(physician ? [{ label: 'Public physician profile', onSelect: () => navigate(pilotPaths.publicProfile) }, { label: 'Pilot metrics', onSelect: () => navigate(pilotPaths.metrics) }] : []),
    { label: 'Sign-in & security', onSelect: () => navigate(`${pilotPaths.practice}#security`) },
    'divider',
    { note: `${status.practice?.name ?? 'Your practice'} · ${me.role}` },
    ...(user?.email ? [{ note: user.email }] : []),
    { label: 'Sign out', onSelect: () => void signOut().then(() => navigate(pilotPaths.home)) },
  ]} />
  // Run 5: one persistent agent panel for every main page; the page says what is on screen.
  const [scope, setScope] = useState<AgentScope | null>(null)
  return <LaminaShell items={navFor(physician, physicianLabel(status.physician_name))} section={section} navigate={navigate} homePath={pilotPaths.home} account={account} status={`Pilot · ${me.role}`} agentDock={agentDock}>
    {idle.warning && <IdleWarning onStay={idle.stay} />}
    <AgentScopeContext.Provider value={setScope}>{children}</AgentScopeContext.Provider>
    {agentDock && <PracticeAgentDock key={scope?.kind === 'referral' ? scope.referralId : section} status={status} navigate={navigate} section={section} scope={scope} />}
  </LaminaShell>
}

/* ------------------------------------------------------------------ home */

function PilotHomePage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const { user } = useAuth()
  const { home, needs, error, loading } = useHomeData(status)
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  const top = needs.slice(0, 3)
  const hidden = needs.length - top.length
  const prepared = home?.prepared ?? []
  const waiting = home?.waiting ?? []
  // A brand-new practice: the only thing "needing you" is adding rules. Say that plainly rather
  // than "I've prepared what I can" over a server briefing of "Nothing needs you right now."
  const setupOnly = needs.length > 0 && needs.every((item) => item.kind === 'setup_rules' || item.kind === 'setup') && prepared.length === 0 && waiting.length === 0
  const inSetup = needs.some((item) => item.kind === 'setup')
  const statusLine = loading ? 'Reviewing what’s come in for your practice…'
    : setupOnly && inSetup ? 'Let’s finish setting up how I represent you.'
    : setupOnly ? (physician ? 'I need your referral criteria before I can triage.' : 'Waiting on the physician’s referral criteria before I can triage.')
    : needs.length ? 'I’ve prepared what I can. The rest needs you.' : 'All caught up. I’ll keep watching.'
  return <main className="agent-home" aria-label="Home">
    <h1 className="agent-home-greeting">{me.firstName ? timeAwareGreeting(me.firstName) : `${greetingPrefix(new Date().getHours())}.`}</h1>
    <div className="agent-status" role="status"><AgentOrb /><span>{statusLine}</span></div>
    {error && <p className="agent-home-error" role="alert">{error}</p>}
    {home && <>
      {setupOnly && inSetup
        ? <p className="agent-brief">A short guided setup — about 5–10 minutes — tells me which referrals you see, what you need with them, and what you decide yourself. Until then I can record referrals but don’t represent you yet.</p>
        : setupOnly
        ? <p className="agent-brief">{physician ? 'Tell me which referrals you see and what you need with them. Until then I can record referrals, but I can’t judge fit or completeness.' : 'Until the physician adds referral rules, I can record referrals but can’t judge fit or completeness.'}</p>
        : <p className="agent-brief">{home.briefing.lead}{home.briefing.detail && <> {home.briefing.detail}</>}{home.briefing.tail && <>{' '}<span className="agent-brief-quiet">{home.briefing.tail}</span></>}</p>}
      {top.length > 0 && <section className="agent-needs for-you-section" aria-label="Needs you">
        <h2 className="agent-label">Needs you</h2>
        <div className="agent-list">{top.map((item, index) => <NeedRow key={`${item.kind}-${item.referral_id ?? item.proposal_id ?? item.question_id ?? index}`} item={item} navigate={navigate} />)}</div>
        {hidden > 0 && <button className="agent-link" onClick={() => navigate(pilotPaths.forYou)}>See {hidden} more in For you →</button>}
      </section>}
      {prepared.length > 0 && <section className="for-you-section" aria-label="Prepared for you">
        <h2 className="agent-label">Prepared for you</h2>
        <div className="agent-list">{prepared.slice(0, 3).map((item, index) => <QuietRow key={`${item.kind}-${item.referral_id ?? index}`} item={item} navigate={navigate} />)}</div>
      </section>}
      {waiting.length > 0 && <section className="for-you-section" aria-label="Waiting on others">
        <h2 className="agent-label">Waiting on others</h2>
        <div className="agent-list">{waiting.slice(0, 3).map((item, index) => <QuietRow key={`${item.kind}-${item.referral_id ?? index}`} item={item} navigate={navigate} />)}</div>
        {(waiting.length > 3 || prepared.length > 3) && <button className="agent-link" onClick={() => navigate(pilotPaths.forYou)}>See everything in For you →</button>}
      </section>}
      <AwayLog done={home.done} navigate={navigate} />
    </>}
  </main>
}

/** For you: the full queue — everything the agent can't or shouldn't finish alone. */
function ForYouPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const { home, needs, error, loading } = useHomeData(status)
  const prepared = home?.prepared ?? []
  const waiting = home?.waiting ?? []
  const done = home?.done ?? []
  const statusLine = needs.length
    ? `${countWord(needs.length)} ${needs.length === 1 ? 'thing needs' : 'things need'} you${waiting.length ? ` · ${waiting.length} waiting on others` : ''}`
    : 'You’re all caught up.'
  return <main className="agent-home for-you" aria-label="For you">
    <h1 className="agent-home-greeting">For you</h1>
    <div className="agent-status muted">{loading ? 'Gathering everything that needs you…' : statusLine}</div>
    <p className="for-you-intro">Everything I can’t or shouldn’t finish without your team. I prepare what I can and bring the rest here.</p>
    {error && <p className="agent-home-error" role="alert">{error}</p>}
    {home && <>
      {needs.length > 0 && <section className="for-you-section" aria-label="Needs you"><h2 className="agent-label">Needs you</h2>
        <div className="agent-list">{needs.map((item, index) => <NeedRow key={`${item.kind}-${item.referral_id ?? item.proposal_id ?? item.question_id ?? index}`} item={item} navigate={navigate} />)}</div>
      </section>}
      {prepared.length > 0 && <section className="for-you-section" aria-label="Prepared for you"><h2 className="agent-label">Prepared for you</h2>
        <div className="agent-list">{prepared.map((item, index) => <QuietRow key={`${item.kind}-${item.referral_id ?? index}`} item={item} navigate={navigate} />)}</div>
      </section>}
      {waiting.length > 0 && <section className="for-you-section" aria-label="Waiting on others"><h2 className="agent-label">Waiting on others</h2>
        <div className="agent-list">{waiting.map((item, index) => <QuietRow key={`${item.kind}-${item.referral_id ?? index}`} item={item} navigate={navigate} />)}</div>
      </section>}
      {done.length > 0 && <section className="for-you-section" aria-label="Done recently"><h2 className="agent-label">Done recently</h2>
        <div className="agent-list">{done.map((item, index) => <button className="agent-item quiet done" key={`${item.kind}-${index}`} onClick={() => navigate(item.path)}>
          <div className="agent-item-text"><div className="agent-item-title">{item.title}</div>{item.detail && <div className="agent-item-sub">{item.detail}</div>}</div>
          <span className="agent-item-when">{logTime(item.at)}</span>
        </button>)}</div>
      </section>}
    </>}
  </main>
}

/** Needs-you entries, plus the one setup step Lamina can't work without (rules). */
function useHomeData(status: PilotStatus) {
  const [home, setHome] = useState<HomeProjection | null>(null)
  const [rules, setRules] = useState<PracticeRule[] | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    getHome().then(setHome).catch((err) => setError(errorText(err, 'Could not load your day')))
    getPracticeRules().then(setRules).catch(() => setRules([]))
  }, [])
  useEffect(() => { load() }, [load])
  useOnPilotDataChange(load) // agent drafts/proposals and any other write show up without a reload
  const physician = status.role === 'physician'
  // While the agent is being set up, the server's "Finish setting up" item replaces this one.
  const serverSetup = (home?.needs_you ?? []).some((item) => item.kind === 'setup')
  const setup: HomeItem[] = rules && rules.length === 0 && !serverSetup ? [{
    kind: 'setup_rules', title: 'Teach Lamina your referral criteria', path: pilotPaths.agentTab('rules'), action: physician ? 'Add rules' : 'View',
    detail: physician ? 'Until you add a rule I can record referrals but can’t judge fit or completeness.' : 'The physician hasn’t added referral rules yet, so I can record referrals but can’t judge fit or completeness.',
  }] : []
  const needs = [...setup, ...(home?.needs_you ?? [])]
  return { home, needs, error, loading: !home && !error }
}

function NeedRow({ item, navigate }: { item: HomeItem; navigate: Navigate }) {
  return <div className="agent-item" data-kind={item.kind}>
    <div className="agent-item-text"><div className="agent-item-title">{item.title}</div>{item.detail && <div className="agent-item-sub">{item.detail}</div>}</div>
    <button className="agent-btn primary" onClick={() => navigate(item.path)} aria-label={`${item.action ?? 'Open'} ${item.title}`}>{item.action ?? 'Open'}</button>
  </div>
}

function QuietRow({ item, navigate }: { item: HomeItem; navigate: Navigate }) {
  return <div className="agent-item quiet" data-kind={item.kind}>
    <div className="agent-item-text"><div className="agent-item-title">{item.title}</div>{item.detail && <div className="agent-item-sub">{item.detail}</div>}</div>
    <button className="agent-btn" onClick={() => navigate(item.path)} aria-label={`${item.action ?? 'Open'} ${item.title}`}>{item.action ?? 'Open'}</button>
  </div>
}

/** "While you were away": a quiet line that opens the log of what happened. */
function AwayLog({ done, navigate }: { done: HomeItem[]; navigate: Navigate }) {
  const [open, setOpen] = useState(false)
  const byAgent = done.filter((item) => item.by_agent).length
  const line = byAgent
    ? `While you were away I handled ${countWord(byAgent).toLowerCase()} thing${byAgent === 1 ? '' : 's'} on my own.`
    : done.length ? `While you were away there ${done.length === 1 ? 'was one update' : `were ${countWord(done.length).toLowerCase()} updates`}.` : 'While you were away nothing new needed handling.'
  return <section className="agent-away" aria-label="While you were away">
    <p className="agent-away-line"><span>{line}</span>
      {done.length > 0 && <button className="agent-link" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? 'Hide' : byAgent ? 'See what I did' : 'See what changed'}</button>}
    </p>
    {open && <div className="agent-log">{done.slice(0, 10).map((entry, index) => <button key={`${entry.kind}-${index}`} className="agent-log-row" onClick={() => navigate(entry.path)}>
      <span className="agent-log-time">{logTime(entry.at)}</span><span>{entry.title}</span>
    </button>)}</div>}
  </section>
}

/** The practice's conversational agent in the demo's docked conversation, for every
 * member of the practice. It answers, explains, and PREPARES; the backend decides what
 * each role may do (staff can't teach), and any card that changes state runs an
 * existing endpoint only when the person clicks it. */
/** What each page is called in "Looking at: …" when nothing more specific is on screen. */
const pageLabel = (section: string, physician: boolean, doctor: string) => ({
  home: 'Home', 'for-you': 'For you', patients: 'Patients', network: 'Network',
  agent: physician ? 'Your Agent' : `${doctor}’s agent`,
} as Record<string, string>)[section] ?? 'Lamina'

/** Page-aware suggestions (3–4), worded for the reader's role. Only questions the agent can answer
 * from the practice's own records; nothing implies a capability Lamina doesn't have. */
function panelSuggestions(section: string, scope: AgentScope | null, general: boolean, physician: boolean, doctor: string): string[] {
  if (scope?.kind === 'referral' && !general) {
    if (scope.closed) return ['Summarize what happened.', 'Why this recommendation?']
    return scope.missing
      ? ['What’s missing for this referral?', 'Why this recommendation?', 'Prepare a request for the missing information.', 'Summarize what happened.']
      : ['Why this recommendation?', 'Summarize what happened.', 'What’s missing for this referral?']
  }
  if (scope?.kind === 'patient' && !general) return [`Summarize ${scope.patientName}’s referrals.`, `What’s still missing for ${scope.patientName}?`, `What happened most recently with ${scope.patientName}?`]
  switch (section) {
    case 'patients': return ['Which patients have referrals waiting on me?', 'Who needs follow-up?', 'Which referrals are waiting on information?']
    case 'network': return ['Which referrals are waiting on the referring office?', 'What can you help with?', 'What needs attention today?']
    case 'agent': return physician
      ? ['How do you currently represent me?', 'What have you learned recently?', 'How would you triage a new referral that’s missing recent labs?']
      : [`How does the agent represent ${doctor}?`, 'What has it learned recently?', 'What can you help with?']
    case 'for-you': return physician
      ? ['What needs my attention today?', 'What did you prepare for me?', 'Which referrals are waiting on information?']
      : ['What needs attention today?', 'What did you prepare?', 'Which referrals are waiting on information?']
    default: return physician
      ? ['What needs my attention today?', 'Which referrals are waiting on information?', 'How do I teach you a preference, like eConsult for stable questions?']
      : ['What needs attention today?', 'Which referrals are waiting on information?', 'What can you help with?']
  }
}

/** The practice's agent in ONE persistent panel on every main page, with ONE conversation thread.
 * It answers, explains and PREPARES; the backend decides what each role may do (staff can't teach)
 * and re-validates the referral in scope against the user's own practice. Any card that changes
 * state runs an existing endpoint only when the person clicks it. On a referral it is scoped to that
 * referral by default, with a one-click switch to general questions. */
function PracticeAgentDock({ status, navigate, section, scope }: { status: PilotStatus; navigate: Navigate; section: string; scope: AgentScope | null }) {
  const { user } = useAuth()
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  const dataVersion = usePilotDataVersion()
  const doctor = physicianLabel(status.physician_name)
  const [general, setGeneral] = useState(false)
  const referral = scope?.kind === 'referral' ? scope : null
  const scoped = referral && !general ? referral : null
  const toReply = (body: AgentReplyBody | null, text: string): DockReply => body ?? { paragraphs: [text] }
  const onSend = async (text: string): Promise<DockReply> => {
    try {
      const { reply } = await sendAssistantMessage(text, scoped?.referralId)
      return toReply(reply.reply, reply.text)
    } catch (err) { throw new Error(errorText(err, 'I couldn’t take that in just now. Try again in a moment.')) }
  }
  // Only ever runs on a human click on a card; each branch is an existing endpoint.
  const onCard = async (card: DockCard) => {
    const action = card.execute as AgentCardExecute | undefined
    if (!action) return
    try {
      if (action.type === 'create_information_request') await requestInformation(action.referral_id, action.items, '')
      else if (action.type === 'escalate') await escalateReferral(action.referral_id, '')
      else if (action.type === 'open_referral_draft') { setReferralPrefill(action.draft); navigate(pilotPaths.newReferral) }
    } catch (err) { throw new Error(errorText(err, 'That didn’t work. Open the referral to try again.')) }
  }
  // One thread: every turn, each question labelled with the referral it was about.
  // Referral names for the "About <patient>" tags are read once per panel and only re-read when a
  // turn mentions a referral not seen yet -- not on every data change (fewer parallel requests).
  const names = useRef(new Map<string, string>())
  const loadHistory = () => getAssistant().then(async (data) => {
    const unknown = data.messages.some((message) => message.context_referral_id && !names.current.has(message.context_referral_id))
    if (unknown) {
      const referrals = await listReferrals().catch(() => [] as ReferralSummary[])
      names.current = new Map(referrals.map((item) => [item.id, item.patient_name]))
    }
    return dockMessagesFrom(data.messages).map((message, index) => {
      const about = data.messages[index].role === 'user' ? data.messages[index].context_referral_id : null
      return about ? { ...message, context: `About ${names.current.get(about) ?? 'a referral'}` } : message
    })
  })
  const patient = scope?.kind === 'patient' ? scope : null
  const lookingAt = scoped ? `${scoped.patientName} · ${scoped.referralType}` : patient && !general ? patient.patientName : pageLabel(section, physician, doctor)
  const contextBar = <>
    <span className="agent-dock-looking">Looking at: <strong>{lookingAt}</strong></span>
    {(referral ?? patient) && <button type="button" className="text-button agent-dock-scope" aria-pressed={!general} onClick={() => setGeneral((value) => !value)}>
      {general ? `Ask about ${(referral ?? patient)!.patientName}` : 'Ask in general'}</button>}
  </>
  const greeting = scoped
    ? `I’m looking at ${scoped.patientName}’s ${scoped.referralType} referral with you. Ask why I recommended what I did, what’s missing, or what has happened so far, or have me prepare the next step.`
    : patient && !general
      ? `I’m looking at ${patient.patientName}’s record with you. Ask about their referrals: what’s missing, what happened, or what comes next.`
      : `Hi${me.firstName ? ` ${me.firstName}` : ''}. Ask me what needs attention, why I recommended something, or to prepare a request or referral draft.${physician ? ' You can also teach me how you like to work; I’ll draft it for you to confirm.' : ` If you think I should handle something differently, tell me: I’ll pass it to ${doctor} as a suggestion.`}`
  return <AgentDock key={scoped || (patient && !general) ? 'scoped' : 'general'} title={physician ? 'Your agent' : `${doctor}’s agent`}
    subtitle={`${status.practice?.name ?? 'Your practice'} · prepares, ${physician ? 'you decide' : `${doctor} decides`}`}
    placeholder={physician ? 'Ask or teach your agent…' : `Ask about a referral, or suggest something for ${doctor} to confirm…`}
    greeting={greeting} greetingAfterHistory contextBar={contextBar} rememberKey="lamina.pilot.agentPanel"
    suggestions={panelSuggestions(section, scope, general, physician, doctor)}
    onSend={onSend} navigate={navigate} onCard={onCard} refreshKey={dataVersion} loadHistory={loadHistory} />
}

/* ------------------------------------------------------------- referrals */
/* Patients: the general clinical workspace. Rows are patient work items (today only
 * received referrals); the row component knows nothing referral-specific. */

/** Patient work items in the demo Patients worklist treatment. */
function PatientWorkRows({ items, navigate }: { items: PatientWorkItem[]; navigate: Navigate }) {
  return <div className="lam-list patient-worklist">{items.map((item) => <button key={item.key} className="lam-row worklist-row pilot-patient-row" onClick={() => navigate(item.path)}>
    <span className="lam-row-mark patient-row-avatar">{item.patient.initials}</span>
    <span className="lam-row-main"><strong>{item.patient.name}</strong><small>{item.episode.title} · {item.episode.summary}</small><small>{item.episode.source} · {formatDate(item.episode.at)}</small></span>
    <span className={`worklist-status ${item.status.tone}`}>{item.status.label}</span>
    <span className="worklist-next-step">{item.nextStep}</span>
    <span className="worklist-updated">{item.flag}</span>
  </button>)}</div>
}

function PatientsPage({ navigate }: { navigate: Navigate }) {
  const [items, setItems] = useState<PatientWorkItem[] | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const load = () => { listReferrals().then((rows) => setItems(rows.map(receivedReferralWorkItem))).catch((err) => setError(errorText(err, 'Could not load patients'))) }
  useEffect(load, [])
  useOnPilotDataChange(load)
  const { active, awaitingScheduling, closed } = patientWorkSections(items ?? [], query)
  return <main className="page-shell selector-page">
    <header className="selector-header">
      <div><p className="eyebrow">Your patients</p><h1>Patients</h1><p>Patients with active work in your practice, including new referrals awaiting review.</p></div>
      <button className="button-primary" onClick={() => navigate(pilotPaths.newReferral)}>New referral <span>+</span></button>
    </header>
    <label className="patient-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" /></svg><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search patients, clinical problem, or referring clinician…" aria-label="Search patients" /></label>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {!items && !error && <PageLoading label="Opening patients…" />}
    {active.length > 0 && <section className="patient-worklist-section">
      <div className="home-section-heading"><h2>Active patients</h2><span>{active.length}</span></div>
      <PatientWorkRows items={active} navigate={navigate} />
    </section>}
    {/* Accepted ≠ previous care: the visit isn't booked. Lamina has no scheduling data, so these
      * wait here; nothing is shown as scheduled or completed. */}
    {awaitingScheduling.length > 0 && <section className="patient-worklist-section">
      <div className="home-section-heading"><h2>Accepted — awaiting scheduling</h2><span>{awaitingScheduling.length}</span></div>
      <p className="muted-note">Accepted by the physician. Book these visits in your scheduling system — scheduling isn’t connected to Lamina yet.</p>
      <PatientWorkRows items={awaitingScheduling} navigate={navigate} />
    </section>}
    {closed.length > 0 && <section className="patient-worklist-section">
      <div className="home-section-heading"><h2>Closed referrals</h2><span>{closed.length}</span></div>
      <PatientWorkRows items={closed} navigate={navigate} />
    </section>}
    {items && active.length + awaitingScheduling.length + closed.length === 0 && <div className="empty-state specialist-empty">
      <LaminaMark />
      <h2>{items.length ? 'No patients found' : 'No patients yet'}</h2>
      <p>{items.length ? 'Try a different name, clinical problem, or clinician.' : 'Patients appear here as work arrives. Enter the first referral your practice receives and Lamina will triage it against your rules.'}</p>
      {!items.length && <button className="button-primary" onClick={() => navigate(pilotPaths.newReferral)}>New referral <span>+</span></button>}
    </div>}
    {items && items.length > 0 && <p className="network-roster-note">Each row is one piece of patient work, such as a received referral. In the pilot, Lamina doesn’t combine rows into a single patient record.</p>}
  </main>
}

function NewReferralPage({ navigate }: { navigate: Navigate }) {
  // An agent-prepared draft (if any) prefills the form once; nothing is saved until submit.
  const [form, setForm] = useState<ReferralForm>(() => ({ ...emptyReferralForm(), ...(takeReferralPrefill() ?? {}) }))
  const [file, setFile] = useState<File | null>(null)
  const [rules, setRules] = useState<PracticeRule[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => { getPracticeRules().then(setRules).catch(() => setRules([])) }, [])
  const set = (key: keyof ReferralForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((current) => ({ ...current, [key]: event.target.value }))
  const matching = rules.filter((rule) => rule.referral_type.toLowerCase() === form.referralType.trim().toLowerCase())
  // Structured selector: the practice's own referral types, or "Other" with the sender's wording.
  // An "Other" type is kept as submitted; triage then asks the team to confirm the type.
  const types = [...new Set(rules.map((rule) => rule.referral_type))].sort()
  const knownType = types.find((type) => type.toLowerCase() === form.referralType.trim().toLowerCase())
  const [otherType, setOtherType] = useState(false)
  const typeChoice = knownType ?? (otherType || form.referralType ? '__other__' : '')
  const requirementOptions = matching.flatMap((rule) => [...rule.content.required, ...rule.content.helpful])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const problems = referralFormErrors(form)
    setErrors(problems)
    if (problems.length) return
    setBusy(true)
    try {
      const created = await createReferral(referralPayload(form, Boolean(file)))
      if (file) {
        try { await uploadReferralDocument(created.referral.id, file) }
        catch (err) { setErrors([`The referral was saved, but the document upload failed: ${errorText(err, 'upload failed')}. Add it from the referral page.`]); navigate(pilotPaths.referral(created.referral.id)); return }
      }
      navigate(pilotPaths.referral(created.referral.id))
    } catch (err) { setErrors([errorText(err, 'Could not save the referral.')]) } finally { setBusy(false) }
  }
  return <main className="page-shell selector-page pilot-form-page">
    <button className="text-button back-link" onClick={() => navigate(pilotPaths.patients)}>← All patients</button>
    <header className="selector-header"><div><p className="eyebrow">Referral intake</p><h1>New referral</h1><p>Enter what the referring office sent. Lamina never looks the patient up elsewhere — it works only from what you enter and attach.</p></div></header>
    <form className="auth-form pilot-form" onSubmit={(event) => void submit(event)} aria-busy={busy}>
      <fieldset><legend>Referring clinician</legend>
        <label><span>Name</span><input value={form.senderName} onChange={set('senderName')} disabled={busy} /></label>
        <div className="pilot-form-row">
          <label><span>Practice</span><input value={form.senderPractice} onChange={set('senderPractice')} disabled={busy} /></label>
          <label><span>Contact (fax, phone, or email)</span><input value={form.senderContact} onChange={set('senderContact')} disabled={busy} /></label>
        </div>
        <label><span>NPI (optional)</span><input inputMode="numeric" value={form.senderNpi} onChange={set('senderNpi')} disabled={busy} /></label>
      </fieldset>
      <fieldset><legend>Patient</legend>
        <div className="pilot-form-row">
          <label><span>Name</span><input value={form.patientName} onChange={set('patientName')} disabled={busy} /></label>
          <label><span>Date of birth</span><input type="date" value={form.patientDob} onChange={set('patientDob')} disabled={busy} /></label>
        </div>
        <div className="pilot-form-row">
          <label><span>Phone</span><input value={form.patientPhone} onChange={set('patientPhone')} disabled={busy} /></label>
          <label><span>Insurance</span><input value={form.patientInsurance} onChange={set('patientInsurance')} disabled={busy} /></label>
        </div>
        <label><span>Chart / MRN (optional)</span><input value={form.patientExternalId} onChange={set('patientExternalId')} disabled={busy} /></label>
      </fieldset>
      <fieldset><legend>Referral</legend>
        {types.length > 0
          ? <label><span>Referral type</span><select value={typeChoice} disabled={busy} onChange={(event) => {
            const value = event.target.value
            setOtherType(value === '__other__')
            setForm((current) => ({ ...current, referralType: value === '__other__' ? '' : value }))
          }}>
            <option value="">Choose a referral type…</option>
            {types.map((type) => <option key={type} value={type}>{type}</option>)}
            <option value="__other__">Other — not one of our types</option>
          </select></label>
          : null}
        {(types.length === 0 || typeChoice === '__other__') && <label><span>{types.length ? 'Referral type as the sender wrote it' : 'Referral type'}</span><input value={form.referralType} onChange={set('referralType')} disabled={busy} placeholder="e.g. Diabetes management" /></label>}
        {typeChoice === '__other__' && form.referralType.trim() && <p className="muted-note">Lamina keeps this wording and will ask your team to confirm which of your referral types applies before using a rule.</p>}
        <label><span>Reason for referral</span><textarea rows={3} value={form.reason} onChange={set('reason')} disabled={busy} /></label>
        <label><span>Clinical context (optional)</span><textarea rows={4} value={form.clinicalContext} onChange={set('clinicalContext')} disabled={busy} /></label>
        <div className="pilot-form-row">
          <label><span>Priority marked by sender</span><select value={form.senderPriority} onChange={set('senderPriority')} disabled={busy}><option value="">Not marked</option><option value="routine">Routine</option><option value="soon">Soon</option><option value="urgent">Urgent</option></select></label>
          <label><span>Date received</span><input type="datetime-local" value={form.receivedAt} onChange={set('receivedAt')} disabled={busy} /></label>
        </div>
      </fieldset>
      {requirementOptions.length > 0 && <fieldset><legend>Information included with the referral</legend>
        <p className="muted-note">Record what the referral already contains so Lamina can check completeness. Leave anything not provided blank.</p>
        {requirementOptions.map((requirement) => {
          const item = form.items.find((entry) => entry.key === requirement.key) ?? { key: requirement.key, value: '', observedDate: '' }
          const update = (patch: Partial<typeof item>) => setForm((current) => ({ ...current, items: [...current.items.filter((entry) => entry.key !== requirement.key), { ...item, ...patch }] }))
          return <div className="pilot-form-row" key={requirement.key}>
            <label><span>{requirement.label}{requirement.required ? '' : ' (helpful)'}</span><input value={item.value} onChange={(event) => update({ value: event.target.value })} disabled={busy} placeholder="Value or summary" /></label>
            <label><span>Date{requirement.freshness_days ? ` (needed within ${requirement.freshness_days} days)` : ''}</span><input type="date" value={item.observedDate} onChange={(event) => update({ observedDate: event.target.value })} disabled={busy} /></label>
          </div>
        })}
      </fieldset>}
      <fieldset><legend>Referral document (optional)</legend>
        <label><span>PDF, image, or text file · 15 MB max</span><input type="file" accept="application/pdf,image/png,image/jpeg,image/tiff,text/plain" onChange={(event) => setFile(event.target.files?.[0] ?? null)} disabled={busy} /></label>
        <p className="muted-note">Stored privately for your practice. Text in PDFs and images isn’t read automatically yet — record key facts above.</p>
      </fieldset>
      {errors.length > 0 && <div className="error-banner" role="alert">{errors.map((message) => <p key={message}>{message}</p>)}</div>}
      <button className="button-primary" type="submit" disabled={busy}>{busy ? 'Saving and triaging…' : 'Save and triage'} <span>→</span></button>
    </form>
  </main>
}

/* -------------------------------------------------------------- detail */

function RequirementRow({ requirement, referralId, canRecord, canVerify, onDetail }: { requirement: RequirementAssessment; referralId: string; canRecord: boolean; canVerify: boolean; onDetail: (detail: ReferralDetail) => void }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(requirement.evidence?.quote ?? '')
  // A proposed document item's own date (when the quote has one) starts the confirm form.
  const [date, setDate] = useState(requirement.evidence_date ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fromDocument = requirement.state === 'proposed_from_document' && requirement.evidence?.document_id
  const save = async () => {
    if (!value.trim()) { setError('Enter the value or a short summary.'); return }
    setBusy(true); setError('')
    try {
      onDetail(await recordReferralItem(referralId, {
        key: requirement.key, value: value.trim(), observed_date: date || null,
        document_id: fromDocument ? requirement.evidence?.document_id : null, page: fromDocument ? requirement.evidence?.page : null,
      }))
      setOpen(false)
    } catch (err) { setError(errorText(err, 'Could not record this item.')) } finally { setBusy(false) }
  }
  // The referring office typed a value: received, not verified. Verifying keeps the sender's
  // value and provenance and adds who checked it; only then can the requirement be satisfied.
  const reported = requirement.state === 'sender_reported'
  const verify = async () => {
    setBusy(true); setError('')
    try { onDetail(await verifyReferralItem(referralId, requirement.key)) }
    catch (err) { setError(errorText(err, 'Could not verify this item.')) } finally { setBusy(false) }
  }
  return <li className={`pilot-requirement state-${requirement.state}`}>
    <div className="pilot-requirement-main">
      <strong>{requirement.label}{requirement.required ? '' : ' (helpful)'}</strong>
      <span className="pilot-requirement-state">{REQUIREMENT_STATE_LABELS[requirement.state]}</span>
      <span className="muted-note">{requirement.detail}{requirement.freshness_days ? ` · needed within ${requirement.freshness_days} days` : ''}</span>
      {requirement.evidence?.quote && <blockquote>“{requirement.evidence.quote}”{requirement.evidence.page ? ` — page ${requirement.evidence.page}` : ''}</blockquote>}
      {requirement.state === 'proposed_from_document' && requirement.window_status === 'outside' && <p className="pilot-window-flag" role="note"><strong>Outside the window.</strong> This result is older than the rule allows — a person still decides whether it counts.</p>}
      {requirement.state === 'proposed_from_document' && requirement.window_status === 'undated' && <p className="pilot-window-flag undated" role="note">{requirement.window_note}.</p>}
    </div>
    {reported && canVerify && !open && <div className="pilot-actions">
      <button className="button-secondary" disabled={busy} onClick={() => void verify()}>{busy ? 'Verifying…' : 'Verify'}</button>
      <button className="text-button" disabled={busy} onClick={() => setOpen(true)}>Record a different value</button>
    </div>}
    {!open && error && <p className="error-banner" role="alert">{error}</p>}
    {canRecord && !reported && requirement.state !== 'satisfied' && !open && <button className="button-secondary pilot-requirement-action" aria-label={`${fromDocument ? 'Confirm from document' : 'Record received'}: ${requirement.label}`} onClick={() => setOpen(true)}>{fromDocument ? 'Confirm from document…' : 'Record received…'}</button>}
    {open && <div className="pilot-inline-form">
      <label><span>Value</span><input value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} /></label>
      <label><span>Date of result</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} disabled={busy} /></label>
      {error && <p className="error-banner" role="alert">{error}</p>}
      <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button><button className="text-button" onClick={() => setOpen(false)}>Cancel</button></div>
    </div>}
  </li>
}

const REQUEST_STATUS: Record<InformationRequest['status'], string> = {
  draft: 'Draft — needs your approval', approved: 'Approved', sent: 'Sent — waiting on the referring office',
  partially_resolved: 'Partly answered', resolved: 'Resolved', cancelled: 'Cancelled',
}

/** Approval-gated missing-information request. Nothing leaves Lamina until a person
 * clicks "Approve & email" (dev outbox / configured adapter) or "Mark as sent". */
/** How a request left Lamina. The dev adapter only writes a local outbox row; saying "sent via
 * dev_outbox" read as if the office had been emailed. */
const sentViaText = (via: string | null | undefined, at: string, by: string) =>
  via === 'manual' ? `marked sent ${at} by ${by} — sent outside Lamina by fax/email`
    : via === 'dev_outbox' ? `approved ${at} by ${by} — saved to Lamina’s local test outbox, not delivered to anyone`
    : `sent ${at} by ${by} via ${via ?? 'email'}`

/** "This was wrong" on something the agent prepared. Anyone can flag; only a physician can mark it
 * serious, which returns that capability to shadow at once. Nothing is silently ignored. */
function AgentItemFlag({ item, physician, onChanged }: { item: AgentItem; physician: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [serious, setSerious] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const result = await flagAgentItem(item.item_id, serious, note)
      setDone(result.state === 'shadow' && serious ? 'Flagged as serious — drafting went back to shadow.' : 'Flagged. It appears in the readiness review.')
      setOpen(false); onChanged()
    } catch (err) { setError(errorText(err, 'Could not flag this.')) } finally { setBusy(false) }
  }
  const earlier = item.flags.length
  return <div className="pilot-agent-flag">
    {done && <p className="pilot-decision" role="status">{done}</p>}
    {!open ? <button type="button" className="button-quiet" onClick={() => setOpen(true)}>Flag this draft as wrong{earlier ? ` · flagged ${earlier}×` : ''}</button>
      : <div className="pilot-inline-form">
        <label><span>What was wrong? (optional)</span><input value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} disabled={busy} /></label>
        {physician && <label className="pilot-check"><input type="checkbox" checked={serious} onChange={(event) => setSerious(event.target.checked)} disabled={busy} /> Serious — return drafting to shadow now</label>}
        {error && <p className="error-banner" role="alert">{error}</p>}
        <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void submit()}>Flag it</button><button className="text-button" onClick={() => setOpen(false)}>Cancel</button></div>
      </div>}
  </div>
}

function InformationRequestPanel({ request, senderName, onChanged, agentItem, physician = false }: { request: InformationRequest; senderName: string; onChanged: () => void; agentItem?: AgentItem; physician?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [message, setMessage] = useState(request.draft_message)
  const [recipient, setRecipient] = useState(request.recipient ?? '')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: () => Promise<InformationRequest>, keepLink = false) => {
    setBusy(true); setError('')
    try { const result = await action(); if (keepLink && result.status_link) setLink(result.status_link); setEditing(false); onChanged() }
    catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(false) }
  }
  const draft = request.status === 'draft'
  // Cancelling is destructive: it sits apart from the other actions and asks once more.
  const [confirmCancel, setConfirmCancel] = useState(false)
  return <div className={`pilot-panel pilot-request status-${request.status}`}>
    <div className="pilot-section-head"><h3>Information request</h3><span className={`pilot-status-pill request-${request.status}`}>{REQUEST_STATUS[request.status]}</span></div>
    <p className="muted-note">Asks {senderName} for: {request.items.map((item) => item.label).join(', ')}{request.created_by_name ? ` · drafted by ${request.created_by_name}` : ''}{request.sent_at ? ` · ${sentViaText(request.sent_via, formatDateTime(request.sent_at), request.approved_by_name ?? 'a practice member')}` : ''}</p>
    {editing ? <div className="pilot-inline-form">
      <label><span>Recipient email (leave blank to send it yourself)</span><input value={recipient} onChange={(event) => setRecipient(event.target.value)} disabled={busy} /></label>
      <label><span>Message — keep {'{status_link}'} where the secure link should go</span><textarea rows={8} value={message} onChange={(event) => setMessage(event.target.value)} disabled={busy} /></label>
      <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void run(() => editInformationRequest(request.id, { message, recipient }))}>Save draft</button><button className="text-button" onClick={() => setEditing(false)}>Cancel</button></div>
    </div> : <pre className="pilot-message">{displayTemplate(request.draft_message)}</pre>}
    {link && <div className="pilot-panel"><p><strong>Secure link for the referring office</strong> — goes where the message says “secure link”. Shown once; Lamina doesn’t keep a copy. Any earlier link for this request no longer works.</p><code className="pilot-link">{link}</code><button className="text-button" onClick={() => void navigator.clipboard?.writeText(link)}>Copy link</button></div>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="pilot-actions">
      {draft && !editing && <button className="button-secondary" disabled={busy} onClick={() => setEditing(true)}>Edit</button>}
      {draft && request.channel === 'email' && request.recipient && <button className="button-primary" disabled={busy} onClick={() => void run(() => sendInformationRequest(request.id, 'send'), true)}>Approve &amp; email {request.recipient}</button>}
      {draft && <button className={request.channel === 'email' ? 'text-button' : 'button-primary'} disabled={busy} onClick={() => void run(() => sendInformationRequest(request.id, 'mark_sent'), true)}>{request.channel === 'email' ? 'I’ll send it myself' : 'Approve — I’ll fax/send it'}</button>}
      {/* Lost or exposed link: revoke it and issue a fresh one (shown once here, never stored). */}
      {(request.status === 'sent' || request.status === 'partially_resolved') && <button className="text-button" disabled={busy} onClick={() => void run(() => reissueRequestLink(request.id, request.channel === 'email' && request.recipient ? 'send' : 'mark_sent'), true)}>{request.channel === 'email' && request.recipient ? `Email a new secure link` : 'New secure link'}</button>}
      {(request.status === 'sent' || request.status === 'partially_resolved') && <button className="text-button" disabled={busy} onClick={() => void run(() => resolveInformationRequest(request.id))}>Mark resolved</button>}
    </div>
    {agentItem && <AgentItemFlag item={agentItem} physician={physician} onChanged={onChanged} />}
    {request.status !== 'resolved' && <div className="pilot-actions pilot-request-cancel">
      {!confirmCancel
        ? <button className="text-button pilot-danger-link" disabled={busy} onClick={() => setConfirmCancel(true)}>Cancel request…</button>
        : <><span className="muted-note">Cancel this request? Any secure link for it stops working.</span>
          <button className="button-secondary pilot-danger" disabled={busy} onClick={() => void run(() => cancelInformationRequest(request.id))}>Cancel request</button>
          <button className="text-button" disabled={busy} onClick={() => setConfirmCancel(false)}>Keep it</button></>}
    </div>}
  </div>
}

type Panel = null | 'correct' | 'ready' | 'request' | 'escalate' | 'accept' | 'redirect' | 'decline' | 'type'

const statusLabelTone = (status: ReferralDetail['referral']['status']) =>
  status === 'accepted' ? 'resolved' : status === 'redirected' || status === 'declined' ? 'closed' : 'warning'

/** Decline / redirect: an honest notification state. Lamina never sends this: a person sends the
 * draft outside Lamina (fax, phone, email) and marks it sent, which records who and when. */
function OfficeNotice({ notice, busy, onMarked }: { notice: OfficeNotification; busy: boolean; onMarked: () => void }) {
  const [copied, setCopied] = useState(false)
  if (notice.state === 'sent') return <p className="pilot-office-notice sent">Referring office told (sent outside Lamina) — marked by {notice.by_name ?? 'a practice member'} · {formatDateTime(notice.at ?? '')}</p>
  return <div className="pilot-office-notice" role="region" aria-label="Referring office notice">
    <p className="pilot-office-notice-title"><strong>Not sent — notify the referring office</strong></p>
    <p className="muted-note">Lamina doesn’t send this. Copy the draft, send it the usual way (fax, phone or email), then mark it sent.</p>
    {notice.draft && <pre className="pilot-message">{notice.draft}</pre>}
    <div className="pilot-actions">
      {notice.draft && <button className="button-secondary" onClick={() => { void navigator.clipboard?.writeText(notice.draft ?? ''); setCopied(true) }}>{copied ? 'Copied' : 'Copy draft'}</button>}
      <button className="button-primary" disabled={busy} onClick={onMarked}>I sent it — mark as sent</button>
    </div>
  </div>
}

/** Referral detail in the demo's Patient Detail structure: identity header, a prominent
 * next-step box (right), and the referral history + triage evidence (left). */
function ReferralDetailPage({ id, status, navigate }: { id: string; status: PilotStatus; navigate: Navigate }) {
  const [detail, setDetail] = useState<ReferralDetail | null>(null)
  const [error, setError] = useState('')
  const [panel, setPanel] = useState<Panel>(null)
  const [readyAnyway, setReadyAnyway] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [redirectTo, setRedirectTo] = useState('')
  const [edit, setEdit] = useState<Partial<EffectiveTriage>>({})
  const [requestItems, setRequestItems] = useState<string[]>([])
  const [practiceTypes, setPracticeTypes] = useState<string[]>([])
  const [chosenType, setChosenType] = useState('')
  useEffect(() => { getPracticeRules().then((rules) => setPracticeTypes([...new Set(rules.map((rule) => rule.referral_type))].sort())).catch(() => setPracticeTypes([])) }, [])
  const seen = useRef('')
  // "Changed since you last looked" is taken from the FIRST load of this visit, then the visit is
  // recorded. Later reloads (after an action, a data-change event, or React's dev double-mount)
  // come back after the mark with an empty list and must not hide the note mid-visit.
  const [visitChanges, setVisitChanges] = useState<TriageChange[]>([])
  const load = useCallback(() => getReferral(id).then((next) => {
    setDetail(next); setError('')
    if (seen.current !== id) {
      seen.current = id
      setVisitChanges(next.changes_since_seen ?? [])
      void markReferralSeen(id).catch(() => undefined)
    }
  }).catch((err) => setError(errorText(err, 'Could not load this referral'))), [id])
  useEffect(() => { void load() }, [load])
  useOnPilotDataChange(() => void load())
  // The persistent agent panel is told which referral is on screen (scoped to it by default). Declared
  // before any early return (hooks keep their order); null until the referral has loaded.
  const panelOpenRequests = (detail?.information_requests ?? []).filter((request) => ['draft', 'approved', 'sent', 'partially_resolved'].includes(request.status))
  useAgentScope(detail ? { kind: 'referral', referralId: detail.referral.id, patientName: detail.referral.patient.name,
    referralType: detail.referral.referral_type, closed: isClosed(detail.referral.status),
    missing: panelOpenRequests.length ? 0 : (detail.recommendation?.missing_items ?? []).length } : null)

  const act = async (action: () => Promise<ReferralDetail>) => {
    setBusy(true); setError('')
    try { setDetail(await action()); setPanel(null); setNote(''); setRedirectTo(''); setEdit({}) }
    catch (err) {
      setError(errorText(err, 'That action could not be completed.'))
      if (err instanceof ApiError && (err.code === 'stale_referral' || err.code === 'referral_closed')) void load()
    } finally { setBusy(false) }
  }
  const back = <button className="text-button back-link" onClick={() => navigate(pilotPaths.patients)}>← All patients</button>
  if (error && !detail) return <main className="page-shell patient-page">{back}<PageError title="Couldn’t open this referral" detail={error} onRetry={() => { setError(''); void load() }}>
    <button className="button-secondary" onClick={() => navigate(pilotPaths.patients)}>Back to patients</button></PageError></main>
  if (!detail) return <main className="page-shell patient-page">{back}<PageLoading label="Opening referral…" /></main>

  const { referral, recommendation, effective_triage: triage, allowed_actions: actions } = detail
  const openPanel = (next: Panel) => { setPanel(next); setNote(''); setEdit({}); setReadyAnyway(false); if (next === 'request') setRequestItems(recommendation?.missing_items ?? []) }
  const physician = status.role === 'physician'
  const doctor = physicianLabel(detail.physician_name ?? status.physician_name)
  const closed = isClosed(referral.status)
  // Received values to verify: in that state Verify is THE next step (and the primary action).
  const toVerify = !closed && canUse(actions, 'verify_item') ? (recommendation?.requirements ?? []).filter((item) => item.state === 'sender_reported') : []
  const readyOpen = readyCheck(recommendation?.requirements ?? [])
  const handoffEvent = [...detail.history].reverse().find((event) => event.event_type === 'referral_marked_ready' || event.event_type === 'referral_escalated')
  const corrections = detail.corrections ?? []
  const overridden = (field: string, differs: boolean, laminaValue: string) => {
    if (!differs) return null
    const by = [...corrections].reverse().find((item) => item.field === field)?.actor_name
    return <small className="pilot-overridden"> · corrected{by ? ` by ${by}` : ''} (Lamina suggested {laminaValue})</small>
  }
  const changes = visitChanges
  // Where the referral stands comes from the server (the same statement Home and Patients use),
  // so no surface can say "complete" while anything is open.
  const standing = detail.standing ?? { heading: 'Waiting for triage', still_open: null, readiness_text: 'Not triaged yet', next_step_now: null, status_label: null }
  const readiness = recommendation ? standing.readiness_text : null
  const timeline = historyHighlights(detail.history)
  // "Not specified" alone in a summary line doesn't say WHAT is unspecified.
  const modalityText = (value: Modality) => value === 'unspecified' ? 'Modality not specified' : MODALITY_LABELS[value]
  // Once a request exists, "Request missing information" is no longer the next step: the team
  // either reviews the draft or waits on the referring office. (Display only; triage is unchanged.)
  const openRequests = (detail.information_requests ?? []).filter((request) => ['draft', 'approved', 'sent', 'partially_resolved'].includes(request.status))
  const hasDraft = openRequests.some((request) => request.status === 'draft')
  const nextStepHeading = standing.heading
  // ONE filled button per card, and it follows the recommendation: while required information
  // is missing (and no request is out yet) "Request information" leads; the decision buttons
  // lead only once nothing is missing or waiting to be verified. Same actions, same permissions.
  const missingItems = recommendation?.missing_items ?? []
  // An unresolved correction-vs-rule conflict is answered first (two equal choices); a referral
  // staff marked ready is the physician's decision even with an item still open (said in a caution).
  const conflictsOpen = physician && !closed && (detail.correction_conflicts ?? []).length > 0
  const requestLeads = missingItems.length > 0 && toVerify.length === 0 && openRequests.length === 0 && referral.status !== 'ready_for_review'
  const decisionLeads = toVerify.length === 0 && !conflictsOpen && (missingItems.length === 0 || referral.status === 'ready_for_review')
  const careContext = [
    { label: 'Referring clinician', value: `${referral.sender.name}${referral.sender.practice ? ` · ${referral.sender.practice}` : ''}` },
    referral.sender.contact && { label: 'Contact', value: referral.sender.contact },
    referral.sender.npi && { label: 'Referring NPI', value: referral.sender.npi },
    referral.patient.insurance && { label: 'Insurance', value: referral.patient.insurance },
    referral.patient.phone && { label: 'Patient phone', value: referral.patient.phone },
    referral.sender_priority && { label: 'Sender priority', value: PRIORITY_LABELS[referral.sender_priority] },
    { label: 'Received', value: formatDateTime(referral.received_at) },
    { label: 'Entered', value: `${formatDateTime(referral.entered_at)} · ${referral.source === 'public_form' ? 'public referral form' : referral.source === 'upload' ? 'with document' : 'manual entry'}` },
    referral.patient.external_id && { label: 'Chart / MRN', value: referral.patient.external_id },
  ].filter((item): item is { label: string; value: string } => Boolean(item))

  return <main className="page-shell patient-page pilot-referral-page">
    {back}
    <header className="patient-identity"><span className="patient-row-avatar large">{patientInitials(referral.patient.name)}</span><div><h1>{referral.patient.name}</h1>
      <p>{[referral.referral_type, referral.patient.date_of_birth && `DOB ${referral.patient.date_of_birth}`, `received ${formatDate(referral.received_at)}`].filter(Boolean).join(' · ')}</p>
      {/* Original wording is always kept when the team confirms a practice referral type. */}
      {referral.submitted_referral_type && referral.submitted_referral_type !== referral.referral_type && <p className="pilot-episode-note">Submitted as “{referral.submitted_referral_type}”</p>}
      {/* Honest scope: the pilot stores patient details per referral, not a chart. */}
      <p className="pilot-episode-note">Received referral · patient details as recorded on this referral, not a full patient record{referral.patient_id && <> · <button className="text-button" onClick={() => navigate(pilotPaths.patient(referral.patient_id ?? ''))}>Patient record</button></>}</p></div></header>
    <p className="patient-current-issue"><span className="section-label">Reason for referral</span>{referral.reason}</p>
    <hr className="patient-header-divider" />
    {error && <div className="error-banner" role="alert">{error}</div>}

    <div className="patient-detail-grid">
      <aside className="patient-next-step patient-top-card">
        <h2>Next step</h2>
        <p className="page-intro">{referral.status === 'accepted'
          ? 'Accepted. Book the visit in your scheduling system — scheduling isn’t connected to Lamina yet, so Lamina won’t show it as scheduled.'
          : closed ? 'This referral is closed.' : physician ? 'Lamina prepared this. Your accept, redirect or decline signs it off.' : `Lamina prepared this. ${doctor} decides; you handle the paperwork.`}</p>
        <div className={`next-step-card ${closed ? 'idle' : 'ready'}`}>
          <span className={`status-label ${statusLabelTone(referral.status)}`}>{standing.status_label ?? STATUS_LABELS[referral.status]}</span>
          <h3>{closed ? (referral.disposition?.decision === 'redirect' ? `Redirected to ${referral.disposition.redirect_to}` : STATUS_LABELS[referral.status]) : nextStepHeading}</h3>
          {triage && <p>{FIT_LABELS[triage.fit]}{readiness ? ` · ${readiness}` : ''} · {PRIORITY_LABELS[triage.suggested_priority].toLowerCase()} priority · {modalityText(triage.suggested_modality)}{triage.requires_physician ? ' · needs physician judgment' : ''}</p>}
          {!triage && !closed && <p>Lamina hasn’t triaged this referral yet{recommendation ? '' : ' — add a referral rule for this type, then re-run triage'}.</p>}
          {referral.disposition && <p>{referral.disposition.decision === 'accept' ? 'Accepted' : referral.disposition.decision === 'redirect' ? `Redirected to ${referral.disposition.redirect_to}` : 'Declined'}{detail.signoff ? ` by ${detail.signoff.actor_name}` : ''} · {formatDateTime(referral.disposition.at)}{referral.disposition.reason ? ` — “${referral.disposition.reason}”` : ''}</p>}
          {detail.office_notification && <OfficeNotice notice={detail.office_notification} busy={busy} onMarked={() => void act(() => markOfficeNotified(referral.id))} />}
          {/* Not a re-approval: just what changed, who changed it, since you last opened this referral. */}
          {!closed && standing.still_open && <p className="pilot-still-open">{standing.still_open}</p>}
          {!closed && changes.length > 0 && <p className="pilot-decision pilot-change-note" role="status">Changed since you last looked: {changes.map(changeText).join('; ')}</p>}
          {/* An earlier correction that a newer rule disagrees with: kept until the physician chooses. */}
          {!closed && (detail.correction_conflicts ?? []).map((conflict) => <div className="pilot-conflict" role="region" aria-label="Correction differs from a newer rule" key={`${conflict.field}-${conflict.rule_version}`}>
            <p className="pilot-conflict-title"><span aria-hidden="true">!</span> {conflictWording(conflict, physician, doctor).title}</p>
            <p>{conflictText(conflict)}. The correction still applies.</p>
            {physician && conflict.can_resolve === false && <p className="muted-note">{conflictDecider(conflict)}</p>}
            {physician && conflict.can_resolve !== false && <div className="pilot-actions">
              <button className="button-secondary" disabled={busy} onClick={() => void act(() => resolveCorrectionConflict(referral.id, conflict.field, 'keep_correction'))}>{conflictWording(conflict, physician, doctor).keep}</button>
              <button className="button-secondary" disabled={busy} onClick={() => void act(() => resolveCorrectionConflict(referral.id, conflict.field, 'apply_rule'))}>Apply the rule</button>
            </div>}
          </div>)}
          {corrections.length > 0 && <p className="pilot-decision">Corrected: {corrections.map(correctionText).join('; ')}</p>}
          {referral.handoff ? <p className="pilot-decision">{referral.handoff.kind === 'ready' ? `Marked ready for ${doctor}` : `Flagged for ${doctor}`} by {handoffEvent ? actorText(handoffEvent) : 'a practice member'} · {formatDateTime(referral.handoff.at)}{referral.handoff.note ? ` — “${referral.handoff.note}”` : ''}{referral.handoff.missing_items?.length ? ` · still missing ${referral.handoff.missing_items.join(', ')}` : ''}{referral.handoff.unverified_items?.length ? ` · received, not verified: ${referral.handoff.unverified_items.join(', ')}` : ''}</p>
            : referral.escalated_at && <p className="pilot-decision">Flagged for {doctor}{referral.escalation_note ? ` — “${referral.escalation_note}”` : ''}</p>}
          {detail.legacy_review && <p className="muted-note">{detail.legacy_review.kind === 'staff_review' ? 'Staff review' : 'Physician review'} by {detail.legacy_review.actor_name} · {formatDateTime(detail.legacy_review.created_at)} — from the retired approval step{detail.legacy_review.kind === 'staff_review' ? '; not a physician sign-off' : ''}.</p>}

          {toVerify.length > 0 && <div className="pilot-actions" role="group" aria-label="Verify received information">
            {toVerify.map((item) => <button key={item.key} className="button-primary" disabled={busy} onClick={() => void act(() => verifyReferralItem(referral.id, item.key))}>Verify {item.label}</button>)}
          </div>}
          {toVerify.length > 0 && <p className="muted-note">Check each value against what the office sent before verifying. To record a different value, use “Required information” below.</p>}
          {actions.length > 0 && <div className="pilot-actions" role="group" aria-label="Referral actions">
            {canUse(actions, 'set_referral_type') && triage?.next_step === 'confirm_referral_type' && <button className="button-primary" disabled={busy} onClick={() => { openPanel('type'); setChosenType(recommendation?.type_match?.suggestions?.[0] ?? '') }}>Confirm referral type</button>}
            {/* With a draft open, "Request information" would only fail (one draft per referral): edit the draft below instead. */}
            {canUse(actions, 'request_information') && !hasDraft && <button className={requestLeads ? 'button-primary' : 'button-secondary'} disabled={busy} onClick={() => openPanel('request')}>Request information</button>}
            {/* Staff paperwork hand-off. Physicians decide below; they don't flag for themselves. */}
            {!physician && canUse(actions, 'mark_ready') && <button className={toVerify.length || requestLeads || hasDraft ? 'button-secondary' : 'button-primary'} disabled={busy} onClick={() => openPanel('ready')}>Ready for {doctor}</button>}
            {!physician && canUse(actions, 'escalate') && <button className="button-secondary" disabled={busy} onClick={() => openPanel('escalate')}>Flag for {doctor}</button>}
          </div>}

          {panel === 'correct' && triage && <div className="pilot-panel">
            <h4>Correct the triage</h4>
            <p className="muted-note">Recorded as your correction, with Lamina’s original kept. Your accept, redirect or decline is still the sign-off.</p>
            <div className="pilot-form-row">
              <label><span>Fit</span><select value={edit.fit ?? triage.fit} onChange={(event) => setEdit({ ...edit, fit: event.target.value as Fit })}>{(Object.keys(FIT_LABELS) as Fit[]).map((value) => <option key={value} value={value}>{FIT_LABELS[value]}</option>)}</select></label>
              <label><span>Priority</span><select value={edit.suggested_priority ?? triage.suggested_priority} onChange={(event) => setEdit({ ...edit, suggested_priority: event.target.value as Priority })}>{(Object.keys(PRIORITY_LABELS) as Priority[]).map((value) => <option key={value} value={value}>{PRIORITY_LABELS[value]}</option>)}</select></label>
            </div>
            <label><span>Visit type</span><select value={edit.suggested_modality ?? triage.suggested_modality} onChange={(event) => setEdit({ ...edit, suggested_modality: event.target.value as Modality })}>{(Object.keys(MODALITY_LABELS) as Modality[]).map((value) => <option key={value} value={value}>{MODALITY_LABELS[value]}</option>)}</select></label>
            <label><span>Why (helps Lamina learn)</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
            <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void act(() => correctTriage(referral.id, { fit: edit.fit, suggested_priority: edit.suggested_priority, suggested_modality: edit.suggested_modality, reason: note || null }))}>Save correction</button><button className="text-button" onClick={() => setPanel(null)}>Cancel</button></div>
          </div>}
          {panel === 'ready' && <div className="pilot-panel">
            <h4>Ready for {doctor}</h4>
            <p className="muted-note">Says the paperwork is done. {doctor} still decides fit, priority and visit type.</p>
            {/* Required items not yet in hand: allowed, but only once staff confirm them by name (still missing AND
                received but not verified, listed separately); recorded in the history and the hand-off note. */}
            {readyOpen.all.length > 0 && <div className="pilot-ready-missing" role="group" aria-label="Required items not yet verified">
              {readyOpen.missing.length > 0 && <p><strong>Still missing:</strong> {readyOpen.missing.join(', ')}.{hasDraft ? ` A request for ${readyOpen.missing.length === 1 ? 'it' : 'them'} is drafted but not sent.` : ''}</p>}
              {readyOpen.unverified.length > 0 && <p><strong>Received, not verified:</strong> {readyOpen.unverified.join(', ')}. Verify {readyOpen.unverified.length === 1 ? 'it' : 'them'} under “What’s needed” first, or confirm below.</p>}
              <label className="pilot-check"><input type="checkbox" checked={readyAnyway} onChange={(event) => setReadyAnyway(event.target.checked)} /> {readyAnywayLine(readyOpen, doctor)}</label>
            </div>}
            <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder={`Optional note for ${doctor}`} aria-label={`Note for ${doctor}`} />
            <div className="onboarding-actions"><button className="button-primary" disabled={busy || (readyOpen.all.length > 0 && !readyAnyway)} onClick={() => void act(() => markReferralReady(referral.id, note, readyOpen.all.length ? readyOpen.all : undefined))}>Mark ready</button><button className="text-button" onClick={() => setPanel(null)}>Cancel</button></div>
          </div>}
          {panel === 'request' && <div className="pilot-panel">
            <h4>Request information</h4>
            <p className="muted-note">Lamina drafts the request; nothing is sent until you review and approve it.</p>
            {(recommendation?.missing_items ?? []).map((item) => <label key={item} className="pilot-check"><input type="checkbox" checked={requestItems.includes(item)} onChange={(event) => setRequestItems(event.target.checked ? [...requestItems, item] : requestItems.filter((value) => value !== item))} /> {item}</label>)}
            <label><span>Other item or note</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
            <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void act(() => requestInformation(referral.id, requestItems, note))}>Prepare request</button><button className="text-button" onClick={() => setPanel(null)}>Cancel</button></div>
          </div>}
          {panel === 'type' && <div className="pilot-panel">
            <h4>Which of your referral types is this?</h4>
            <p className="muted-note">Submitted as “{referral.submitted_referral_type ?? referral.referral_type}”. The original wording is kept.{recommendation?.type_match?.suggestions?.length ? ` Shares words with: ${recommendation.type_match.suggestions.join(', ')}.` : ''}</p>
            <label><span>Referral type</span><select value={chosenType} onChange={(event) => setChosenType(event.target.value)}>
              <option value="">Choose…</option>
              {practiceTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </select></label>
            <div className="onboarding-actions"><button className="button-primary" disabled={busy || !chosenType} onClick={() => void act(() => setReferralType(referral.id, chosenType))}>Use this type</button><button className="text-button" onClick={() => setPanel(null)}>Cancel</button></div>
          </div>}
          {panel === 'escalate' && <div className="pilot-panel">
            <h4>Flag for {doctor}</h4>
            <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder={`What should ${doctor} look at?`} />
            <div className="onboarding-actions"><button className="button-primary" disabled={busy} onClick={() => void act(() => escalateReferral(referral.id, note))}>Flag</button><button className="text-button" onClick={() => setPanel(null)}>Cancel</button></div>
          </div>}

          {physician && canUse(actions, 'accept') && <div className="pilot-disposition">
            <h4>Your decision</h4>
            <p className="muted-note">Accept, redirect or decline signs off this triage{corrections.length ? ', including its corrections' : ''}. There’s no separate approval.</p>
            {conflictsOpen && <p className="pilot-decision-caution">{conflictWording((detail.correction_conflicts ?? [])[0], physician, doctor).caution}</p>}
            {missingItems.length > 0 && <p className="pilot-decision-caution">Still missing: {missingItems.join(', ')}. You can decide now; accepting doesn’t request it.</p>}
            <div className="pilot-actions pilot-decision-actions">
              <button className={decisionLeads ? 'button-primary' : 'button-secondary'} disabled={busy} onClick={() => openPanel('accept')}>Accept referral</button>
              <button className="button-secondary" disabled={busy} onClick={() => openPanel('redirect')}>Redirect</button>
              <button className="button-secondary" disabled={busy} onClick={() => openPanel('decline')}>Decline</button>
            </div>
            {(panel === 'accept' || panel === 'redirect' || panel === 'decline') && <div className="pilot-panel">
              {panel === 'redirect' && <label><span>Redirect to</span><input value={redirectTo} onChange={(event) => setRedirectTo(event.target.value)} placeholder="e.g. Nephrology — Dr. Lee" /></label>}
              <label><span>{panel === 'accept' ? 'Note (optional)' : 'Reason'}</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
              <div className="onboarding-actions"><button className="button-primary" disabled={busy || (panel !== 'accept' && !note.trim()) || (panel === 'redirect' && !redirectTo.trim())} onClick={() => void act(() => decideReferral(referral.id, panel, note, redirectTo))}>Confirm {panel}</button><button className="text-button" onClick={() => setPanel(null)}>Cancel</button></div>
            </div>}
          </div>}
          {/* Adjusting Lamina's triage comes after the decision: one collapsed, labelled group. */}
          {((physician && canUse(actions, 'correct') && triage) || canUse(actions, 'retriage') || (canUse(actions, 'set_referral_type') && triage?.next_step !== 'confirm_referral_type' && practiceTypes.length > 0)) && <details className="pilot-adjust" open={panel === 'correct' || panel === 'type' ? true : undefined}>
            <summary className="pilot-adjust-label">{physician ? 'Adjust triage' : 'Fix intake details'}</summary>
            <div className="pilot-adjust-actions" role="group" aria-label={physician ? 'Adjust triage' : 'Fix intake details'}>
            {physician && canUse(actions, 'correct') && triage && <button className="button-quiet" disabled={busy} onClick={() => openPanel('correct')}>Correct fit, priority or visit type</button>}
            {canUse(actions, 'retriage') && <button className="button-quiet" disabled={busy} onClick={() => void act(() => retriageReferral(referral.id))}>Re-run triage</button>}
            {canUse(actions, 'set_referral_type') && triage?.next_step !== 'confirm_referral_type' && practiceTypes.length > 0 && <button className="button-quiet" disabled={busy} onClick={() => { openPanel('type'); setChosenType(practiceTypes.find((type) => type === referral.referral_type) ?? '') }}>Change referral type</button>}
            </div>
          </details>}
          {!physician && !closed && canUse(actions, 'mark_ready') && <p className="muted-note pilot-staff-hint">Ready: the paperwork is done. Flag: something needs {doctor}’s judgment first — add a note.</p>}
          {!physician && !closed && <p className="muted-note">{doctor} makes the final accept, redirect, or decline decision, and decides fit, priority and visit type.</p>}
        </div>

        {(detail.information_requests ?? []).filter((request) => request.status !== 'cancelled').map((request) => <InformationRequestPanel key={request.id} request={request} senderName={referral.sender.name} onChanged={() => void load()} agentItem={detail.agent_items?.[request.id]} physician={physician} />)}
        {(detail.sender_responses ?? []).length > 0 && <div className="pilot-panel"><h3>Replies from the referring office</h3><ul className="pilot-documents">{(detail.sender_responses ?? []).map((response) => <li key={response.id}><span>{response.message ?? 'Provided requested values'}</span><span className="muted-note">{response.items.map((item) => `${itemLabel(item.key, detail, item.label)}: ${item.value}${item.observed_date ? ` (${item.observed_date})` : ''}`).join('; ')} · {formatDateTime(response.created_at)}</span></li>)}</ul></div>}
      </aside>

      <div className="patient-clinical-main">
        <section className="patient-history-section patient-top-card" aria-labelledby="referral-history-heading">
          <h2 id="referral-history-heading">Referral history</h2>
          <div className="clinical-timeline">
            {timeline.map((event, index) => <div className="timeline-event" key={`${event.event_type}-${index}`}>
              <time>{formatDateTime(event.created_at)}</time>
              <h4>{eventLabel(event)}</h4>
              {event.summary && <p className="timeline-summary">{event.summary}</p>}
              <p>By {actorText(event)}</p>
            </div>)}
            {timeline.length === 0 && <div className="timeline-event"><h4>Referral received</h4><p>From {referral.sender.name} · {formatDateTime(referral.received_at)}</p></div>}
          </div>
        </section>

        <section className="clinical-overview" aria-labelledby="triage-overview-heading">
          <header className="clinical-overview-head"><h2 id="triage-overview-heading">Triage overview</h2><p>{physician ? 'Lamina’s recommendation from your practice rules and what the referral contains. Inspect the evidence before acting.' : `Lamina’s recommendation from ${doctor}’s practice rules and what the referral contains. ${doctor} decides.`}</p></header>
          {recommendation && triage ? <>
            <div className="clinical-columns">
              <section><h3>Recommendation</h3><ul className="clinical-list">
                {/* Where a person's correction overrides Lamina's value, say so and show Lamina's. */}
                <li>{FIT_LABELS[triage.fit]}{overridden('fit', triage.fit !== recommendation.fit, FIT_LABELS[recommendation.fit].toLowerCase())}</li>
                <li>{PRIORITY_LABELS[triage.suggested_priority]} priority{overridden('suggested_priority', triage.suggested_priority !== recommendation.suggested_priority, PRIORITY_LABELS[recommendation.suggested_priority].toLowerCase())}</li>
                <li>{modalityText(triage.suggested_modality)}{overridden('suggested_modality', triage.suggested_modality !== recommendation.suggested_modality, modalityText(recommendation.suggested_modality).toLowerCase())}</li>
              </ul></section>
              <section><h3>Readiness</h3><ul className="clinical-list">
                <li>{readiness}</li>
                <li>{triage.requires_physician ? 'Needs physician judgment' : 'No physician judgment flagged'}</li>
                {/* The step that is next NOW (from the server's standing), hidden once closed. */}
                {standing.next_step_now && <li>Next step: {standing.next_step_now}</li>}
              </ul></section>
            </div>
            <section className="clinical-block">
              <h3>Required information<em>{formatDateTime(recommendation.created_at)}</em></h3>
              {recommendation.requirements.length === 0 && <p className="muted-note">No requirements recorded for this referral type.</p>}
              <ul className="pilot-requirements">{recommendation.requirements.map((requirement) => <RequirementRow key={requirement.key} requirement={requirement} referralId={referral.id} canRecord={canUse(actions, 'record_item')} canVerify={canUse(actions, 'verify_item')} onDetail={setDetail} />)}</ul>
            </section>
            <details className="clinical-block pilot-why" open>
              <summary>Why</summary>
              <ul className="clinical-list">{recommendation.rationale.map((item, index) => <li key={index}>{item.text ?? item.statement}{item.worded_for_physician && <small className="muted-note"> (recorded before role-specific wording; written for {doctor})</small>} <small className="muted-note">{
                item.source.kind === 'practice_rule' || item.source.kind === 'requirement_logic' ? `Rule v${item.source.rule_version ?? '?'}`
                  : item.source.kind === 'document' ? `Document, page ${item.source.page ?? '?'}`
                  : item.source.kind === 'submitted_item' ? 'Submitted with referral'
                  : item.source.kind === 'referral_type' ? (item.source.rule_version ? `Referral type · rule v${item.source.rule_version}` : 'Referral type') : 'No rule'
              }</small></li>)}</ul>
              {/* Exactly which confirmed statements this recommendation relied on (kind + version). */}
              {(recommendation.statements_used ?? []).filter((item) => item.drives).length > 0 && <div className="pilot-relied-on">
                <p className="practice-subheading">Relied on these confirmed statements</p>
                <ul className="pilot-statement-list">{(recommendation.statements_used ?? []).filter((item) => item.drives).map((item, index) => <li key={`${item.rule_id}-${item.item}-${index}`}>
                  <span className={`pilot-kind-tag kind-${item.kind}`}>{itemKindLabel(item, { physician, doctor })}</span>
                  <span>{item.label ? representationItemText(item.label, { physician, doctor }) : statementText(item.item, { physician, doctor })}</span>
                  <small className="muted-note">{item.rule_phrase ? item.rule_phrase.charAt(0).toUpperCase() + item.rule_phrase.slice(1) : `${item.referral_type} v${item.version} · ${layerNote(item.layer, { physician, doctor }, 'your own') ?? 'practice'}`}</small>
                </li>)}</ul>
              </div>}
              <p className="muted-note">Rules snapshot {recommendation.rules_snapshot_id} · {recommendation.generator === 'deterministic' ? 'deterministic rule checks' : `rule checks + model-proposed evidence (${recommendation.model_id})`}</p>
            </details>
          </> : <p className="muted-note">Not triaged yet.</p>}
          {referral.clinical_context && <section className="clinical-block"><h3>Clinical context</h3><p className="pilot-pre">{referral.clinical_context}</p></section>}
          <section className="clinical-block">
            <h3>Documents</h3>
            {referral.documents.length === 0 && <p className="muted-note">No documents attached.</p>}
            <ul className="pilot-documents">{referral.documents.map((document) => <li key={document.id}>
              <button className="text-button" onClick={() => void openReferralDocument(document.id).catch((err) => setError(errorText(err, 'Could not open the document.')))}>{document.filename}</button>
              <span className="muted-note">{Math.max(1, Math.round(document.size_bytes / 1024))} KB · {document.extraction_status === 'extracted' ? `text read (${document.page_count ?? 1} page${document.page_count === 1 ? '' : 's'})` : 'not read automatically — review manually'}</span>
            </li>)}</ul>
            {canUse(actions, 'upload_document') && <label className="pilot-upload"><span>Attach a document</span><input type="file" accept="application/pdf,image/png,image/jpeg,image/tiff,text/plain" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void act(() => uploadReferralDocument(referral.id, file)); event.target.value = '' }} /></label>}
          </section>
          <section className="clinical-block care-context">
            <h3>Referral context</h3>
            <dl>{careContext.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
          </section>
        </section>
        <details className="source-record"><summary>Full activity log <span>Every recorded event for this referral, newest first</span></summary>
          <div className="source-record-body"><section><ul className="record-rows">{timeline.map((event, index) => <li key={index}>{formatDateTime(event.created_at)} · {eventLabel(event)} · by {actorText(event)}</li>)}</ul></section></div>
        </details>
      </div>
    </div>
  </main>
}

/* -------------------------------------------------------------- profile */

/** Profile & practice in the demo's professional-profile layout: identity hero, header
 * actions, then quiet sections. Practice edits and team management are for practice admins
 * (the creator by default; admins can add admins and step down). Clinical statements are
 * separate: they always need a physician. */
function ProfilePage({ status, reload, navigate }: { status: PilotStatus; reload: () => void; navigate: Navigate }) {
  const { user } = useAuth()
  const [members, setMembers] = useState<PracticeMember[] | null>(null)
  const [invitations, setInvitations] = useState<PracticeInvitation[]>([])
  const [label, setLabel] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'staff' | 'physician'>('staff')
  const [created, setCreated] = useState<{ link: string; email: string; role: 'staff' | 'physician'; expires_at: string } | null>(null)
  const [deactivating, setDeactivating] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const physician = status.role === 'physician'
  const admin = physician && Boolean(status.is_admin)
  const me = accountIdentity(status, user?.email)
  const changeAdmin = (member: PracticeMember, makeAdmin: boolean) => void setMemberAdmin(member.id, makeAdmin)
    .then(() => { void load(); if (member.is_you) reload() })
    .catch((err) => setError(errorText(err, makeAdmin ? 'Could not make this physician an admin.' : 'Could not remove admin rights.')))
  const identity = status.physician_onboarding.confirmed_identity
  const load = () => getPracticeMembers().then((result) => { setMembers(result.members); setInvitations(result.invitations) }).catch((err) => setError(errorText(err, 'Could not load the team')))
  useEffect(() => { void load() }, [])
  useEffect(() => { if (window.location.hash === '#security') document.getElementById('security-heading')?.scrollIntoView() }, [])
  useOnPilotDataChange(() => void load())
  const invite = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setCreated(null)
    if (!email.trim()) { setError('Enter the email address to invite.'); return }
    setBusy(true)
    try {
      const result = await inviteMember(role, email.trim(), label.trim())
      // Shown once, here only: the link is never stored or shown again.
      setCreated({ link: invitationLink(window.location.origin, result.token), email: result.email, role: result.role, expires_at: result.expires_at })
      setLabel(''); setEmail(''); void load()
    } catch (err) { setError(errorText(err, 'Could not create the invitation.')) } finally { setBusy(false) }
  }
  const deactivate = async (member: PracticeMember) => {
    setBusy(true); setError('')
    try { const view = await deactivateMember(member.id); setMembers(view.members); setInvitations(view.invitations); setDeactivating(null) }
    catch (err) { setError(errorText(err, 'Could not deactivate this member.')) } finally { setBusy(false) }
  }
  const practice = status.practice
  const pending = invitations.filter((item) => item.state === 'pending')
  return <main className="page-shell profile-page professional-profile-page">
    <header className="profile-hero">
      <span className="clinician-avatar large">{me.initials}</span>
      <div>
        <h1>{me.name}</h1>
        <p className="profile-role">{physician ? (identity?.identity.primary_specialty ?? practice?.specialty ?? 'Physician') : `Staff · ${practice?.name ?? 'your practice'}`}</p>
        <p className="profile-location">{practice?.name}{practice?.address ? ` · ${practice.address}` : ''}</p>
      </div>
    </header>
    <div className="profile-header-actions">
      {admin && !editing && <button className="button-primary" onClick={() => setEditing(true)}>Edit practice</button>}
      {physician && <button className="text-button" onClick={() => navigate(pilotPaths.publicProfile)}>View your public physician profile →</button>}
      <button className="text-button" onClick={() => navigate(pilotPaths.agent)}>View how my agent represents the practice →</button>
    </div>
    {error && <div className="error-banner" role="alert">{error}</div>}

    <section className="profile-section-v2">
      <div className="profile-section-heading"><h2>Practice</h2></div>
      {editing && practice
        ? <PracticeFieldsForm initial={practice} submitLabel="Save" busyLabel="Saving…" onCancel={() => setEditing(false)} onSubmit={async (fields) => { await updatePractice(fields); setEditing(false); reload() }} />
        : practice && <dl className="pilot-facts">
          <div><dt>Name</dt><dd>{practice.name}</dd></div>
          <div><dt>Specialty</dt><dd>{practice.specialty ?? '—'}</dd></div>
          <div><dt>Address</dt><dd>{practice.address ?? '—'}</dd></div>
          <div><dt>Phone</dt><dd>{practice.phone ?? '—'}</dd></div>
          <div><dt>Referral contact</dt><dd>{practice.contact_email ?? '—'}</dd></div>
          <div><dt>Website</dt><dd>{practice.website ?? '—'}</dd></div>
        </dl>}
    </section>

    {physician && identity && <section className="profile-section-v2">
      <div className="profile-section-heading"><h2>Professional profile</h2></div>
      <dl className="pilot-facts">
        <div><dt>Name in NPPES</dt><dd>{identity.identity.display_name}</dd></div>
        <div><dt>NPI</dt><dd>{identity.npi}</dd></div>
        <div><dt>Confirmed</dt><dd>{formatDate(identity.confirmed_at)} · self-attested from the public NPPES record</dd></div>
      </dl>
    </section>}

    <section className="profile-section-v2" aria-labelledby="team-heading">
      <div className="profile-section-heading"><h2 id="team-heading">Team</h2></div>
      {!members && !error && <p className="profile-section-empty" role="status">Loading the team…</p>}
      {members && <div className="profile-item-list">{members.map((member) => <div className="profile-item-row pilot-member" key={member.id}>
        <div><strong>{member.label ?? (member.role === 'physician' ? 'Physician' : 'Staff member')}</strong><p>{member.role === 'physician' ? 'Physician' : 'Staff'}{member.is_admin ? ' · admin' : ''}{member.is_you ? ' · you' : ''}</p><small>Joined {formatDate(member.joined_at)}</small></div>
        {admin && <div className="pilot-member-actions">
          {member.role === 'physician' && !member.is_admin && <button className="text-button" disabled={busy} onClick={() => changeAdmin(member, true)}>Make admin</button>}
          {member.role === 'physician' && member.is_admin && members.filter((item) => item.is_admin).length > 1 && <button className="text-button" disabled={busy} onClick={() => changeAdmin(member, false)}>{member.is_you ? 'Step down as admin' : 'Remove admin'}</button>}
          {member.can_deactivate && deactivating !== member.id && <button className="text-button danger-text" disabled={busy} onClick={() => setDeactivating(member.id)}>Deactivate…</button>}
        </div>}
        {deactivating === member.id && <div className="pilot-panel pilot-deactivate" role="group" aria-label={`Deactivate ${member.label ?? 'this member'}`}>
          <p><strong>Deactivate {member.label ?? 'this member'}?</strong> Their access ends now, on every device. Their past work stays in the history under their name. To bring them back, invite them again.</p>
          <div className="pilot-actions"><button className="button-primary" disabled={busy} onClick={() => void deactivate(member)}>{busy ? 'Deactivating…' : 'Deactivate'}</button><button className="text-button" disabled={busy} onClick={() => setDeactivating(null)}>Cancel</button></div>
        </div>}
      </div>)}
      {admin && pending.map((item) => <div className="profile-item-row pilot-invitation" key={item.id}>
        <div><strong>{item.email ?? item.label ?? 'Invitation'}</strong><p>Invited as {item.role === 'physician' ? 'a physician' : 'staff'}{item.label && item.email ? ` · ${item.label}` : ''} · pending</p><small>Expires {formatDate(item.expires_at)}{item.invited_by_name ? ` · invited by ${item.invited_by_name}` : ''}</small></div>
        <button className="text-button" disabled={busy} onClick={() => void revokeInvitation(item.id).then(load).catch((err) => setError(errorText(err, 'Could not revoke.')))}>Revoke</button>
      </div>)}</div>}
      {members && admin && pending.length === 0 && members.length === 1 && <p className="profile-section-empty">It’s just you so far. Invite your staff or another physician below.</p>}
    </section>

    {!admin && <p className="profile-section-explainer">A practice admin manages the team and practice details.{physician ? ' You still confirm clinical statements and decide referrals.' : ''}</p>}
    {admin && <section className="profile-section-v2" aria-labelledby="invite-heading">
      <div className="profile-section-heading"><h2 id="invite-heading">Invite someone</h2></div>
      <p className="profile-section-explainer">Staff can enter referrals, attach documents, and review triage. Physicians confirm their own professional profile, have their own agent, and decide referrals; they aren’t admins unless you make them one. Each person signs up with their own account and sets up two-step sign-in — never share a login.</p>
      <form className="auth-form pilot-form pilot-invite" onSubmit={(event) => void invite(event)} aria-busy={busy}>
        <fieldset className="pilot-role-choice"><legend>Invite as</legend>
          <label className="pilot-check"><input type="radio" name="invite-role" checked={role === 'staff'} onChange={() => setRole('staff')} disabled={busy} /> Staff</label>
          <label className="pilot-check"><input type="radio" name="invite-role" checked={role === 'physician'} onChange={() => setRole('physician')} disabled={busy} /> Physician</label>
        </fieldset>
        <label><span>Their email address</span><input type="email" autoComplete="off" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} placeholder="name@practice.org" /></label>
        <label><span>Name or role (optional, for your reference)</span><input value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} placeholder="e.g. Maria — front desk" /></label>
        <button className="button-primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'}</button>
      </form>
      {created && <div className="pilot-panel pilot-invite-created" role="status">
        <p><strong>Send this link to {created.email}.</strong> Only that email address can use it, once, until {formatDate(created.expires_at)} ({INVITATION_DAYS} days). It won’t be shown again — if it’s lost, revoke it and invite again.</p>
        <label className="pilot-link-field"><span className="sr-only">Invitation link</span><input readOnly value={created.link} onFocus={(event) => event.currentTarget.select()} /></label>
        <div className="pilot-actions"><button className="text-button" onClick={() => void navigator.clipboard?.writeText(created.link)}>Copy link</button><button className="button-secondary" onClick={() => setCreated(null)}>Done — hide the link</button></div>
      </div>}
    </section>}

    <SecuritySection status={status} navigate={navigate} onSettingsChanged={reload} />
  </main>
}
