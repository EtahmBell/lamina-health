import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '../AuthProvider.tsx'
import { ApiError } from '../api.ts'
import { signOutEverywhereAndForget } from '../trustedBrowser.ts'
import { signInWithReason } from '../PilotAccess.tsx'
import {
  addIntakeAddress, deactivateMember, getIntakeAddresses, getPracticeMembers, inviteMember, revokeAllSessions, revokeInvitation, setMemberAdmin,
  updateIdleTimeout, updatePractice, updateTimeZone,
  type IntakeAddress, type PilotStatus, type PracticeFields, type PracticeInvitation, type PracticeMember,
} from '../pilotApi.ts'
import {
  accountIdentity, DEFAULT_TIME_ZONE, IDLE_TIMEOUT_CHOICES, IDLE_TIMEOUT_MINUTES, INVITATION_DAYS, invitationLink, pilotErrorCopy, TIME_ZONE_CHOICES,
} from '../pilotState.ts'
import { useOnPilotDataChange } from '../pilotSync.ts'
import { fullDateLabel } from './dates.ts'
import { Dialog, DialogHead } from './Dialog.tsx'

type Navigate = (path: string) => void
import { type SettingsSection } from './agentView.ts'
export { settingsSectionFrom, type SettingsSection } from './agentView.ts'
export const SETTINGS_SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'you', label: 'You' }, { id: 'practice', label: 'Practice' }, { id: 'team', label: 'Team' }, { id: 'security', label: 'Sign-in and security' },
]
const errorText = (err: unknown, fallback: string) => pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
const formatDate = (iso: string | null | undefined) => (iso ? fullDateLabel(iso) : '—')
/** "5550109000" -> "(555) 010-9000" (a ten-digit number; anything else as stored). */
const faxWords = (digits: string) => /^\d{10}$/.test(digits) ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : digits

/**
 * Settings, in ONE pop-up (agent_mockups 11): You · Practice · Team · Sign-in and security. It
 * replaces the Profile & practice, Team and Settings pages; their routes open it here. Every
 * function those pages had is kept and uses the same endpoints: practice details, the time zone and
 * the referral fax (admins), invitations, admin rights and deactivation (admins), idle sign-out,
 * sign out everywhere. Physicians' clinical statements are on Your agent, not here.
 */
export function SettingsDialog({ status, navigate, section: initial, onClose, onChanged }: {
  status: PilotStatus; navigate: Navigate; section: SettingsSection; onClose: () => void; onChanged: () => void
}) {
  const [section, setSection] = useState<SettingsSection>(initial)
  return <Dialog label="Settings" onClose={onClose} wide className="qs-scope settings-quiet">
    <DialogHead title="Settings" onClose={onClose} />
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">
        {SETTINGS_SECTIONS.map((item) => <button key={item.id} type="button" aria-current={section === item.id ? 'true' : undefined}
          className={section === item.id ? 'current' : ''} onClick={() => setSection(item.id)}>{item.label}</button>)}
      </nav>
      <div className="settings-body" aria-live="polite">
        {section === 'you' && <YouSection status={status} />}
        {section === 'practice' && <PracticeSection status={status} onChanged={onChanged} />}
        {section === 'team' && <TeamSection status={status} onChanged={onChanged} />}
        {section === 'security' && <SecurityPane status={status} navigate={navigate} onChanged={onChanged} />}
      </div>
    </div>
  </Dialog>
}

function Heading({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return <><h3 className="qs-label settings-h">{children}</h3>{sub && <p className="settings-sub">{sub}</p>}</>
}

function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <dl className="settings-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

function YouSection({ status }: { status: PilotStatus }) {
  const { user } = useAuth()
  const me = accountIdentity(status, user?.email)
  const physician = status.role === 'physician'
  const identity = status.physician_onboarding.confirmed_identity
  return <>
    <Heading sub={physician ? 'Your name comes from your confirmed professional profile (the public NPPES record).' : 'How you appear to your practice.'}>You</Heading>
    <Facts rows={[
      ['Name', me.name],
      ['Role', `${physician ? 'Physician' : 'Staff'}${status.is_admin ? ' · practice admin' : ''}`],
      ['Contact', <span data-private="">{user?.email ?? status.account?.email ?? '—'}</span>],
      ...(physician && identity ? [['NPI', identity.npi], ['Profile confirmed', `${formatDate(identity.confirmed_at)} · self-attested from the public NPPES record`]] as Array<[string, string]> : []),
    ]} />
  </>
}

function PracticeSection({ status, onChanged }: { status: PilotStatus; onChanged: () => void }) {
  const practice = status.practice
  const admin = Boolean(status.is_admin)
  const [fields, setFields] = useState<PracticeFields>({ name: practice?.name ?? '', specialty: practice?.specialty ?? '', website: practice?.website ?? '', address: practice?.address ?? '', phone: practice?.phone ?? '', contact_email: practice?.contact_email ?? '' })
  const zone = practice?.time_zone ?? DEFAULT_TIME_ZONE
  const [draftZone, setDraftZone] = useState(zone)
  const [addresses, setAddresses] = useState<IntakeAddress[] | null>(null)
  const [fax, setFax] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { getIntakeAddresses().then(setAddresses).catch(() => setAddresses([])) }, [])
  const set = (key: keyof PracticeFields) => (event: React.ChangeEvent<HTMLInputElement>) => { setFields((current) => ({ ...current, [key]: event.target.value })); setSaved('') }
  const zoneLabel = (value: string) => TIME_ZONE_CHOICES.find((choice) => choice.zone === value)?.label ?? value
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(''); setSaved('')
    try { await action(); setSaved(done); onChanged() } catch (err) { setError(errorText(err, 'Could not save.')) } finally { setBusy(false) }
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!fields.name?.trim()) { setError('Enter the practice name.'); return }
    void run(async () => {
      await updatePractice(fields)
      if (draftZone !== zone) await updateTimeZone(draftZone)
    }, 'Saved.')
  }
  const faxes = (addresses ?? []).filter((item) => item.channel === 'fax')
  if (!admin) return <>
    <Heading sub="A practice admin changes these.">Practice</Heading>
    <Facts rows={[['Practice name', practice?.name ?? '—'], ['Specialty', practice?.specialty ?? '—'], ['Time zone', `${zoneLabel(zone)} · dates and “today” are shown in it`],
      ['Referral fax', faxes.map((item) => faxWords(item.address)).join(', ') || '—'], ['Location', practice?.address ?? '—'], ['Phone', practice?.phone ?? '—'],
      ['Referral contact email', practice?.contact_email ?? '—'], ['Website', practice?.website ?? '—']]} />
  </>
  return <form className="settings-form" onSubmit={save} aria-busy={busy}>
    <Heading>Practice</Heading>
    <label className="ref-field"><span>Practice name</span><input value={fields.name ?? ''} onChange={set('name')} required disabled={busy} /></label>
    <label className="ref-field"><span>Time zone</span><select value={draftZone} disabled={busy} onChange={(event) => { setDraftZone(event.target.value); setSaved('') }}>
      {[...TIME_ZONE_CHOICES, ...(TIME_ZONE_CHOICES.some((choice) => choice.zone === zone) ? [] : [{ zone, label: zone }])]
        .map((choice) => <option key={choice.zone} value={choice.zone}>{choice.label}{choice.zone === DEFAULT_TIME_ZONE ? ' · default' : ''}</option>)}
    </select></label>
    <div className="ref-field"><span id="settings-fax">Referral fax number</span>
      {faxes.length > 0 ? <p className="settings-value" aria-labelledby="settings-fax">{faxes.map((item) => faxWords(item.address)).join(', ')}
        <span className="settings-sub">Connected to your fax line; the Lamina team changes it.</span></p>
        : <div className="settings-inline"><input aria-labelledby="settings-fax" value={fax} inputMode="tel" onChange={(event) => setFax(event.target.value)} disabled={busy} placeholder="e.g. (555) 010-0100" />
          <button type="button" className="calm-pill" disabled={busy || !fax.trim()} onClick={() => void run(async () => { setAddresses(await addIntakeAddress('fax', fax.trim())); setFax('') }, 'Fax number added.')}>Add</button></div>}
    </div>
    <label className="ref-field"><span>Location (address)</span><input value={fields.address ?? ''} onChange={set('address')} disabled={busy} /></label>
    <div className="settings-row">
      <label className="ref-field"><span>Phone</span><input value={fields.phone ?? ''} onChange={set('phone')} disabled={busy} /></label>
      <label className="ref-field"><span>Referral contact email</span><input type="email" value={fields.contact_email ?? ''} onChange={set('contact_email')} disabled={busy} /></label>
    </div>
    <div className="settings-row">
      <label className="ref-field"><span>Specialty</span><input value={fields.specialty ?? ''} onChange={set('specialty')} disabled={busy} /></label>
      <label className="ref-field"><span>Website</span><input value={fields.website ?? ''} onChange={set('website')} disabled={busy} /></label>
    </div>
    <p className="settings-sub">Nothing here is published. What referring offices see is chosen under Your agent → Public agent.</p>
    {error && <p className="quiet-state error" role="alert">{error}</p>}
    <div className="settings-actions">{saved && <span className="settings-saved" role="status">{saved}</span>}<button type="submit" className="calm-pill primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
  </form>
}

function TeamSection({ status, onChanged }: { status: PilotStatus; onChanged: () => void }) {
  const physician = status.role === 'physician'
  const admin = physician && Boolean(status.is_admin)
  const [members, setMembers] = useState<PracticeMember[] | null>(null)
  const [invitations, setInvitations] = useState<PracticeInvitation[]>([])
  const [email, setEmail] = useState('')
  const [label, setLabel] = useState('')
  const [role, setRole] = useState<'staff' | 'physician'>('staff')
  const [created, setCreated] = useState<{ link: string; email: string; expires_at: string } | null>(null)
  const [deactivating, setDeactivating] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = () => getPracticeMembers().then((result) => { setMembers(result.members); setInvitations(result.invitations) }).catch((err) => setError(errorText(err, 'Could not load the team')))
  useEffect(() => { void load() }, [])
  useOnPilotDataChange(() => void load())
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await action(); await load() } catch (err) { setError(errorText(err, 'That didn’t work.')) } finally { setBusy(false) }
  }
  const invite = (event: FormEvent) => {
    event.preventDefault(); setCreated(null)
    if (!email.trim()) { setError('Enter the email address to invite.'); return }
    void run(async () => {
      const result = await inviteMember(role, email.trim(), label.trim())
      // Shown once, here only: the link is never stored or shown again.
      setCreated({ link: invitationLink(window.location.origin, result.token), email: result.email, expires_at: result.expires_at })
      setEmail(''); setLabel('')
    })
  }
  const pending = invitations.filter((item) => item.state === 'pending')
  return <>
    <Heading sub={admin ? 'Staff enter referrals, attach documents and check triage. Physicians decide referrals and have their own agent. Each person signs in with their own account and two-step sign-in.' : 'A practice admin invites people and changes roles.'}>Team</Heading>
    {!members && !error && <p className="quiet-state" role="status">Loading the team…</p>}
    {members && <ul className="settings-list">{members.map((member) => <li key={member.id}>
      <div className="settings-person"><strong>{member.label ?? (member.role === 'physician' ? 'Physician' : 'Staff member')}</strong>
        <span>{member.role === 'physician' ? 'Physician' : 'Staff'}{member.is_admin ? ' · admin' : ''}{member.is_you ? ' · you' : ''} · joined {formatDate(member.joined_at)}</span></div>
      {admin && <div className="settings-person-actions">
        {member.role === 'physician' && !member.is_admin && <button type="button" className="calm-text-button" disabled={busy} onClick={() => void run(() => setMemberAdmin(member.id, true).then(() => member.is_you && onChanged()))}>Make admin</button>}
        {member.role === 'physician' && member.is_admin && members.filter((item) => item.is_admin).length > 1 && <button type="button" className="calm-text-button" disabled={busy}
          onClick={() => void run(() => setMemberAdmin(member.id, false).then(() => { if (member.is_you) onChanged() }))}>{member.is_you ? 'Step down as admin' : 'Remove admin'}</button>}
        {member.can_deactivate && deactivating !== member.id && <button type="button" className="calm-text-button danger" disabled={busy} onClick={() => setDeactivating(member.id)}>Deactivate…</button>}
      </div>}
      {deactivating === member.id && <div className="settings-confirm" role="group" aria-label={`Deactivate ${member.label ?? 'this member'}`}>
        <p><strong>Deactivate {member.label ?? 'this member'}?</strong> Their access ends now, on every device. Their past work stays in the history under their name. To bring them back, invite them again.</p>
        <div className="settings-actions"><button type="button" className="calm-pill" disabled={busy} onClick={() => setDeactivating(null)}>Cancel</button>
          <button type="button" className="calm-pill primary" disabled={busy} onClick={() => void run(() => deactivateMember(member.id).then(() => setDeactivating(null)))}>Deactivate</button></div>
      </div>}
    </li>)}
    {admin && pending.map((item) => <li key={item.id}>
      <div className="settings-person"><strong>{item.email ?? item.label ?? 'Invitation'}</strong>
        <span>Invited as {item.role === 'physician' ? 'a physician' : 'staff'}{item.label && item.email ? ` · ${item.label}` : ''} · pending · expires {formatDate(item.expires_at)}{item.invited_by_name ? ` · by ${item.invited_by_name}` : ''}</span></div>
      <div className="settings-person-actions"><button type="button" className="calm-text-button" disabled={busy} onClick={() => void run(() => revokeInvitation(item.id))}>Revoke</button></div>
    </li>)}</ul>}
    {members && admin && pending.length === 0 && members.length === 1 && <p className="settings-sub">It’s just you so far. Invite your staff or another physician below.</p>}
    {admin && <form className="settings-form settings-invite" onSubmit={invite} aria-busy={busy} aria-label="Invite someone">
      <h4 className="qs-label">Invite someone</h4>
      <fieldset className="settings-roles"><legend className="sr-only">Invite as</legend>
        <label><input type="radio" name="invite-role" checked={role === 'staff'} onChange={() => setRole('staff')} disabled={busy} /> Staff</label>
        <label><input type="radio" name="invite-role" checked={role === 'physician'} onChange={() => setRole('physician')} disabled={busy} /> Physician</label>
      </fieldset>
      <div className="settings-row">
        <label className="ref-field"><span>Their email address</span><input type="email" autoComplete="off" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} placeholder="name@practice.org" /></label>
        <label className="ref-field"><span>Name or role (optional)</span><input value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} placeholder="e.g. Maria, front desk" /></label>
      </div>
      <div className="settings-actions"><button type="submit" className="calm-pill primary" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'}</button></div>
    </form>}
    {created && <div className="settings-confirm" role="status">
      <p><strong>Send this link to {created.email}.</strong> Only that email address can use it, once, until {formatDate(created.expires_at)} ({INVITATION_DAYS} days). It won’t be shown again; if it’s lost, revoke it and invite again.</p>
      <label className="ref-field"><span className="sr-only">Invitation link</span><input readOnly value={created.link} onFocus={(event) => event.currentTarget.select()} /></label>
      <div className="settings-actions"><button type="button" className="calm-pill" onClick={() => void navigator.clipboard?.writeText(created.link)}>Copy link</button>
        <button type="button" className="calm-pill" onClick={() => setCreated(null)}>Done, hide the link</button></div>
    </div>}
    {error && <p className="quiet-state error" role="alert">{error}</p>}
  </>
}

function SecurityPane({ status, navigate, onChanged }: { status: PilotStatus; navigate: Navigate; onChanged: () => void }) {
  const { user } = useAuth()
  const idleMinutes = status.practice?.idle_timeout_minutes ?? IDLE_TIMEOUT_MINUTES
  const [draftMinutes, setDraftMinutes] = useState(idleMinutes)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const saveIdle = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setSaved('')
    try { await updateIdleTimeout(draftMinutes); setSaved(`Saved: everyone in the practice is signed out after ${draftMinutes} minutes without activity.`); onChanged() }
    catch (err) { setError(errorText(err, 'Could not save the setting.')) } finally { setBusy(false) }
  }
  const everywhere = async () => {
    setBusy(true); setError('')
    try {
      await revokeAllSessions() // the server refuses every session issued up to now
      await signOutEverywhereAndForget().catch(() => undefined) // the identity provider revokes refresh tokens; every trusted browser ends
      navigate(signInWithReason('everywhere'))
    } catch (err) { setError(errorText(err, 'Could not sign out everywhere.')); setBusy(false) }
  }
  return <>
    <Heading>Sign-in and security</Heading>
    <Facts rows={[
      ['Account', <span data-private="">{user?.email ?? status.account?.email ?? '—'}</span>],
      ['Password', 'Set when you created your account. It can’t be changed inside Lamina yet; ask the Lamina team.'],
      ['Two-step sign-in', status.account?.mfa_verified === false ? 'Not completed for this session' : 'On · authenticator app'],
      ['Inactivity', `Signed out after ${idleMinutes} minutes without activity${status.is_admin ? '' : ' (set by a practice admin)'}`],
    ]} />
    {status.is_admin && <form className="settings-inline settings-idle" onSubmit={(event) => void saveIdle(event)} aria-label="Idle sign-out for the practice">
      <label className="ref-field"><span>Sign everyone out after</span>
        <select value={draftMinutes} onChange={(event) => { setDraftMinutes(Number(event.target.value)); setSaved('') }} disabled={busy}>
          {IDLE_TIMEOUT_CHOICES.map((value) => <option key={value} value={value}>{value} minutes{value === IDLE_TIMEOUT_MINUTES ? ' · default' : ''}</option>)}
        </select></label>
      <button className="calm-pill" type="submit" disabled={busy || draftMinutes === idleMinutes}>Save</button>
    </form>}
    {saved && <p className="settings-saved" role="status">{saved}</p>}
    <p className="settings-sub">Lost your authenticator? Use “Lost your authenticator?” on the sign-in code screen. Only the Lamina team can reset two-step sign-in; a practice admin can’t.</p>
    {error && <p className="quiet-state error" role="alert">{error}</p>}
    {!confirming ? <button type="button" className="calm-pill" onClick={() => setConfirming(true)}>Sign out everywhere</button>
      : <div className="settings-confirm" role="group" aria-label="Sign out everywhere">
        <p><strong>Sign out on every device?</strong> Every session of this account ends now, including this one. You’ll sign in again with your password and a code.</p>
        <div className="settings-actions"><button type="button" className="calm-pill" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <button type="button" className="calm-pill primary" disabled={busy} onClick={() => void everywhere()}>{busy ? 'Signing out…' : 'Sign out everywhere'}</button></div>
      </div>}
  </>
}
