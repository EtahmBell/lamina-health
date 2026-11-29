import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError } from './api.ts'
import { addColleague, getNetwork, getPublicProfile, getPublicProfilePreview, removeColleague, type NetworkColleague, type NetworkView, type PilotStatus } from './pilotApi.ts'
import { pilotErrorCopy, pilotPaths } from './pilotState.ts'
import { useOnPilotDataChange } from './pilotSync.ts'
import { PageLoading } from './pilotUi.tsx'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
const initials = (name: string) => name.replace(/\bDr\.?\s*/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')

const LAMINA_STATUS: Record<NetworkColleague['lamina']['status'], string> = {
  public_page: 'Has a Lamina page', none: 'No published Lamina page', unknown: 'Lamina status not known',
}

/**
 * Network (run 5): a professional colleague directory built only from real records -- colleagues the
 * practice added by NPI from the national registry, and clinicians who referred patients to it.
 * Grouped by specialty; every entry says where the relationship comes from and its Lamina status.
 * "Ask their agent" appears only for a colleague whose practice has a published Lamina page (it opens
 * that page's public agent). Lamina never connects, suggests or posts on anyone's behalf; there is no
 * feed.
 */
export function NetworkPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const [view, setView] = useState<NetworkView | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [npi, setNpi] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  // Only the newest read or write result is applied (an add/remove also triggers a data-change reload).
  const ticket = useRef(0)
  const shown = useRef(0)  // the newest result shown; an older read never replaces it
  const apply = (mine: number, next: NetworkView) => { if (mine > shown.current) { shown.current = mine; setView(next); setError('') } }
  const load = () => { const mine = ++ticket.current; getNetwork().then((next) => apply(mine, next)).catch((err) => { if (mine > shown.current) setError(errorText(err, 'Could not load your network')) }) }
  useEffect(load, [])
  useOnPilotDataChange(load)
  // What referring offices can see today: the PUBLISHED page only.
  const [publicPage, setPublicPage] = useState<'unknown' | 'none' | 'contact_only' | 'with_criteria'>('unknown')
  useEffect(() => {
    let live = true
    getPublicProfilePreview().then(async (preview) => {
      if (preview.status !== 'published' || !preview.published_version) { if (live) setPublicPage('none'); return }
      const published = await getPublicProfile(preview.slug)
      if (live) setPublicPage(published.profile.referral_types.length > 0 ? 'with_criteria' : 'contact_only')
    }).catch(() => { if (live) setPublicPage('unknown') })
    return () => { live = false }
  }, [])

  const add = async (event: FormEvent) => {
    event.preventDefault()
    const digits = npi.replace(/\D/g, '')
    if (digits.length !== 10) { setAddError('Enter the colleague’s 10-digit NPI.'); return }
    setAdding(true); setAddError('')
    try { const mine = ++ticket.current; apply(mine, await addColleague(digits)); setNpi('') } catch (err) { setAddError(errorText(err, 'Could not add that colleague.')) } finally { setAdding(false) }
  }
  const remove = async (colleague: NetworkColleague) => {
    if (!colleague.id) return
    setBusyId(colleague.id)
    try { const mine = ++ticket.current; apply(mine, await removeColleague(colleague.id)) } catch (err) { setError(errorText(err, 'Could not remove that colleague.')) } finally { setBusyId(null) }
  }
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return (view?.groups ?? []).map((group) => ({
      ...group,
      colleagues: group.colleagues.filter((colleague) => !needle
        || [colleague.name, colleague.specialty, colleague.location ?? ''].some((value) => value.toLowerCase().includes(needle))),
    })).filter((group) => group.colleagues.length > 0)
  }, [view, query])

  return <main className="page-shell pilot-network-page network-directory">
    <header className="network-directory-header">
      <p className="eyebrow">Network</p>
      <h1>Colleagues</h1>
      <p className="page-intro">Physicians your practice works with: colleagues you added from the national registry, and clinicians who referred patients to you. Lamina never connects, suggests or posts on your behalf.</p>
    </header>

    <section className="network-toolbar" aria-label="Find or add a colleague">
      <label className="network-search"><span>Find a colleague</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, specialty or location" /></label>
      <form className="network-add" onSubmit={(event) => void add(event)}>
        <label><span>Add a colleague by NPI</span>
          <input inputMode="numeric" value={npi} onChange={(event) => setNpi(event.target.value)} placeholder="10-digit NPI" maxLength={14} aria-describedby="network-add-note" /></label>
        <button className="button-primary" type="submit" disabled={adding}>{adding ? 'Adding…' : 'Add'}</button>
      </form>
      <p className="muted-note" id="network-add-note">Name, specialty and location come from the NPPES registry. Adding records your relationship; it doesn’t contact them or connect anything.</p>
      {addError && <p className="error-banner" role="alert">{addError}</p>}
    </section>

    <div className="network-directory-layout">
      <div className="network-directory-main">
        {error && <div className="error-banner" role="alert">{error}</div>}
        {!view && !error && <PageLoading label="Loading your colleagues…" />}
        {view && view.count === 0 && <div className="network-empty">
          <h2>No colleagues yet</h2>
          <p>Add a colleague by NPI above. Clinicians who send referrals to your practice also appear here, with how many they sent.</p>
        </div>}
        {view && view.count > 0 && groups.length === 0 && <p className="agent-empty-note">No colleague matches “{query}”.</p>}
        {groups.map((group) => <section key={group.specialty} className="network-specialty" aria-label={group.specialty}>
          <h2 className="network-specialty-heading">{group.specialty} <span>{group.colleagues.length}</span></h2>
          <ul className="network-colleagues">{group.colleagues.map((colleague) => <li key={colleague.id ?? `ref-${colleague.name}`} className="network-colleague">
            <span className="network-initials" aria-hidden="true">{initials(colleague.name)}</span>
            <div className="network-colleague-main">
              <strong>{colleague.name}</strong>
              {colleague.location && <span className="network-colleague-meta">{colleague.location}</span>}
              {colleague.provenance.map((line) => <small key={line} className="network-provenance">{line}</small>)}
            </div>
            <span className={`network-lamina-status status-${colleague.lamina.status}`}>{LAMINA_STATUS[colleague.lamina.status]}</span>
            <div className="network-colleague-actions">
              {colleague.lamina.status === 'public_page' && colleague.lamina.slug
                && <button className="button-secondary" onClick={() => navigate(`/p/${colleague.lamina.slug}`)} aria-label={`Ask ${colleague.name}’s agent`}>Ask their agent</button>}
              {colleague.removable && <button className="text-button" disabled={busyId === colleague.id} onClick={() => void remove(colleague)} aria-label={`Remove ${colleague.name}`}>Remove</button>}
            </div>
          </li>)}</ul>
        </section>)}
      </div>

      <aside className="network-directory-rail">
        <section className="network-rail-card" aria-label="How referring offices reach you">
          <h3>How offices reach you</h3>
          <p>{publicPage === 'with_criteria' ? 'Your published public page shows what you need before a referral and lets offices send one securely.'
            : publicPage === 'contact_only' ? 'Your public page is published without referral criteria: offices see your contact and how-to-refer details.'
            : publicPage === 'none' ? 'No public page is published, so offices refer by fax, phone or email as they do today.'
            : 'By fax, phone or email, as they do today.'}</p>
          {physician && <button className="text-button" onClick={() => navigate(pilotPaths.publicProfile)}>{publicPage === 'none' ? 'Set up a public page →' : 'Public physician profile →'}</button>}
        </section>
        <section className="network-rail-card" aria-label="Coordinating with colleagues">
          <h3>Coordinating today</h3>
          <p>Information requests to referring offices, and their replies, live on each patient’s referral.</p>
          <button className="text-button" onClick={() => navigate(pilotPaths.patients)}>Open patients →</button>
        </section>
      </aside>
    </div>
  </main>
}
