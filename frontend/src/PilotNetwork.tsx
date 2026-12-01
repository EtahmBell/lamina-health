import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNewestAnswer } from './newestAnswer.ts'
import { ApiError } from './api.ts'
import { addColleague, getNetwork, getPublicProfile, getPublicProfilePreview, removeColleague, type NetworkColleague, type NetworkView, type PilotStatus } from './pilotApi.ts'
import { pilotErrorCopy, pilotPaths } from './pilotState.ts'
import { useOnPilotDataChange } from './pilotSync.ts'
import { arrangeColleagues, referralCount, referralWords, type NetworkSort } from './quiet/agentView.ts'
import { dateLabel } from './quiet/dates.ts'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)
const initials = (name: string) => name.replace(/\bDr\.?\s*/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')

const LAMINA_STATUS: Record<NetworkColleague['lamina']['status'], string> = {
  public_page: 'Has a Lamina page', none: 'No published Lamina page', unknown: 'Lamina status not known',
}
/**
 * Network (run 5; calm tokens since ux-agent): a colleague directory built only from real records --
 * colleagues the practice added by NPI from the national registry, and clinicians who referred
 * patients to it. One centred column; each row is two lines (the name, then specialty · place · Lamina
 * status) with the number of referrals they sent the practice, and a "Most referrals" sort. Where a
 * relationship comes from opens under the row. "Ask their agent" appears only for a colleague whose
 * practice has a published Lamina page. Lamina never connects, suggests or posts on anyone's behalf.
 */
export function NetworkPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const [view, setView] = useState<NetworkView | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<NetworkSort>('specialty')
  const [npi, setNpi] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  // The newest read or write result is applied (an add/remove also triggers a data-change reload).
  const networkRead = useNewestAnswer()
  const show = (next: NetworkView) => networkRead.show(() => { setView(next); setError('') })
  const load = () => networkRead.read('network', getNetwork, (next) => { setView(next); setError('') },
    (err) => setError(errorText(err, 'Could not load your network')))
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
    try { show(await addColleague(digits)); setNpi('') } catch (err) { setAddError(errorText(err, 'Could not add that colleague.')) } finally { setAdding(false) }
  }
  const remove = async (colleague: NetworkColleague) => {
    if (!colleague.id) return
    setBusyId(colleague.id)
    try { show(await removeColleague(colleague.id)) } catch (err) { setError(errorText(err, 'Could not remove that colleague.')) } finally { setBusyId(null) }
  }
  const groups = useMemo(() => arrangeColleagues(view, query, sort), [view, query, sort])
  const reach = publicPage === 'with_criteria' ? 'Your published page shows what you need before a referral and lets offices send one securely.'
    : publicPage === 'contact_only' ? 'Your page is published without referral criteria: offices see how to refer.'
    : publicPage === 'none' ? 'No public page is published, so offices refer by fax, phone or email as they do today.'
    : 'By fax, phone or email, as they do today.'

  return <main className="network-v2" aria-labelledby="network-title">
    <p className="calm-label">Network</p>
    <h1 id="network-title" className="agent-v2-title">Colleagues</h1>
    <p className="agent-v2-lead network-v2-lead">Physicians your practice works with: colleagues you added from the national registry, and clinicians who referred patients to you. Lamina never connects, suggests or posts on your behalf.</p>

    <div className="network-v2-tools">
      <div className="agent-search network-v2-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
        <label htmlFor="network-find" className="sr-only">Find a colleague</label>
        <input id="network-find" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a colleague by name, specialty or place" autoComplete="off" />
      </div>
      <label className="network-v2-sort"><span>Sort</span>
        <select value={sort} onChange={(event) => setSort(event.target.value as NetworkSort)}>
          <option value="specialty">By specialty</option><option value="referrals">Most referrals</option><option value="name">By name</option>
        </select></label>
    </div>

    {error && <p className="quiet-state error" role="alert">{error}</p>}
    {!view && !error && <p className="quiet-state" role="status">Loading your colleagues…</p>}
    {view && view.count === 0 && <p className="agent-v2-empty">No colleagues yet. Add one by NPI below; clinicians who send referrals to your practice also appear here, with how many they sent.</p>}
    {view && view.count > 0 && groups.length === 0 && <p className="agent-v2-empty">No colleague matches “{query}”.</p>}
    {groups.map((group) => <section key={group.title ?? 'all'} className="network-v2-group" aria-label={group.title ?? (sort === 'referrals' ? 'Most referrals first' : 'By name')}>
      {group.title && <h2 className="calm-label network-v2-group-title">{group.title} <span>{group.colleagues.length}</span></h2>}
      <ul className="network-v2-rows">{group.colleagues.map((colleague) => {
        const key = colleague.id ?? `ref-${colleague.name}`
        const expanded = open === key
        const where = [sort === 'specialty' ? null : colleague.specialty, colleague.location].filter(Boolean).join(' · ')
        return <li key={key} className="network-v2-row">
          <span className="calm-initials" aria-hidden="true">{initials(colleague.name)}</span>
          <button type="button" className="network-v2-row-text" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : key)}>
            <span className="network-v2-name">{colleague.name}</span>
            <span className="network-v2-sub"><span className="network-v2-count-inline">{referralWords(referralCount(colleague))} · </span>{[where, LAMINA_STATUS[colleague.lamina.status]].filter(Boolean).join(' · ')}</span>
          </button>
          <span className="network-v2-count" title={colleague.last_referral_at ? `Most recent ${dateLabel(colleague.last_referral_at)}` : undefined}>{referralWords(referralCount(colleague))}</span>
          {colleague.lamina.status === 'public_page' && colleague.lamina.slug
            && <button type="button" className="calm-pill" onClick={() => navigate(`/p/${colleague.lamina.slug}`)} aria-label={`Ask ${colleague.name}’s agent`}>Ask their agent</button>}
          {expanded && <div className="network-v2-detail">
            {colleague.provenance.map((line) => <p key={line}>{line}</p>)}
            {colleague.removable && <button type="button" className="calm-text-button" disabled={busyId === colleague.id} onClick={() => void remove(colleague)} aria-label={`Remove ${colleague.name}`}>Remove from your network</button>}
          </div>}
        </li>
      })}</ul>
    </section>)}

    <form className="network-v2-add" onSubmit={(event) => void add(event)} aria-label="Add a colleague">
      <div className="ref-field"><label id="network-add-label" htmlFor="network-npi">Add a colleague by NPI</label>
        <span className="settings-inline"><input id="network-npi" inputMode="numeric" value={npi} onChange={(event) => setNpi(event.target.value)} placeholder="10-digit NPI" maxLength={14} aria-describedby="network-add-note" />
          <button className="calm-pill primary" type="submit" disabled={adding}>{adding ? 'Adding…' : 'Add'}</button></span></div>
      <p className="agent-v2-hint" id="network-add-note">Name, specialty and location come from the NPPES registry. Adding records your relationship; it doesn’t contact them or connect anything.</p>
      {addError && <p className="quiet-state error" role="alert">{addError}</p>}
    </form>

    <p className="calm-footer network-v2-foot">How offices reach you: {reach}{physician && <> <a href={`${pilotPaths.agent}?tab=public`} onClick={(event) => { event.preventDefault(); navigate(`${pilotPaths.agent}?tab=public`) }}>
      {publicPage === 'none' ? 'Set up your public agent' : 'Your public agent'}</a>.</>} Requests to referring offices, and their replies, live on each patient’s referral.</p>
  </main>
}
