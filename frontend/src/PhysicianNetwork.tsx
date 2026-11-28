import { useEffect, useState, type FormEvent } from 'react'
import { LaminaMark } from './LaminaMark.tsx'
import {
  addNetworkMember,
  getAgentNetwork,
  getProvider,
  removeNetworkMember,
  searchProviders,
  type AgentNetwork,
  type AgentStatus,
  type DemoPhysicianPerspective,
  type PhysicianNetworkProfile,
  type ProviderSearchResponse,
} from './api.ts'
import { ENGAGEMENT_PERSONA_BY_NPI } from './demoIdentity.ts'
import { networkProfilePath, NetworkAskAgentModal, NetworkRelationshipAction, useNetworkRelationship } from './Engagement.tsx'
import { ActiveNetworkRail } from './NetworkQuery.tsx'
import { connectionLine, physicianDisplayName, physicianInitials, rankedNetworkList, type NetworkRelationship } from './networkRoster.ts'

type Navigate = (path: string) => void

/** Physician UX consistency pass, Part B: every claimed physician's Network
 * lives under their own route prefix, but renders the SAME page. */
export const networkBasePath = (perspective: DemoPhysicianPerspective) => (perspective === 'iain' ? '/specialist/network' : perspective === 'chen' ? '/chen/network' : '/network')
/** A directory (NPPES-style) physician profile within the viewer's own shell. */
export const directoryProfilePath = (perspective: DemoPhysicianPerspective, npi: string) => `${networkBasePath(perspective)}/${npi}`

/** Physician-facing participation language — never internal lifecycle jargon like
 * "Reserved · not activated". */
const statusCopy: Record<AgentStatus, { label: string; detail: string }> = {
  reserved: { label: 'Not yet on Lamina', detail: 'A directory identity exists, but this physician has not joined Lamina yet.' },
  claimed: { label: 'Joining Lamina', detail: 'This physician has started joining Lamina; verification is not yet complete.' },
  verification_pending: { label: 'Joining Lamina', detail: 'A profile claim has started. Identity verification is not complete.' },
  verified: { label: 'Verified · setting up', detail: 'Identity is verified; practice details and preferences can now be configured.' },
  active: { label: 'On Lamina', detail: 'This physician’s agent is active.' },
  disabled: { label: 'Not currently active', detail: 'This agent identity is not currently active.' },
}

function NetworkGlyph({ active = false }: { active?: boolean }) {
  return <LaminaMark directory active={active} />
}

function StatusBadge({ status }: { status: AgentStatus }) {
  return <span className={`agent-status-badge ${status}`}><i />{statusCopy[status].label}</span>
}

/** A clean colleague-finder result card — avatar, identity block, status, and a
 * stacked action column. No truncation, no cramped mini-table. */
function DirectoryResult({ profile, navigate, perspective, inNetwork, busy, onAdd, onRemove }: {
  profile: PhysicianNetworkProfile; navigate: Navigate; perspective: DemoPhysicianPerspective; inNetwork: boolean; busy: boolean
  onAdd: () => void; onRemove: () => void
}) {
  const name = physicianDisplayName(profile.display_name)
  const initials = name.replace(/Dr\.\s*/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('')
  const location = `${profile.city || 'Location not listed'}${profile.state ? `, ${profile.state}` : ''}`
  return <div className={`directory-result-card ${profile.agent.status === 'active' ? '' : 'muted'}`}>
    <span className="lam-row-mark directory-avatar">{initials}</span>
    <div className="directory-result-identity">
      <strong>{name}</strong>
      <span>{profile.specialty}</span>
      <small>{location}</small>
    </div>
    <StatusBadge status={profile.agent.status} />
    <div className="directory-result-actions">
      {inNetwork
        ? <button className="text-button quiet-remove" disabled={busy} onClick={onRemove}>Remove colleague</button>
        : <button className="button-primary add-to-network" disabled={busy} onClick={onAdd}>Add colleague <span>→</span></button>}
      <button className="text-button" onClick={() => navigate(directoryProfilePath(perspective, profile.npi))}>View profile →</button>
    </div>
  </div>
}

/** One row in "Most connected in your network" or the expanded full list — the
 * same component either way, just a different slice of rankedNetworkList().
 * Active-network pass, Part N: an eligible claimed/trained physician (a
 * real public agent persona, currently active) additionally gets a quiet
 * "Ask their agent" action, opening the same drawer the rest of the
 * network uses -- never shown for an unclaimed/external-directory identity. */
function ConnectionRow({ member, navigate, perspective }: { member: NetworkRelationship; navigate: Navigate; perspective: DemoPhysicianPerspective }) {
  const [askOpen, setAskOpen] = useState(false)
  const personaId = ENGAGEMENT_PERSONA_BY_NPI[member.npi]
  const eligible = member.status === 'active' && Boolean(personaId)
  return <div className="lam-row connection-row">
    <button className="connection-row-main" onClick={() => navigate(directoryProfilePath(perspective, member.npi))}>
      <span className="lam-row-mark directory-avatar">{member.initials}</span>
      <span className="lam-row-main">
        <strong>{member.name}</strong>
        <span>{member.specialty}{member.resolved && member.location ? ` · ${member.location}` : ''}</span>
        <small>{connectionLine(member)}</small>
      </span>
      {member.status ? <StatusBadge status={member.status} /> : <span className="agent-status-badge unknown"><i />Agent state unknown</span>}
      <span className="lam-row-action">View physician <b>→</b></span>
    </button>
    {eligible && <button type="button" className="text-button connection-row-ask" onClick={() => setAskOpen(true)}>Ask their agent →</button>}
    {askOpen && personaId && <NetworkAskAgentModal controlledId={personaId} physicianName={physicianDisplayName(member.name)} onClose={() => setAskOpen(false)} />}
  </div>
}

/** The redesigned Add-colleague experience: a search-first finder, not a cramped
 * admin table. Top = title/explanation/disclaimer, search controls, then clean
 * result cards (DirectoryResult) whether the list came from a real query or the
 * default synthetic demo physicians. */
function AddColleagueModal({ navigate, perspective, onClose, memberNpis, onChanged }: {
  navigate: Navigate; perspective: DemoPhysicianPerspective; onClose: () => void; memberNpis: Set<string>; onChanged: () => void
}) {
  const [filters, setFilters] = useState({ q: '', specialty: '', location: '' })
  const [response, setResponse] = useState<ProviderSearchResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [showAllResults, setShowAllResults] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingNpi, setPendingNpi] = useState<string | null>(null)

  const runSearch = async (event?: FormEvent) => {
    event?.preventDefault(); setLoading(true); setError(null); setShowAllResults(false)
    try { setResponse(await searchProviders(filters)) }
    catch (searchError) { setError(searchError instanceof Error ? searchError.message : 'Directory search failed') }
    finally { setLoading(false) }
  }
  useEffect(() => { void runSearch() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const changeMembership = async (npi: string, action: () => Promise<unknown>) => {
    setPendingNpi(npi); setError(null)
    try { await action(); onChanged() }
    catch (membershipError) { setError(membershipError instanceof Error ? membershipError.message : 'Could not update your network') }
    finally { setPendingNpi(null) }
  }

  const results = response?.results || []
  const visibleResults = showAllResults ? results : results.slice(0, 4)
  const hiddenResults = results.length - visibleResults.length

  return <div className="post-flow-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="post-flow-dialog add-colleague-dialog" role="dialog" aria-modal="true" aria-label="Add a colleague">
      <button className="text-button post-flow-close" onClick={onClose} aria-label="Close">×</button>
      <p className="eyebrow">Add a colleague</p>
      <h2>Find a physician to add to your network.</h2>
      <p className="panel-intro">Search any physician in the U.S. using NPPES, or add from the synthetic demo physicians below.</p>
      <p className="network-boundary-notice quiet">Directory identities are sourced from NPPES; a reserved identity does not imply that the physician participates in Lamina. Adding a physician records your relationship — it does not activate their agent.</p>
      <form className="colleague-search-form" onSubmit={runSearch}>
        <label><span>Physician name</span><input value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="e.g. Jane Smith" /></label>
        <label><span>Specialty</span><input value={filters.specialty} onChange={(event) => setFilters({ ...filters, specialty: event.target.value })} placeholder="e.g. Nephrology" /></label>
        <label><span>Location</span><input value={filters.location} onChange={(event) => setFilters({ ...filters, location: event.target.value })} placeholder="City or state" /></label>
        <button className="button-primary colleague-search-submit" type="submit" disabled={loading}>{loading ? 'Searching…' : 'Search'}</button>
      </form>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div className="directory-results-heading quiet"><h3>{filters.q || filters.specialty || filters.location ? 'Matching physicians' : 'Synthetic demo physicians'}</h3><span>{response?.count ?? 0} shown{response?.directory_available ? ` · ${response.directory_records.toLocaleString()} directory records` : ''}</span></div>
      {response?.directory_status === 'unavailable' && <p className="directory-status-notice" role="status">{response.directory_message ?? 'The national provider directory is temporarily unavailable.'} Your Lamina network remains accessible.</p>}
      {response?.directory_status === 'invalid_query' && <p className="directory-status-notice" role="status">{response.directory_message ?? 'Try a more specific name, specialty, or location.'}</p>}
      {loading ? <div className="directory-loading"><NetworkGlyph active /><p>Searching physician identities…</p></div> : <div className="directory-results-list">{visibleResults.map((profile) => <DirectoryResult
        key={profile.npi}
        profile={profile}
        navigate={navigate}
        perspective={perspective}
        inNetwork={memberNpis.has(profile.npi)}
        busy={pendingNpi === profile.npi}
        onAdd={() => void changeMembership(profile.npi, () => addNetworkMember(profile.npi, perspective))}
        onRemove={() => void changeMembership(profile.npi, () => removeNetworkMember(profile.npi, perspective))}
      />)}{results.length === 0 && response?.directory_status !== 'unavailable' && response?.directory_status !== 'invalid_query' && <div className="empty-state"><NetworkGlyph /><h2>No physicians found</h2><p>Try fewer terms or search by a city, state, or specialty.</p></div>}{hiddenResults > 0 && <button className="text-button results-expand" onClick={() => setShowAllResults(true)}>Show {hiddenResults} more result{hiddenResults === 1 ? '' : 's'} →</button>}</div>}
    </div>
  </div>
}

/** Network → Colleagues content for every claimed physician (physician UX
 * consistency pass: Chen and Iain previously had their own feed-derived
 * forks). A hero, suggestions, a ranked "Most connected" top 5, and an
 * inline-expandable full list -- identity changes the data (roster,
 * suggestions, routes), never the structure. */
export function MyNetworkTab({ navigate, perspective = 'lucy' }: { navigate: Navigate; perspective?: DemoPhysicianPerspective }) {
  const [network, setNetwork] = useState<AgentNetwork | null>(null)
  const [networkError, setNetworkError] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [query, setQuery] = useState('')

  const loadNetwork = () => getAgentNetwork(perspective).then(setNetwork).catch((loadError: Error) => setNetworkError(loadError.message))
  useEffect(() => { void loadNetwork() }, [])

  const ranked = network ? rankedNetworkList(network) : []
  const memberNpis = new Set([
    ...(network?.nodes.filter((node) => node.in_network).map((node) => node.npi) || []),
    ...(network?.members.map((member) => member.npi) || []),
  ])
  const needle = query.trim().toLowerCase()
  const shown = ranked.filter((member) => !needle || [member.name, member.specialty, member.location ?? ''].some((value) => (value ?? '').toLowerCase().includes(needle)))
  // Colleagues grouped by specialty (alphabetical), each row with its provenance and Lamina status.
  const groups = [...shown.reduce((map, member) => map.set(member.specialty || 'Specialty not listed', [...(map.get(member.specialty || 'Specialty not listed') ?? []), member]), new Map<string, typeof ranked>())]
    .sort(([a], [b]) => a.localeCompare(b))

  return <div className="my-network-tab network-directory">
    <section className="network-toolbar demo-network-toolbar" aria-label="Find or add a colleague">
      <label className="network-search"><span>Find a colleague</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, specialty or location" /></label>
      <div className="network-add"><span className="network-add-label">Someone you already work with?</span>
        <button className="button-primary" onClick={() => setAddOpen(true)}>Add a colleague</button></div>
    </section>
    <div className="network-directory-layout">
      <div className="network-directory-main">
        {networkError && <div className="error-banner" role="alert">Network relationships unavailable: {networkError}</div>}
        {!network && !networkError && <div className="directory-loading"><NetworkGlyph active /><p>Loading your physician relationships…</p></div>}
        {network && !ranked.length && <div className="network-empty">
          <h2>No colleagues yet</h2>
          <p>Your network grows as you consult physician agents and add colleagues you already work with.</p>
        </div>}
        {ranked.length > 0 && shown.length === 0 && <p className="agent-empty-note">No colleague matches “{query}”.</p>}
        {groups.map(([specialty, members]) => <section key={specialty} className="network-specialty" aria-label={specialty}>
          <h2 className="network-specialty-heading">{specialty} <span>{members.length}</span></h2>
          <div className="lam-list">{members.map((member) => <ConnectionRow key={member.npi} member={member} navigate={navigate} perspective={perspective} />)}</div>
        </section>)}
        {ranked.length > 0 && <p className="network-roster-note">{ranked.length} physician{ranked.length === 1 ? '' : 's'} in your network. Synthetic demo physicians.</p>}
      </div>
      <aside className="network-directory-rail">
        <ActiveNetworkRail navigate={navigate} perspective={perspective} />
      </aside>
    </div>
    {addOpen && <AddColleagueModal navigate={navigate} perspective={perspective} onClose={() => setAddOpen(false)} memberNpis={memberNpis} onChanged={loadNetwork} />}
  </div>
}

/** The ONE Network page (physician UX consistency pass, Part B) -- Lucy,
 * Chen, and Iain previously each had their own copy. Run 5: a single colleague
 * directory with no tabs; the legacy /updates aliases land here too. */
export function PhysicianNetworkPage({ navigate, perspective }: { navigate: Navigate; params?: URLSearchParams; perspective: DemoPhysicianPerspective }) {
  // Run 5: one colleague directory; the Feed tab and the "Grow your network" hero were removed.
  return <main className="page-shell physician-directory-page">
    <header className="network-directory-header"><p className="eyebrow">Network</p><h1>Colleagues</h1>
      <p className="page-intro">The physicians you work with across Lamina, by specialty, with how you know them and whether their agent is on Lamina.</p></header>
    <MyNetworkTab navigate={navigate} perspective={perspective} />
  </main>
}

/** UX polish pass, Part A/B: an unclaimed external-directory physician with
 * no real Lamina/NPI record at all (Dr. Okafor) -- just a name/specialty,
 * never a fabricated richer identity. Shares the SAME PhysicianProfilePage
 * shell/architecture as a real claimable NPI identity (Dr. Okonkwo), just a
 * different, much more restrained state (Part B: "one shared physician-
 * profile architecture with state-driven differences", never a one-off
 * modal per directory physician). */
export type DirectoryOnlyProfile = { physicianId: string; name: string; specialty: string }

/**
 * A read-only Physician Network context view. Claiming, verification and
 * activation all happen in the one canonical identity flow at /claim — see
 * Claim.tsx. This page only links into it (§31/§32: one claim experience,
 * never a second one built inside Physician Network).
 */
export function PhysicianProfilePage({ npi, directoryProfile, navigate, perspective = 'lucy' }: { npi?: string; directoryProfile?: DirectoryOnlyProfile; navigate: Navigate; perspective?: DemoPhysicianPerspective }) {
  const [profile, setProfile] = useState<PhysicianNetworkProfile | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { if (npi) getProvider(npi).then(setProfile).catch((loadError: Error) => setError(loadError.message)) }, [npi])
  const relationship = useNetworkRelationship(profile?.npi ?? null, perspective)

  if (directoryProfile) {
    const name = physicianDisplayName(directoryProfile.name)
    const initials = name.replace(/Dr\.\s*/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('')
    return <main className="page-shell physician-profile-page">
      <button className="text-button back-link" onClick={() => navigate(networkBasePath(perspective))}>← Network</button>
      <section className="provider-profile-hero">
        <div className="profile-identity"><span className="directory-avatar large">{initials}</span><div><p className="eyebrow">Directory physician</p><h1>{name}</h1><p>{directoryProfile.specialty}</p></div></div>
        {/* Reuses the existing "reserved" status language verbatim (see
         * statusCopy.reserved below) -- the same honest, physician-facing
         * phrase, never internal lifecycle jargon. */}
        <div className="profile-hero-status"><span className="agent-status-badge reserved"><i />Not yet on Lamina</span></div>
      </section>
      <div className="profile-facts"><div><span>Practice location</span><strong>Not listed</strong></div><div><span>Organisation</span><strong>Not listed in directory</strong></div><div><span>Source</span><strong>External physician directory</strong></div></div>
      <div className="profile-provenance"><strong>Not yet on Lamina</strong><p>A directory identity exists, but this physician has not claimed or trained a Lamina representation.</p></div>
      {/* Part A: deliberately does NOT invent case interests, e-consult
       * policy, live availability, historical practice evidence, or
       * referral requirements -- only the three facts that are genuinely
       * known to be unknown. */}
      <section className="directory-information-card">
        <p className="section-label">Directory information</p>
        <p>Practice information is based on available external directory data and has not been physician-confirmed in Lamina.</p>
        <dl className="route-fact-list">
          <div><dt>Availability</dt><dd>Unverified</dd></div>
          <div><dt>E-consult</dt><dd>Unknown</dd></div>
          <div><dt>Practice preferences</dt><dd>Not yet confirmed</dd></div>
        </dl>
      </section>
    </main>
  }

  if (!profile) return <main className="page-shell physician-profile-page"><button className="text-button back-link" onClick={() => navigate(networkBasePath(perspective))}>← Network</button>{error ? <div className="error-banner">{error}</div> : <div className="directory-loading"><NetworkGlyph active /><p>Opening physician profile…</p></div>}</main>

  const synthetic = profile.source === 'SYNTHETIC'
  const copy = statusCopy[profile.agent.status]
  const name = physicianDisplayName(profile.display_name)
  const claimPath = `/claim/provider/${encodeURIComponent(profile.npi)}`
  return <main className="page-shell physician-profile-page">
    <button className="text-button back-link" onClick={() => navigate(networkBasePath(perspective))}>← Network</button>
    <section className="provider-profile-hero"><div className="profile-identity"><span className="directory-avatar large">{name.replace(/Dr\.\s*/i, '').split(/[\s,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('')}</span><div><p className="eyebrow">{synthetic ? 'Controlled synthetic physician' : 'NPPES physician profile'}</p><h1>{name}</h1><p>{profile.specialty}</p></div></div><div className="profile-hero-status"><StatusBadge status={profile.agent.status} /><NetworkRelationshipAction npi={profile.npi} relationship={relationship} /></div></section>
    <div className="profile-facts"><div><span>Practice location</span><strong>{profile.city || 'Not listed'}{profile.state ? `, ${profile.state}` : ''}</strong></div><div><span>Organisation</span><strong>{profile.organization || 'Not listed in directory'}</strong></div><div><span>NPI</span><strong>{profile.npi}</strong></div>{profile.phone && <div><span>Practice phone</span><strong>{profile.phone}</strong></div>}</div>
    <div className={`profile-provenance ${synthetic ? 'synthetic' : ''}`}><strong>{synthetic ? 'Synthetic demo profile' : 'Public directory record'}</strong><p>{profile.directory_disclaimer}</p></div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {ENGAGEMENT_PERSONA_BY_NPI[profile.npi] && <section className="professional-profile-link-card"><div><p className="eyebrow">Professional identity</p><h2>How their agent represents their practice</h2></div><button className="button-secondary" onClick={() => navigate(networkProfilePath(perspective, ENGAGEMENT_PERSONA_BY_NPI[profile.npi]))}>View professional profile →</button></section>}

    <section className="agent-activation-card"><header><div><h2>{copy.label}</h2><p>{copy.detail}</p></div><NetworkGlyph active={profile.agent.status === 'active'} /></header>
      {profile.agent.status === 'reserved' && profile.claimable
        ? <button className="button-primary" onClick={() => navigate(claimPath)}>Claim this identity <span>→</span></button>
        : <button className="button-secondary" onClick={() => navigate(claimPath)}>{profile.claimed_by_me ? 'Manage your claim' : 'View claim status'} <span>→</span></button>}
    </section>
    <section className="consult-boundary-card"><div><p className="eyebrow">Clinical network boundary</p><h2>{profile.consult_eligible ? 'Controlled consult identity' : 'Not eligible for Consult Network'}</h2><p>{profile.consult_eligible ? 'This synthetic physician’s richer practice footprint is already used in the Jordan Lee demo.' : 'National NPPES records are directory identities only and are not candidates for clinical recommendation.'}</p></div></section>
  </main>
}
