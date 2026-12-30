/**
 * Your agent and menu (branch ux-agent, design_references/agent_mockups): the right-hand Next step
 * card in every place, the five-item menu and the one Settings pop-up, Your
 * agent's four tabs on one type scale, Rules with "More specific", Capabilities, the Public agent,
 * Network, and the part-F cleanups. Synthetic data only.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { arrangeColleagues, differenceText, dotsLabel, groupLabel, inSentence, learningSentence, learningSummary, matchLine, orderByRefines, shortQuestion, referralWords, reviewTarget, sentenceCase, settingsSectionFrom } from '../src/quiet/agentView.ts'
import { matchesFilter } from '../src/quiet/activity.ts'
import { AGENT_TABS, resolveAgentTab, resolvePilotRoute, shortDoctor, withShortDoctor } from '../src/pilotState.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const shell = read('../src/quiet/QuietShell.tsx')
const pilot = read('../src/Pilot.tsx')
const home = read('../src/quiet/HomePage.tsx')
const homeParts = read('../src/quiet/homeParts.tsx')
const kit = read('../src/quiet/NextStep.tsx')
const pages = read('../src/quiet/AgentPages.tsx')
const settings = read('../src/quiet/Settings.tsx')
const agentCss = read('../src/quiet/agent.css')

test('Home: Review on a referral row opens the referral page (boards 44-45: no pop-up over Home)', () => {
  assert.equal(reviewTarget({ referral_id: 'r1', path: '/me/referrals/r1' }), 'r1')
  assert.equal(reviewTarget({ referral_id: 'r1', path: '/me/patients/p1' }), null, 'a duplicate check opens the patient record')
  assert.equal(reviewTarget({ referral_id: null, path: '/me/intake' }), null)
  assert.match(home, /else navigate\(row\.item\.path\)/)
  assert.doesNotMatch(home, /ReviewPopup|kind: 'review'/)
})

test('chat open: the card moves to a tray above the input (one line collapsed, the same card expanded)', () => {
  const tray = kit.slice(kit.indexOf('export function NextStepTray'), kit.indexOf('export type DialogKind'))
  assert.match(tray, /aria-expanded=\{open\}/)
  assert.match(tray, /<strong>Next step<\/strong>\{open \? '' : ` · \$\{model\.question\}`\}/, 'the question once: on the line when collapsed, in the card when open')
  assert.match(tray, /\{open \? 'Hide ▾' : 'Show ▴'\}/)
})

test('staff: the full doctor name once, then the short one', () => {
  assert.equal(shortDoctor('Dr. Avery Testwell'), 'Dr. Testwell')
  assert.equal(shortDoctor('Dr. Avery Testwell (E2E)'), 'Dr. Testwell', 'test markers are never the family name')
  assert.equal(shortDoctor(null), 'the physician')
  assert.equal(shortDoctor('Avery Testwell'), 'Avery Testwell', 'only a "Dr." name is shortened')
  assert.equal(withShortDoctor('Ready for Dr. Avery Testwell’s decision', 'Dr. Avery Testwell'), 'Ready for Dr. Testwell’s decision')
  assert.match(kit, /const doctor = physician \? physicianLabel\(fullName\) : shortDoctor\(fullName\)/)
  assert.match(homeParts, /doctor: physician \? doctor : shortDoctor\(status\.physician_name\)/, 'Home’s rows: the short name for staff')
})

test('Home: "Also waiting" is one line counting only the rows not shown; each count filters the list', () => {
  assert.match(home, /const also = alsoWaiting\(visible\.hidden, voice\)/)
  assert.match(home, /onClick=\{\(\) => filterTo\(part\.category\)\}>\{part\.text\}<\/button>/)
})

test('the account menu holds Your agent, Network, Settings, the name · practice, Sign out', () => {
  const menu = shell.slice(shell.indexOf('const menu:'), shell.indexOf(']\n', shell.indexOf('const menu:')))
  assert.deepEqual([...menu.matchAll(/label: (?:physician \? )?'([^']+)'/g)].map((match) => match[1]), ['Your agent', 'Network', 'Settings', 'Sign out'])
  assert.doesNotMatch(menu, /metrics|intake|Profile & practice/i)
})

test('Settings is one pop-up (You · Practice · Team · Sign-in and security); old routes open it', () => {
  assert.match(settings, /\{ id: 'you', label: 'You' \}, \{ id: 'practice', label: 'Practice' \}, \{ id: 'team', label: 'Team' \}, \{ id: 'security', label: 'Sign-in and security' \}/)
  assert.equal(settingsSectionFrom('#team'), 'team')
  assert.equal(settingsSectionFrom('#security'), 'security')
  assert.equal(settingsSectionFrom(''), 'practice')
  assert.deepEqual(resolvePilotRoute('/me/practice'), { kind: 'practice' })
  assert.match(pilot, /case 'practice': return <SettingsRedirect navigate=\{navigate\} \/>/)
  assert.match(pilot, /navigate\(`\$\{pilotPaths\.home\}\?settings=\$\{settingsSectionFrom\(window\.location\.hash \|\| initialHash\)\}`\)/)
  assert.match(read('../src/main.tsx'), /^import '\.\/initialHash\.ts'/, 'the hash is read before the sign-in client can clear it')
  assert.match(shell, /new URLSearchParams\(window\.location\.search\)\.get\('settings'\)/)
  // Practice: name, time zone, referral fax, location(s); the fax is the practice's intake address (admins add it).
  for (const label of ['Practice name', 'Time zone', 'Referral fax number', 'Location (address)']) assert.ok(settings.includes(label), label)
  assert.match(settings, /addIntakeAddress\('fax', fax\.trim\(\)\)/)
})

test('pilot metrics: operator only, never in a practice menu', () => {
  assert.match(pilot, /case 'metrics': return gate\(null, \(status\) => status\.is_operator \? <MetricsPage navigate=\{navigate\} \/> : <NotForPractice navigate=\{navigate\} \/>\)/)
  assert.doesNotMatch(pages, /getPilotMetrics/, 'Your agent no longer reads practice metrics')
})

test('Received documents: reached from Activity’s Documents filter (and staff’s Home tasks); the route stays', () => {
  const entry = (event_type) => ({ id: '1', at: '', event_type, what: '', stage: 'Received', actor: '', by_agent: false, referral_id: null, path: null })
  assert.equal(matchesFilter(entry('intake_document_received'), 'documents'), true)
  assert.equal(matchesFilter(entry('sender_response_received'), 'documents'), false)
  assert.deepEqual(resolvePilotRoute('/me/intake'), { kind: 'intake' })
})

test('Your agent: four tabs; old tab links resolve; one type scale (tokens only)', () => {
  assert.deepEqual([...AGENT_TABS], ['overview', 'rules', 'capabilities', 'public'])
  assert.equal(resolveAgentTab('teach'), 'overview')
  assert.equal(resolveAgentTab('readiness'), 'capabilities')
  assert.deepEqual(resolvePilotRoute('/me/public'), { kind: 'public_settings' })
  assert.match(pilot, /case 'public_settings': return gate\(null, \(status\) => <AgentPage status=\{status\} navigate=\{navigate\} tab="public" \/>\)/)
  const sizes = [...agentCss.matchAll(/font-size:\s*([^;}]+)/g)].map((match) => match[1].trim())
  assert.ok(sizes.length > 20)
  for (const size of sizes) assert.match(size, /^var\(--type-(title|heading|reading|interface|small)-size\)$/, `raw font size ${size} in agent.css`)
  assert.doesNotMatch(agentCss, /font-family: (?!var\()/, 'fonts only through tokens')
})

test('Overview: teaching goes through the ask bar; a rule is proposed, never saved without confirmation', () => {
  const overview = pages.slice(pages.indexOf('function OverviewTab'), pages.indexOf('/* ================================================================== Rules */'))
  // No Teach card and no direct teaching call on Overview: "+ Teach it a rule" and "Yes, teach it" only put a draft in the bar.
  assert.doesNotMatch(overview, /teachAgent\(|agent-teach|<textarea/)
  assert.match(overview, /const teachDraft = \(text: string\) => \{ if \(!setAskDraft\(text\) && text\) askLamina\(navigate, text, 'agent', null, false\) \}/)
  assert.match(overview, /onTeach=\{\(text\) => \{ setShowWhere\(false\); teachDraft\(text\) \}\}/)
  assert.match(overview, /onClick=\{\(\) => onTeach\(group\.draft_rule\)\}>Yes, teach it<\/button>/)
  // The only request the pop-up makes is the dismissal; nothing creates or confirms a rule from it.
  const where = overview.slice(overview.indexOf('function WhereItDiffered'))
  assert.deepEqual([...where.matchAll(/await ([a-zA-Z]+)\(/g)].map((match) => match[1]), ['dismissAgentDifference'])
  // The bar takes the draft but never sends it: only the person's own submit calls onAsk.
  const bar = read('../src/quiet/AskLamina.tsx')
  assert.match(bar, /subscribeAskDraft\(\(draft\) => \{\n    if \(draft\) setText\(draft\)/)
  assert.equal([...bar.matchAll(/onAsk\(/g)].length, 1, 'onAsk only on submit')
  // The bar's placeholder on Your agent, and the proposed-rule card: Confirm rule / Edit, "Not used until you confirm."
  assert.match(pages, /useAskScope\('agent', null, physician \? 'Teach your agent a rule, or ask about it…'/)
  const conversation = read('../src/quiet/conversation.tsx')
  assert.match(conversation, /\[physician \? 'New rule' : 'Suggested rule', rule\.referral_type, rule\.section\]\.filter\(Boolean\)\.join\(' · '\)/)
  assert.match(conversation, /onClick=\{\(\) => void decide\(true\)\}>Confirm rule<\/button>/)
  assert.match(conversation, />Edit<\/button>/)
  assert.match(conversation, /Not used until you confirm\./)
})

test('How it’s learning: one Body line ("Matched your decisions on 9 of the last 14 referrals. Most differences: …"), then "See where"', () => {
  const view = (decided, matched) => ({ decided, matched, differed: decided - matched, min_to_judge: 5 })
  assert.equal(learningSentence(view(10, 8)), 'Your agent is matching you on most referrals.')
  assert.equal(learningSentence(view(10, 6)), 'Your agent is still learning.')
  assert.equal(learningSentence(view(3, 3)), 'Not enough decisions yet.')
  const groups = [{ dimension: 'priority', referral_type: 'Diabetes management', count: 2 }]
  assert.equal(learningSummary(view(10, 8), groups), '8 of your agent’s last 10 suggestions matched you · 2 differed on diabetes management priority')
  assert.equal(learningSummary(view(10, 7), [...groups, { dimension: 'visit_type', referral_type: 'Osteoporosis', count: 1 }]),
    '7 of your agent’s last 10 suggestions matched you · 3 differed, most on diabetes management priority')
  assert.equal(dotsLabel(view(10, 8)), 'Your agent’s last 10 suggestions: 8 matched your decision, 2 differed')
  assert.equal(groupLabel(groups[0]), 'Priority on diabetes management referrals · two times')
  assert.equal(differenceText('priority', 'routine', 'soon'), 'Your agent suggested routine. You chose soon.')
  assert.equal(differenceText('fit', 'strong', 'decline'), 'Your agent suggested accept. You declined.')
  assert.equal(differenceText('readiness', 'nothing missing', 'asked for more: Vitamin D'), 'Your agent said nothing was missing. You asked for Vitamin D.')
  assert.equal(matchLine(view(14, 9), [{ dimension: 'visit_type', referral_type: 'Diabetes management', count: 3 }, { dimension: 'priority', referral_type: 'Osteoporosis', count: 2 }]),
    'Matched your decisions on 9 of the last 14 referrals. Most differences: diabetes management visit type.')
  assert.equal(matchLine(view(10, 8), groups), 'Matched your decisions on 8 of the last 10 referrals. Differences: diabetes management priority.')
  assert.equal(matchLine(view(5, 5), []), 'Matched your decisions on 5 of the last 5 referrals.')
  assert.match(matchLine(view(0, 0), []), /^Nothing to compare yet/)
  // The dot strip lives inside "See where", with its label.
  assert.match(pages, /<div className="agent-dots agent-dots-dialog" role="img" aria-label=\{dotsLabel\(view\)\}>/)
  assert.match(agentCss, /\.agent-dots \.matched \{ background: var\(--q-slate\); \}/)
  assert.match(agentCss, /\.agent-dots \.differed \{ border: 2px solid var\(--q-copper\); \}/)
  assert.doesNotMatch(agentCss, /\.agent-waiting-row|\.agent-rule-card \{|\.agent-v2 \{/, 'no grey cards for lists: the old card rules are gone')
  assert.match(agentCss, /--q-soft-tint: #eef1f4/)
  // The pop-up's footnote: the window and why replaced rules stop counting.
  assert.match(pages, /Based on your last \{view\.decided\} \{view\.decided === 1 \? 'decision' : 'decisions'\}\. When you change a rule, decisions made under the old rule stop counting, so your agent isn’t judged on rules you’ve replaced\./)
})

test('sentence case is display-only: stored rule text is never rewritten', () => {
  assert.equal(sentenceCase('needs a TSH from the last 3 months. urgent if stridor.'), 'Needs a TSH from the last 3 months. Urgent if stridor.')
  assert.equal(sentenceCase('eConsult for stable nodules'), 'eConsult for stable nodules')
  assert.equal(sentenceCase('HbA1c over 9%'), 'HbA1c over 9%')
  assert.equal(sentenceCase('cm-sized nodules. mg doses'), 'cm-sized nodules. mg doses')
  assert.equal(sentenceCase('“nodules in pregnancy”'), '“Nodules in pregnancy”')
  const stored = 'needs a TSH from the last 3 months'
  sentenceCase(stored)
  assert.equal(stored, 'needs a TSH from the last 3 months')
  // The Edit pop-up shows sentence case but sends the stored text back unless the person changed it.
  assert.match(pages, /const \[text, setText\] = useState\(sentenceCase\(stored\)\)/)
  assert.match(pages, /\(text === sentenceCase\(stored\) \? stored : text\)/)
  // Shown in sentence case: Rules rows, Referrals you take, the public agent's answers.
  assert.match(pages, /\{sentenceCase\(row\.text\)\}/)
  assert.match(pages, /\{sentenceCase\(type\.summary\)\}/)
  assert.match(pages, /className="agent-public-a">\{sentenceCase\(turn\.text\)\}/)
  assert.match(read('../src/PublicPages.tsx'), /className="qs-body public-a">\{sentenceCase\(item\.answer\.answer\)\}/)
})

test('every Your agent tab uses the same container, so the header and tabs never shift', () => {
  // Every tab is in the shared page frame (the same column and title as Home); no wider container.
  assert.match(pages, /<PageFrame label=\{physician \? 'Your agent'/)
  assert.doesNotMatch(pages, /className="agent-v2"|agent-v2-body/)
})

test('a question from the agent becomes a one-line row title and a Small reason; "Front desk" reads "front desk" in a sentence', () => {
  assert.deepEqual(shortQuestion('You’ve changed Diabetes management referrals to eConsult 2 times. Should I treat eConsult as your default for this type?'),
    { title: 'Default visit type for diabetes management?', reason: 'You’ve changed these to eConsult twice' })
  assert.deepEqual(shortQuestion('You accepted 3 Osteoporosis referrals without “Vitamin D level”. Should it be optional (helpful, not required) for this type?'),
    { title: 'Make vitamin D level optional for osteoporosis?', reason: 'You accepted 3 without it' })
  assert.deepEqual(shortQuestion('You’ve asked for “Renal function” on 4 Diabetes management referrals. Should I treat it as required before review?'),
    { title: 'Require renal function for diabetes management?', reason: 'You’ve asked for it 4 times' })
  assert.deepEqual(shortQuestion('Some context here. Do you see these?'), { title: 'Do you see these?', reason: 'Some context here' })
  assert.deepEqual(shortQuestion('Anything else'), { title: 'Anything else', reason: 'A question from your agent' })
  assert.equal(inSentence('Front desk'), 'front desk')
  assert.equal(inSentence('Maria Lopez'), 'Maria Lopez')
})

test('Rules: five sections; a more specific rule sits under the one it narrows, only when the version says so', () => {
  const row = (text, extra = {}) => ({ section: 'always', field: 'judgment', index: 0, text, rule_id: 'r', version: 1, layer: 'practice', editable: true, ...extra })
  const parent = row('Nodules in pregnancy')
  const child = row('Even when everything else is complete', { index: 1, refines: { field: 'judgment', text: 'Nodules in pregnancy' } })
  const other = row('Unrelated', { index: 2 })
  assert.deepEqual(orderByRefines([child, other, parent]).map(({ row: r, child: c }) => [r.text, c]),
    [['Unrelated', false], ['Nodules in pregnancy', false], ['Even when everything else is complete', true]])
  const orphan = row('Narrows something gone', { refines: { field: 'judgment', text: 'Gone' } })
  assert.deepEqual(orderByRefines([orphan]).map(({ child: c }) => c), [false], 'no parent here: flat, never guessed')
  assert.match(pages, /<span className="agent-rule-more">More specific: <\/span>/)
  // Groups start collapsed (an Overview row opens only its own); sub-labels are Small sans; Edit shows on hover or focus.
  const rules = pages.slice(pages.indexOf('function RulesTab'), pages.indexOf('const TEXT_FIELDS'))
  assert.match(rules, /setOpenTypes\(\(current\) => current \?\? \(wanted \? \[wanted\] : \[\]\)\)/)
  assert.match(rules, /<h3 className="agent-sub-label">/)
  assert.match(rules, /className="qs-link agent-rule-edit qs-reveal"/)
  assert.match(rules, /<li key=\{`\$\{row\.rule_id\}-\$\{row\.field\}-\$\{row\.index \?\? 'x'\}`\} className=\{child \? 'child' : ''\}>/)
  assert.doesNotMatch(rules, /calm-dot|agent-rule-card/, 'no bullet dots, no cards')
  const css = read('../src/quiet/quiet.css')
  assert.match(css, /@media \(hover: none\) \{ \.qs-reveal \{ opacity: 1; \} \}/, 'always visible on touch screens')
  assert.match(css, /\.agent-quiet \.agent-rule-list li\.child \{ padding-left: var\(--qs-space-4\); \}/)
})

test('Edit rule: text, where it applies, how often it was used; Save is a new version; Retire; staff suggest instead', () => {
  const edit = pages.slice(pages.indexOf('function EditRuleDialog'), pages.indexOf('/* ================================================================== Capabilities */'))
  assert.match(edit, /editRuleStatement\(row\.rule_id, \{/)
  assert.match(edit, /retireRuleStatement\(row\.rule_id, \{ field: row\.field, index: row\.index \}\)/)
  assert.match(edit, /getRuleUsage\(row\.rule_id\)/)
  assert.match(edit, /Saving makes version \{row\.version \+ 1\}\. Referrals already triaged keep the version they used; new triage uses the new one\./)
  assert.match(edit, /teachAgent\(`For \$\{lowerType\} referrals: /, 'staff: the existing suggest flow')
  assert.match(edit, /\{row\.editable && <button type="submit" className="calm-pill primary"/, 'only an editor sees Save')
})

test('Public agent: what it shares, the page, then the office chat in one quiet panel, through the public agent itself', () => {
  const tab = pages.slice(pages.indexOf('function PublicTab'))
  assert.ok(tab.indexOf('agent-public-side') < tab.indexOf('agent-public-chat'))
  assert.match(tab, /Never urgency signals, “always comes to you” rules, anything unconfirmed, or anything about patients\./)
  assert.equal([...tab.matchAll(/qs-panel/g)].length, 1, 'one quiet panel at most')
  assert.doesNotMatch(tab, /calm-chip|calm-pill/, 'no pills')
  assert.match(tab, /askPublicPreview\(value\)/)
  assert.match(read('../src/pilotApi.ts'), /askPublicPreview = \(question: string\) => baseApiRequest<PublicAnswer>\('\/api\/me\/practice\/public-profile\/ask'/)
})

test('Network: a per-colleague referral count and a "Most referrals" sort', () => {
  const c = (name, referrals, specialty = 'Family medicine') => ({ id: name, kind: 'referrer', name, npi: null, specialty, location: null, provenance: [], lamina: { status: 'unknown', slug: null }, removable: false, referrals })
  const view = { count: 3, groups: [{ specialty: 'Family medicine', colleagues: [c('Dr. A', 1), c('Dr. B', 5)] }, { specialty: 'Internal medicine', colleagues: [c('Dr. C', 2, 'Internal medicine')] }] }
  assert.deepEqual(arrangeColleagues(view, '', 'referrals')[0].colleagues.map((item) => item.name), ['Dr. B', 'Dr. C', 'Dr. A'])
  assert.deepEqual(arrangeColleagues(view, '', 'specialty').map((group) => group.title), ['Family medicine', 'Internal medicine'])
  assert.deepEqual(arrangeColleagues(view, 'internal', 'name')[0].colleagues.map((item) => item.name), ['Dr. C'])
  assert.equal(referralWords(0), 'No referrals yet')
  assert.equal(referralWords(1), '1 referral')
})

test('the calm pilot stylesheets load only in a pilot build; the demo keeps main\'s look', () => {
  const main = read('../src/main.tsx')
  assert.doesNotMatch(main, /import '\.\/quiet\/[a-z]+\.css'/, 'no calm stylesheet is imported for every build')
  // v3: the demo gets styles.css itself; a pilot build gets it only inside the low `legacy` layer. The
  // choice is made at build time (vite.config.ts aliases lamina:styles), so Vite links the stylesheet from
  // index.html and every route renders styled; scripts/check-bundle.mjs fails a build that does not.
  assert.match(main, /^import 'lamina:styles'$/m)
  assert.doesNotMatch(main, /import\(['"][^'"]*\.css['"]\)|import\(['"]\.\/quiet\/styles/, 'no runtime-chosen stylesheet')
  const config = read('../vite.config.ts')
  assert.match(config, /\(loadEnv\(mode, process\.cwd\(\), 'VITE_'\)\.VITE_LAMINA_PRODUCT_MODE \?\? ''\)\.trim\(\)\.toLowerCase\(\) === 'pilot'/)
  assert.match(read('../src/productMode.ts'), /\(value \?\? ''\)\.trim\(\)\.toLowerCase\(\) === 'pilot'/, 'same rule as the runtime product mode')
  assert.match(config, /productMode === 'pilot' \? '\.\/src\/quiet\/styles\.ts' : '\.\/src\/styles\.css'/)
  const styles = read('../src/quiet/styles.ts')
  const order = ['legacy', 'tokens', 'type', 'calm', 'referral', 'polish', 'agent'].map((name) => styles.indexOf(`import './${name}.css'`))
  assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), 'cascade order kept')
  const sources = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).map((f) => f.split(String.fromCharCode(92)).join('/'))
  for (const file of sources.filter((f) => /\.tsx?$/.test(f) && f !== 'quiet/styles.ts')) {
    assert.doesNotMatch(read(`../src/${file}`), /import ['"][./]*(quiet\/)?(legacy|tokens|type|calm|referral|polish|agent)\.css['"]/, file)
  }
  assert.equal((read('../src/styles.css').match(/^\.sr-only \{/gm) ?? []).length, 1, 'one .sr-only rule, as on main')
})
