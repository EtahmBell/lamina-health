import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNewestAnswer } from './newestAnswer.ts'
import { ApiError } from './api.ts'
import { addColleague, getNetwork, removeColleague, type NetworkColleague, type NetworkView, type PilotStatus } from './pilotApi.ts'
import { pilotErrorCopy, pilotPaths } from './pilotState.ts'
import { useOnPilotDataChange } from './pilotSync.ts'
import { arrangeColleagues, colleagueName, COLLEAGUES_PAGE, pageColleagues, referralCount, referralWords, type NetworkSort } from './quiet/agentView.ts'
import { Dialog, DialogHead } from './quiet/Dialog.tsx'
import { PageFrame } from './quiet/PageFrame.tsx'
import { HelpTip } from './quiet/parts.tsx'
import { dateLabel } from './quiet/dates.ts'

type Navigate = (path: string) => void
const errorText = (err: unknown, fallback: string) =>
  pilotErrorCopy(err instanceof ApiError ? err.code : null, err instanceof Error ? err.message : fallback)

const LAMINA_STATUS: Record<NetworkColleague['lamina']['status'], string> = {
  public_page: 'Has a Lamina page', none: 'No Lamina page', unknown: 'Lamina status unknown',
}
const SORTS: Array<[NetworkSort, string]> = [['specialty', 'By specialty'], ['referrals', 'Most referrals'], ['name', 'A–Z']]
const ABOUT = 'Colleagues you added by NPI from the national registry (NPPES), and clinicians who referred patients to you (added automatically, with how many they sent). Lamina never contacts, connects, suggests or posts on anyone’s behalf.'

/**
 * Colleagues (the Network page), in the quiet style (docs/QUIET_STYLE.md): the shared page frame, one
 * Small line (the rest behind "?"), the search field with the sort as tabs, and one white panel of rows --
 * a reference list. By specialty the panel carries a Label per specialty; Most referrals and A–Z are one
 * list. Each row: the name (with its demo marker in Small grey), specialty or place and Lamina status in
 * Small, the referrals it sent on the right. A row opens where the relationship comes from (and "Ask their
 * agent" when their practice has a published Lamina page). Ten rows, then "Show next 10". "+ Add by NPI"
 * opens a small pop-up; adding records the relationship and never contacts anyone.
 */
export function NetworkPage({ status, navigate }: { status: PilotStatus; navigate: Navigate }) {
  const physician = status.role === 'physician'
  const [view, setView] = useState<NetworkView | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<NetworkSort>('specialty')
  const [shown, setShown] = useState(COLLEAGUES_PAGE)
  const [adding, setAdding] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const findId = useId()
  // The newest read or write result is applied (an add/remove also triggers a data-change reload).
  const networkRead = useNewestAnswer()
  const show = (next: NetworkView) => networkRead.show(() => { setView(next); setError('') })
  const load = () => networkRead.read('network', getNetwork, (next) => { setView(next); setError('') },
    (err) => setError(errorText(err, 'Could not load your colleagues')))
  useEffect(load, [])
  useOnPilotDataChange(load)
  useEffect(() => { setShown(COLLEAGUES_PAGE) }, [query, sort])

  const remove = async (colleague: NetworkColleague) => {
    if (!colleague.id) return
    setBusyId(colleague.id)
    try { show(await removeColleague(colleague.id)) } catch (err) { setError(errorText(err, 'Could not remove that colleague.')) } finally { setBusyId(null) }
  }
  const groups = useMemo(() => arrangeColleagues(view, query, sort), [view, query, sort])
  const page = pageColleagues(groups, shown)
  const total = groups.reduce((sum, group) => sum + group.colleagues.length, 0)

  return <PageFrame label="Colleagues" className="colleagues-quiet" title="Colleagues"
    sub={<p className="qs-small page-frame-sub colleagues-sub">Physicians you work with. Lamina never contacts anyone for you. <HelpTip text={ABOUT} label="About colleagues" /></p>}>
    <div className="colleagues-tools">
      <div className="qs-search colleagues-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
        <label htmlFor={findId} className="sr-only">Find a colleague</label>
        <input id={findId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a colleague by name or specialty" autoComplete="off" />
      </div>
      <div className="qs-tabs colleagues-sort" role="group" aria-label="Sort colleagues">
        {SORTS.map(([key, label]) => <button key={key} type="button" className="qs-tab" aria-pressed={sort === key} onClick={() => setSort(key)}>{label}</button>)}
      </div>
    </div>

    <section className="qs-section colleagues-list" aria-labelledby="colleagues-list-label">
      <div className="qs-head"><h2 id="colleagues-list-label" className="qs-label">Your colleagues{view ? ` · ${view.count}` : ''}</h2>
        <button type="button" className="qs-link plain colleagues-add-link" onClick={() => setAdding(true)}>+ Add by NPI</button></div>
      {error && <p className="qs-small qs-error" role="alert">{error}</p>}
      {!view && !error && <p className="qs-small colleagues-state" role="status">Loading your colleagues…</p>}
      {view && view.count === 0 && <p className="qs-small colleagues-state">No colleagues yet. Add one by NPI; clinicians who send referrals to your practice also appear here, with how many they sent.</p>}
      {view && view.count > 0 && total === 0 && <p className="qs-small colleagues-state">No colleague matches “{query}”.</p>}
      {total > 0 && <ul className="qs-list-panel colleagues-rows" aria-label={sort === 'specialty' ? 'Colleagues by specialty' : sort === 'referrals' ? 'Most referrals first' : 'A to Z'}>
        {page.groups.flatMap((group) => {
          const full = groups.find((item) => item.title === group.title)?.colleagues.length ?? group.colleagues.length
          const rows = group.colleagues.map((colleague) => <ColleagueRow key={colleague.id ?? `ref-${colleague.name}`} colleague={colleague} sort={sort}
            open={open === (colleague.id ?? `ref-${colleague.name}`)} onToggle={(key) => setOpen(open === key ? null : key)}
            busy={busyId === colleague.id} onRemove={() => void remove(colleague)} navigate={navigate} />)
          return group.title ? [<li key={`group-${group.title}`} className="colleagues-group"><h3 className="qs-label">{group.title} · {full}</h3></li>, ...rows] : rows
        })}
      </ul>}
      {page.more > 0 && <button type="button" className="qs-more" onClick={() => setShown((n) => n + COLLEAGUES_PAGE)}>Show next {page.more}</button>}
    </section>

    <p className="qs-small colleagues-foot">Offices reach you through your public agent.{physician && <>{' '}<a className="qs-link" href={`${pilotPaths.agent}?tab=public`}
      onClick={(event) => { event.preventDefault(); navigate(`${pilotPaths.agent}?tab=public`) }}>Your public agent</a></>}</p>

    {adding && <AddColleague onClose={() => setAdding(false)} onAdded={(next) => { show(next); setAdding(false) }} />}
  </PageFrame>
}

function ColleagueRow({ colleague, sort, open, onToggle, busy, onRemove, navigate }: {
  colleague: NetworkColleague; sort: NetworkSort; open: boolean; onToggle: (key: string) => void; busy: boolean; onRemove: () => void; navigate: Navigate
}) {
  const key = colleague.id ?? `ref-${colleague.name}`
  const { name, marker } = colleagueName(colleague.name)
  const where = [sort === 'specialty' ? null : colleague.specialty, colleague.location].filter(Boolean).join(' · ')
  const count = referralWords(referralCount(colleague))
  return <li className="colleagues-colleague">
    <button type="button" className="qs-row colleagues-row" aria-expanded={open} onClick={() => onToggle(key)}>
      <span className="qs-row-text">
        <span className="qs-row-title colleagues-name">{name}{marker && <span className="qs-small colleagues-marker">{marker}</span>}</span>
        <span className="qs-row-sub colleagues-detail-line">{[where, LAMINA_STATUS[colleague.lamina.status]].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="qs-row-meta colleagues-count" title={colleague.last_referral_at ? `Most recent ${dateLabel(colleague.last_referral_at)}` : undefined}>{count}</span>
    </button>
    {open && <div className="colleagues-detail">
      {colleague.provenance.map((line) => <p key={line} className="qs-small">{line}</p>)}
      <p className="colleagues-detail-actions">
        {colleague.lamina.status === 'public_page' && colleague.lamina.slug
          && <button type="button" className="qs-button" onClick={() => navigate(`/p/${colleague.lamina.slug}`)} aria-label={`Ask ${colleague.name}’s agent`}>Ask their agent</button>}
        {colleague.removable && <button type="button" className="qs-link" disabled={busy} onClick={onRemove} aria-label={`Remove ${colleague.name}`}>Remove from your colleagues</button>}
      </p>
    </div>}
  </li>
}

/** "+ Add by NPI": the NPI, Add, and one line on where the details come from. The API is unchanged. */
function AddColleague({ onClose, onAdded }: { onClose: () => void; onAdded: (view: NetworkView) => void }) {
  const [npi, setNpi] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  // The dialog focuses its first control (Close); the NPI field is what you came for.
  useEffect(() => { const frame = requestAnimationFrame(() => field.current?.focus()); return () => cancelAnimationFrame(frame) }, [])
  const add = async (event: FormEvent) => {
    event.preventDefault()
    const digits = npi.replace(/\D/g, '')
    if (digits.length !== 10) { setError('Enter the colleague’s 10-digit NPI.'); return }
    setBusy(true); setError('')
    try { onAdded(await addColleague(digits)) } catch (err) { setError(errorText(err, 'Could not add that colleague.')) } finally { setBusy(false) }
  }
  return <Dialog label="Add a colleague" onClose={onClose}>
    <DialogHead title="Add a colleague" onClose={onClose} />
    <form className="colleagues-add" onSubmit={(event) => void add(event)} noValidate>
      <div className="colleagues-add-row">
        <div className="qs-search colleagues-npi">
          <label htmlFor="colleagues-npi" className="sr-only">Add a colleague by NPI</label>
          <input ref={field} id="colleagues-npi" inputMode="numeric" value={npi} onChange={(event) => setNpi(event.target.value)} placeholder="10-digit NPI" maxLength={14}
            aria-describedby="colleagues-add-note" aria-invalid={error ? true : undefined} />
        </div>
        <button className="qs-button primary" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
      {error && <p className="qs-small qs-error" role="alert">{error}</p>}
      <p className="qs-small colleagues-add-note" id="colleagues-add-note">Name, specialty and location come from the NPPES registry. Adding doesn’t contact them.</p>
    </form>
  </Dialog>
}
