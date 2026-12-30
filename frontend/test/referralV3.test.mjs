/* Referral page v3, Activity v3 and the small fixes (design_references/referral_v3_mockups). Synthetic data only. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EARLIER_PAGE, earlierPage } from '../src/quiet/activity.ts'
import { referralHref, reviewTarget } from '../src/quiet/agentView.ts'
import { currentSection, documentLine, headerLine, packetNote, REFERRAL_SECTIONS } from '../src/quiet/referralView.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const quiet = (name) => read(`../src/quiet/${name}`)
const referralPath = (id) => `/me/referrals/${encodeURIComponent(id)}`

// ------------------------------------------------------------------ On this page

test('On this page: a dot on the section being read, moving as the page scrolls', () => {
  assert.deepEqual(REFERRAL_SECTIONS.map((section) => section.label), ['Reason', 'Clinical summary', 'Checklist', 'Requests', 'Documents', 'Contacts', 'History'])
  const at = (...tops) => REFERRAL_SECTIONS.map((section, index) => ({ id: section.id, top: tops[index] }))
  assert.equal(currentSection(at(0, 400, 800, 1200, 1600, 2000, 2400), 120, false), 'ref-reason', 'at the top: Reason')
  assert.equal(currentSection(at(-500, -100, 300, 700, 1100, 1500, 1900), 120, false), 'ref-clinical', 'scrolled into the clinical summary')
  assert.equal(currentSection(at(-900, -500, 110, 500, 900, 1300, 1700), 120, false), 'ref-checklist', 'a heading within the offset counts as read')
  assert.equal(currentSection(at(-3000, -2600, -2200, -1800, -1400, 200, 500), 120, true), 'ref-history', 'at the bottom: the last section, even if short')
  assert.equal(currentSection([], 120, false), null)
  const page = quiet('ReferralPage.tsx')
  assert.match(page, /aria-current=\{current === section\.id \? 'true' : undefined\}/, 'the current link is marked for assistive tech')
  assert.match(page, /<div className="qs-label ref-onpage-label">On this page<\/div>/, 'a Label heading, Small links (board 46)')
  assert.match(page, /scroller\.addEventListener\('scroll', onScroll, \{ passive: true \}\)/, 'updated as you scroll')
  assert.doesNotMatch(page, /<nav className="ref-onpage"[^>]*>\s*\{SECTIONS/, 'no top tab row')
  const css = quiet('referral.css')
  // Referral follow-ups: "On this page" sits in the left column's ONE sticky block (top 24 px), under "← Patients" and the name.
  assert.match(css, /\.ref-quiet \.ref-rail-block \{ position: sticky; top: 24px; \}/)
  assert.match(page, /<div className="ref-rail-block">\s*\{back\}\s*<p className=\{`ref-rail-name[^]*?<OnThisPage \/>/)
  assert.match(css, /\.ref-quiet \.ref-onpage a\.on \{ color: var\(--qs-ink\) !important; border-left-color: var\(--qs-ink\); \}/, 'the active item dark, with a 1px line on its left')
  assert.match(page, /new IntersectionObserver\(/, 'scrollspy')
  assert.match(page, /scrollIntoView\(\{ behavior: reduce \? 'auto' : 'smooth', block: 'center' \}\)/, 'a click centres the section')
})

// ------------------------------------------------------------------ header, reason, documents

const detail = (extra = {}) => ({
  referral: {
    patient: { name: 'Ruth Abernathy', date_of_birth: '1952-09-09', sex: 'female' },
    sender: { name: 'Dr. Casey Placeholder', practice: 'Placeholder Family Medicine' },
    documents: [{ id: 'd1', filename: 'Referral packet', content_type: 'application/pdf', size_bytes: 40_000, uploaded_at: '2026-11-29T17:08:00Z', extraction_status: 'extracted', page_count: 4 }],
    ...extra,
  },
  history: [{ event_type: 'intake_routed', metadata: { channel: 'fax' }, created_at: '2026-11-29T17:08:00Z' }],
})

test('header: the name, then one Small line -- age · sex · born · from the referrer', () => {
  assert.equal(headerLine(detail(), '2026-12-08'), '74 · Female · Born Sep 9, 1952 · from Dr. Casey Placeholder')
  const page = quiet('ReferralPage.tsx')
  assert.match(page, /<h1 className="page-frame-title" ref=\{titleRef\}>\{patientName\(referral\.patient\.name\)\}<\/h1><\/div>\s*<p className="qs-small page-frame-sub ref-identity">\{headerLine\(detail, practiceToday\(\)\)\}<\/p>/)
  assert.match(quiet('referral.css'), /\.ref-quiet \.ref-identity \{ color: var\(--qs-grey\); \}/, 'Small, grey')
})

test('reason: the page’s one Lead, the referrer’s note only when it differs, and a facts row of chips (no panel)', () => {
  const page = quiet('ReferralPage.tsx')
  assert.match(page, /<p className="qs-lead ref-reason">\{referral\.reason\}\{tail && <> <span className="ref-agent-line">\{tail\}<\/span><\/>\}<\/p>/, 'the agent’s line: a grey tail in the same Lead')
  assert.match(page, /\{note && <p className="qs-body ref-quote">Referrer’s note: \{note\}<\/p>\}/, 'no quotes, no italics, no page note')
  assert.equal((page.match(/qs-lead/g) ?? []).length, 1, 'one Lead on the page')
  assert.match(page, /<dl className="ref-facts">/)
  const css = quiet('referral.css')
  assert.doesNotMatch(css, /ref-panel/, 'no soft panel around the facts')
  assert.match(css, /\.ref-quiet \.ref-chip \{[^}]*height: 24px;[^}]*border-radius: 999px;/)
})

test('the three tables (Clinical summary, Contacts, History) share one 130 px label column', () => {
  assert.equal(packetNote(detail()), 'From the referral packet, 4 pages.')
  assert.equal(packetNote(detail({ documents: [] })), 'From the referral packet.')
  const css = quiet('referral.css')
  assert.match(css, /\.ref-quiet \.ref-table-row \{ display: grid; grid-template-columns: 130px minmax\(0, 1fr\); column-gap: 14px;/)
  const page = quiet('ReferralPage.tsx')
  for (const id of ['ref-clinical', 'ref-contacts', 'ref-history']) assert.match(page, new RegExp(`<Section id="${id}"[\\s\\S]*?<dl className="ref-table`), id)
})

test('section subtitles moved behind a "?" with an accessible label', () => {
  const page = quiet('ReferralPage.tsx')
  assert.doesNotMatch(page, /sub=\{?["`]/, 'no subtitles under section headings')
  assert.doesNotMatch(page, /<p className="ref-sub">\{sub\}<\/p>/)
  // Board 46: the Clinical summary's "not a chart" note and the Checklist's rule note sit behind a "?"; the other sections carry their action instead.
  for (const help of ['help={CLINICAL_HELP}', 'help={help}', 'const help = `What ${reader.physician']) assert.ok(page.includes(help), help)
  const tip = quiet('parts.tsx')
  assert.match(tip, /aria-label=\{label \?\? text\}/, 'the help is the button’s accessible name')
  assert.match(tip, /onMouseEnter=\{\(\) => setOpen\(true\)\}/, 'hover')
  assert.match(tip, /onClick=\{\(\) => \{ setPinned\(!pinned\); setOpen\(!pinned\) \}\}/, 'tap')
  assert.match(tip, /role="tooltip"/)
})

test('documents: one row each -- name, pages · how it came · date, View -- opening the packet pop-up (no card, no icon)', () => {
  assert.match(documentLine(detail().referral.documents[0], detail()), /^4 pages · faxed Nov 29(, 2026)?$/)
  assert.match(documentLine({ ...detail().referral.documents[0], page_count: null, extraction_status: 'unsupported' }, { ...detail(), history: [] }), /^39 KB · uploaded .* · not read automatically$/)
  const page = quiet('ReferralPage.tsx')
  assert.match(page, /<button type="button" className="ref-doc-row" onClick=\{\(\) => onOpen\(\{ documentId: document\.id \}\)\}/)
  assert.doesNotMatch(page, /ref-doc-icon/)
  assert.match(page, /<span className="qs-small ref-doc-view">View<\/span>/)
})

// ------------------------------------------------------------------ the packet pop-up

test('View packet opens inside Lamina at a fact’s page, with its source line highlighted', () => {
  const viewer = quiet('PacketViewer.tsx')
  assert.match(viewer, /getDocumentPages\(documentId\)/, 'the extracted pages from the API, not a blob URL')
  assert.doesNotMatch(viewer, /createObjectURL|window\.open/)
  assert.match(viewer, /const \[page, setPage\] = useState\(Math\.max\(1, target\.page \?\? 1\)\)/, 'starts on the fact’s page')
  assert.match(viewer, /role="tablist" aria-label="Pages"/)
  assert.match(viewer, /role="tab" id=\{`packet-tab-\$\{number\}`\}\s*aria-selected=\{number === page\}/)
  assert.match(viewer, /const on = highlight && highlight\.page === page && highlight\.line === index/, 'the fact’s own line is highlighted')
  assert.match(viewer, /Highlighted: the line behind “\{target\.fact\}” in the clinical summary\./)
  assert.match(viewer, /marked\.current\?\.scrollIntoView\(\{ block: 'center' \}\)/, 'the highlighted line is scrolled into view')
  assert.match(viewer, /Lamina couldn’t read this document’s text/, 'an unreadable scan says so and offers the original')
  assert.match(quiet('referral.css'), /\.packet-line\.on \{[^}]*background: #f6ebdd; \}/)
  const api = read('../src/pilotApi.ts')
  assert.match(api, /export const getDocumentPages = \(documentId: string\) => apiRequest<DocumentPages>\(`\/api\/me\/practice\/documents\/\$\{encodeURIComponent\(documentId\)\}\/pages`\)/)
  assert.match(api, /text: string; page: number; line\?: number; document_id: string/)
})

// ------------------------------------------------------------------ Correct it

test('"Settle" is "Correct it" everywhere', () => {
  const sources = ['NextStep.tsx', 'referralView.ts', 'ReferralPage.tsx', 'HomePage.tsx', 'homeList.ts', 'needs.ts'].map(quiet).join('\n')
  assert.doesNotMatch(sources, /'Settle|"Settle|>Settle|Settle the|Settle \$|can settle|to settle/)
  assert.match(quiet('NextStep.tsx'), /'Correct it' : 'See both'/)
})

// ------------------------------------------------------------------ Home names

test('Home: a patient’s name opens their referral page (boards 44-45: the row, its name and its action all open the item)', () => {
  const item = { kind: 'ready_for_review', referral_id: 'r 1', path: '/me/referrals/r%201' }
  assert.equal(referralHref(item, referralPath), '/me/referrals/r%201')
  assert.equal(referralHref({ kind: 'intake_waiting', referral_id: null, path: '/me/intake' }, referralPath), null, 'not about a referral: plain text')
  assert.equal(reviewTarget(item), 'r 1')
  const parts = quiet('homeParts.tsx')
  assert.match(parts, /export const rowHref = \(item: HomeItem\) => item\.referral_id \? pilotPaths\.referral\(item\.referral_id\) : item\.path/)
  assert.match(parts, /<a className="home-row-link" href=\{href\} onClick=\{\(event\) => \{ event\.preventDefault\(\); event\.stopPropagation\(\); onOpen\(row\) \}\}>\{row\.name\}<\/a>/)
  const home = quiet('HomePage.tsx')
  assert.match(home, /<a key=\{item\.key \?\? item\.title\} className="home-chip" href=\{rowHref\(item\)\}/, 'the narrative sentence: names are chips that open the patient')
  assert.match(home, /else navigate\(row\.item\.path\)/, 'Review opens the referral page')
})

// ------------------------------------------------------------------ Activity

test('Activity: every list ten at a time, then "Show next 10"; never all at once by default', () => {
  const rows = Array.from({ length: 84 }, (_, index) => index)
  assert.equal(EARLIER_PAGE, 10)
  assert.deepEqual(earlierPage(rows, EARLIER_PAGE), { rows: rows.slice(0, 10), more: 10, total: 84 })
  assert.deepEqual(earlierPage(rows, 80).more, 4, 'the last page says how many are left')
  assert.deepEqual(earlierPage(rows, 84).more, 0)
  assert.deepEqual(earlierPage(rows.slice(0, 7), EARLIER_PAGE), { rows: rows.slice(0, 7), more: 0, total: 7 })
  const page = quiet('ActivityPage.tsx')
  assert.match(page, /const \[shown, setShown\] = useState\(ACTIVITY_PAGE\)/, 'ten by default')
  assert.match(page, /const \[todayShown, setTodayShown\] = useState\(ACTIVITY_PAGE\)/, 'today too')
  assert.match(page, />Show next \{page\.more\}<\/button>/)
  assert.match(page, />Show next \{today\.more\}<\/button>/)
  assert.doesNotMatch(page, /Show all/)
  // "EARLIER THIS WEEK · 40": a Label with the count.
  assert.match(page, /<h2 id="activity-earlier" className="qs-label">\{weekOnly \? 'Earlier this week' : 'Earlier'\} · <span className="activity-count">\{earlier\.length\}<\/span><\/h2>/)
})

test('Activity: no footnote paragraph or footer links; the footnote is behind the "?" beside the title', () => {
  const page = quiet('ActivityPage.tsx')
  assert.doesNotMatch(page, /calm-footer|calm-footer-links|Test your agent|What it’s allowed to do/)
  assert.match(page, /<PageFrame label="Activity" className="calm-activity" title="Activity" headClass="calm-title-row" aside=\{<HelpTip text=\{ACTIVITY_HELP\} \/>\}/)
  assert.match(page, /a draft is “Prepared · not sent” until someone sends it, and a reply is “Received” until someone checks it\. Bookings and orders live in your own systems\./)
})
