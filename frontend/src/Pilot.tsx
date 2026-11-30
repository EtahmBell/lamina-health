import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from './AuthProvider.tsx'
import { ApiError } from './api.ts'
import { ClaimShell, signInPath, signUpPath } from './Claim.tsx'
import { greetingPrefix, timeAwareGreeting } from './greeting.ts'
import { LaminaMark } from './LaminaMark.tsx'
import { PhysicianOnboardingPage } from './Onboarding.tsx'
import { AccessEndedPage, IdleWarning, JoinPracticePage, MfaPage, PilotSignInPage, PilotSignUpPage, PracticeTimeZone, SecuritySection, signInWithReason, useIdleSignOut } from './PilotAccess.tsx'
import { AgentPage, MetricsPage, PublicSettingsPage } from './PilotAgent.tsx'
import { IntakePage, PatientPage } from './PilotIntake.tsx'
import { NetworkPage } from './PilotNetwork.tsx'
import { ActivityPage } from './quiet/ActivityPage.tsx'
import { clockLabel, dateLabel, dayIn, fullDateLabel, shortDateTimeLabel } from './quiet/dates.ts'
import { ConversationPage } from './quiet/ConversationPage.tsx'
import { HomePage } from './quiet/HomePage.tsx'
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
    <PilotGate navigate={navigate} params={params}>{(status, reload) => <Shell status={status} navigate={navigate} section={section}>{page(status, reload)}</Shell>}</PilotGate>
  switch (route.kind) {
    case 'redirect': return <main className="page-shell owner-gate"><p className="muted-note">Opening Lamina…</p></main>
    case 'auth': return route.page === 'sign-in' ? <PilotSignInPage navigate={navigate} params={params} /> : <PilotSignUpPage navigate={navigate} params={params} />
    case 'join': return <JoinPracticePage navigate={navigate} params={params} />
    case 'onboarding':
    case 'home': return gate('home', (status) => <HomePage status={status} navigate={navigate} />)
    case 'activity': return gate('activity', (status) => <ActivityPage status={status} navigate={navigate} />)
    case 'ask': return gate(null, (status) => <ConversationPage status={status} navigate={navigate} />)
    case 'patients': return gate('patients', (status) => <PatientsPage status={status} navigate={navigate} params={params} />)
    // Intake stays reachable (Activity) for whoever does the paperwork; it is not top-level navigation.
    case 'intake': return gate('activity', (status) => <IntakePage status={status} navigate={navigate} params={params} />)
    case 'patient': return gate('patients', (status) => <PatientPage id={route.id} navigate={navigate} status={status} />)
    case 'network': return gate(null, (status) => <NetworkPage status={status} navigate={navigate} />)
    case 'new_referral': return gate('patients', () => <NewReferralPage navigate={navigate} />)
    case 'referral': return gate('patients', (status) => <ReferralPage id={route.id} status={status} navigate={navigate} />)
    case 'practice': return gate(null, (status, reload) => <ProfilePage status={status} reload={reload} navigate={navigate} />)
    case 'agent': return gate(null, (status) => <AgentPage status={status} navigate={navigate} tab={resolveAgentTab(params.get('tab'))} />)
    case 'setup': return gate(null, (status) => <SetupPage status={status} navigate={navigate} stage={params.get('stage') ? resolveSetupStage(params.get('stage')) : null} />)
    case 'rules': return gate(null, (status) => <AgentPage status={status} navigate={navigate} tab="rules" />)
    case 'public_settings': return gate(null, (status) => <PublicSettingsPage status={status} navigate={navigate} />)
    case 'metrics': return gate(null, () => <MetricsPage navigate={navigate} />)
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

/** UX rehaul: every workspace page sits in the quiet shell (top bar + phone tab bar). */
function Shell({ status, navigate, section, children }: { status: PilotStatus; navigate: Navigate; section: QuietSection; children: ReactNode }) {
  return <QuietShell status={status} navigate={navigate} section={section}>{children}</QuietShell>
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
  // The avatar menu links here: #security (Settings) and #team (admins).
  useEffect(() => {
    const target = { '#security': 'security-heading', '#team': 'team-heading' }[window.location.hash]
    if (target) document.getElementById(target)?.scrollIntoView()
  }, [])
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
      <button className="text-button" onClick={() => navigate(pilotPaths.agent)}>{physician ? 'View how your agent represents the practice →' : `View how ${status.physician_name || 'the physician'}’s agent represents the practice →`}</button>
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
      <PracticeTimeZone status={status} onSettingsChanged={reload} />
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
