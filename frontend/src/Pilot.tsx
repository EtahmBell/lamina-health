import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from './AuthProvider.tsx'
import { ApiError } from './api.ts'
import { ClaimShell, signInPath, signUpPath } from './Claim.tsx'
import { greetingPrefix, timeAwareGreeting } from './greeting.ts'
import { LaminaMark } from './LaminaMark.tsx'
import { PhysicianOnboardingPage } from './Onboarding.tsx'
import { AccessEndedPage, IdleWarning, JoinPracticePage, MfaPage, PilotSignInPage, PilotSignUpPage, PracticeTimeZone, SecuritySection, signInWithReason, useIdleSignOut } from './PilotAccess.tsx'
import { MetricsPage } from './PilotAgent.tsx'
import { AgentPage } from './quiet/AgentPages.tsx'
import { initialHash } from './initialHash.ts'
import { settingsSectionFrom } from './quiet/Settings.tsx'
import { IntakePage, PatientPage } from './PilotIntake.tsx'
import { NetworkPage } from './PilotNetwork.tsx'
import { ActivityPage } from './quiet/ActivityPage.tsx'
import { clockLabel, dateLabel, dayIn, fullDateLabel, shortDateTimeLabel } from './quiet/dates.ts'
import { ConversationPage } from './quiet/ConversationPage.tsx'
import { HomePage } from './quiet/HomePage.tsx'
import { NeedsPage } from './quiet/NeedsPage.tsx'
import { PatientsPage } from './quiet/PatientsPage.tsx'
import { QuietShell, type QuietSection } from './quiet/QuietShell.tsx'
import { ReferralPage } from './quiet/ReferralPage.tsx'
import { SetupPage } from './PilotSetup.tsx'
import { useOnPilotDataChange, usePilotDataVersion } from './pilotSync.ts'
import { PublicProfilePage, PublicReferralPage, SenderStatusPage } from './PublicPages.tsx'
import {
  createPractice, createReferral, deactivateMember, getPilotStatus, getPracticeMembers, getPracticeRules, inviteMember, setMemberAdmin, revokeInvitation, updatePractice, uploadReferralDocument, type PilotStatus, type PracticeFields, type PracticeInvitation, type PracticeMember, type PracticeRule, type Priority,
} from './pilotApi.ts'
import {
  accountIdentity, emptyReferralForm, pilotPaths, referralFormErrors, referralPayload, resolveAgentTab, resolvePilotRoute, resolveSetupStage, INVITATION_DAYS, invitationLink, takeReferralPrefill, type ReferralForm, pilotErrorCopy,
} from './pilotState.ts'
import { installBrowserProof, signOutAndEndTrust } from './trustedBrowser.ts'
import { MarketingPage } from './marketing/MarketingPage.tsx'

// Pilot requests carry this browser's proof when it is trusted ("Trust this computer for 12 hours").
installBrowserProof()

type Navigate = (path: string) => void

const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
// Calm pass: dates in the PRACTICE's time zone (quiet/dates.ts), like Home, Patients and Activity.
const formatDate = (iso: string | null | undefined) => iso ? fullDateLabel(iso) : '—'
const formatDateTime = (iso: string) => shortDateTimeLabel(iso)
const logTime = (iso: string | undefined) => {
  if (!iso) return 'Earlier'
  return dayIn(new Date(iso)) === dayIn(new Date()) ? clockLabel(iso) : dateLabel(iso)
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
  const gate = (section: QuietSection, page: (status: PilotStatus, reload: () => void) => ReactNode) =>
    <PilotGate navigate={navigate} params={params}>{(status, reload) => <Shell status={status} navigate={navigate} section={section} reload={reload}>{page(status, reload)}</Shell>}</PilotGate>
  switch (route.kind) {
    case 'marketing': return <MarketingPage navigate={navigate} />
    case 'redirect': return <main className="page-shell owner-gate"><p className="muted-note">Opening Lamina…</p></main>
    case 'auth': return route.page === 'sign-in' ? <PilotSignInPage navigate={navigate} params={params} /> : <PilotSignUpPage navigate={navigate} params={params} />
    case 'join': return <JoinPracticePage navigate={navigate} params={params} />
    case 'onboarding':
    case 'home': return gate('home', (status) => <HomePage status={status} navigate={navigate} />)
    case 'needs': return gate('home', (status) => <NeedsPage status={status} navigate={navigate} />)
    case 'activity': return gate('activity', (status) => <ActivityPage status={status} navigate={navigate} />)
    case 'ask': return gate(null, (status) => <ConversationPage status={status} navigate={navigate} />)
    case 'patients': return gate('patients', (status) => <PatientsPage status={status} navigate={navigate} params={params} />)
    // Intake stays reachable (Activity) for whoever does the paperwork; it is not top-level navigation.
    case 'intake': return gate('activity', (status) => <IntakePage status={status} navigate={navigate} params={params} />)
    case 'patient': return gate('patients', (status) => <PatientPage id={route.id} navigate={navigate} status={status} />)
    case 'network': return gate(null, (status) => <NetworkPage status={status} navigate={navigate} />)
    case 'new_referral': return gate('patients', () => <NewReferralPage navigate={navigate} />)
    case 'referral': return gate('patients', (status) => <ReferralPage id={route.id} status={status} navigate={navigate} />)
    // ux-agent: Profile & practice, Team and Settings are ONE pop-up now; their old links open it.
    case 'practice': return <SettingsRedirect navigate={navigate} />
    case 'agent': return gate(null, (status) => <AgentPage status={status} navigate={navigate} tab={resolveAgentTab(params.get('tab'))} />)
    case 'setup': return gate(null, (status) => <SetupPage status={status} navigate={navigate} stage={params.get('stage') ? resolveSetupStage(params.get('stage')) : null} />)
    case 'rules': return gate(null, (status) => <AgentPage status={status} navigate={navigate} tab="rules" />)
    // ux-agent: the public physician profile is Your agent → Public agent.
    case 'public_settings': return gate(null, (status) => <AgentPage status={status} navigate={navigate} tab="public" />)
    // Operator data only: a Lamina operator (allow-listed) with a direct URL. Practice users go home.
    case 'metrics': return gate(null, (status) => status.is_operator ? <MetricsPage navigate={navigate} /> : <NotForPractice navigate={navigate} />)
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
      ? <button className="button-primary" onClick={() => void signOutAndEndTrust(signOut).then(() => navigate(signInWithReason('revoked')))}>Sign in again <span>→</span></button>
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

/** UX rehaul: every workspace page sits in the quiet shell (top bar + phone tab bar). */
function Shell({ status, navigate, section, children, reload }: { status: PilotStatus; navigate: Navigate; section: QuietSection; children: ReactNode; reload: () => void }) {
  return <QuietShell status={status} navigate={navigate} section={section} onStatusChanged={reload}>{children}</QuietShell>
}

/** /me/practice (and its #team / #security links): Home with the Settings pop-up open at that section. */
function SettingsRedirect({ navigate }: { navigate: Navigate }) {
  useEffect(() => { navigate(`${pilotPaths.home}?settings=${settingsSectionFrom(window.location.hash || initialHash)}`) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <main className="page-shell owner-gate"><p className="muted-note">Opening settings…</p></main>
}

/** A practice user who follows an operator-only link: nothing is disclosed; Home opens. */
function NotForPractice({ navigate }: { navigate: Navigate }) {
  useEffect(() => { navigate(pilotPaths.home) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <p className="quiet-state" role="status">Opening Home…</p>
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

/* The referral page lives in quiet/ReferralPage.tsx (ux-referral). */
