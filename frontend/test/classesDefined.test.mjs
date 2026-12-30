/* Every class the pilot pages use must exist in a loaded stylesheet. A pass that removes "unused" CSS
 * once left the Network page with an unstyled search box and a page-filling black circle (an SVG icon
 * with no size): this check fails on that kind of breakage before anyone sees it.
 *
 * Rule: in the pilot TSX files, every className with static classes must carry at least ONE class that a
 * loaded stylesheet defines (quiet/*.css, or the legacy styles.css the pilot loads in a low layer). A
 * class used only as a test hook is fine beside a styled one. Plain wrappers that are styled through their
 * children are listed below; add one only when it truly needs no styles of its own. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const SRC = new URL('../src/', import.meta.url)
const read = (path) => readFileSync(new URL(path, SRC), 'utf8')
const quietFiles = readdirSync(new URL('quiet/', SRC))

function cssClasses(text) {
  const selectors = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, '').replace(/\{[^{}]*\}/g, '{}')
  return new Set([...selectors.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((match) => match[1]))
}
const quietCss = quietFiles.filter((file) => file.endsWith('.css')).map((file) => read(`quiet/${file}`))
const defined = new Set([...quietCss, read('styles.css')].flatMap((text) => [...cssClasses(text)]))
const loaded = read('quiet/styles.ts')

const PILOT_TSX = [
  ...quietFiles.filter((file) => file.endsWith('.tsx')).map((file) => `quiet/${file}`),
  'Pilot.tsx', 'PilotNetwork.tsx', 'PilotIntake.tsx', 'PilotAgent.tsx', 'PilotSetup.tsx', 'PilotAccess.tsx', 'pilotUi.tsx',
]
// Wrappers styled through their children or a parent selector, and test hooks with nothing else on them.
const WRAPPERS = new Set([
  'activity-number', 'activity-count', 'agent-public-status', 'agent-public-link', 'calm-panel-empty', 'home-row-why',
  'page-frame-main', 'ns-tray', 'pilot-intake-documents', 'pilot-setup-requirements', 'pilot-setup-review', 'pilot-time-zone',
])

function classNames(text) {
  const out = []
  for (const match of text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{([^}]*)\})/g)) {
    let value = match[1] ?? match[2] ?? ''
    if (match[3] !== undefined) value = [...match[3].matchAll(/'([^']*)'/g)].map((part) => part[1]).join(' ')
    const classes = value.replace(/\$\{[^}]*\}/g, ' ').split(/\s+/).filter((token) => /^[a-z][\w-]*[a-z0-9]$/.test(token))
    if (classes.length) out.push({ classes, line: text.slice(0, match.index).split('\n').length })
  }
  return out
}

test('every quiet stylesheet is loaded by the pilot build', () => {
  for (const file of quietFiles.filter((name) => name.endsWith('.css'))) assert.match(loaded, new RegExp(`import '\\./${file.replace('.', '\\.')}'`), file)
})

test('no pilot element is left with only undefined classes (unstyled after a CSS cleanup)', () => {
  const missing = []
  for (const file of PILOT_TSX) {
    for (const { classes, line } of classNames(read(file))) {
      if (!classes.some((name) => defined.has(name) || WRAPPERS.has(name))) missing.push(`${file}:${line} ${classes.join(' ')}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('the Colleagues page borrows no class names from the demo’s Network stylesheet, and its icon is sized', () => {
  const network = read('PilotNetwork.tsx')
  // The demo's legacy stylesheet has its own .network-* rules (a search, a detail, an add form): pilot classes
  // must not share those names, or the legacy rules restyle the pilot page.
  const legacy = cssClasses(read('styles.css'))
  const quiet = cssClasses(read('quiet/quiet.css'))
  const borrowed = [...quiet].filter((name) => /^(qs|colleagues|patients|activity)-/.test(name) && legacy.has(name))
  assert.deepEqual(borrowed, [])
  assert.doesNotMatch(network, /className="[^"]*\bnetwork-/)
  // Every icon on the page is sized (the search icon is sized by .qs-search svg).
  assert.match(read('quiet/quiet.css'), /\.qs-search svg \{ width: 15px; height: 15px;/)
})
