/* The type system (design_references/referral_v3_mockups/README.md): five styles, nothing else.
 * Fails when any pilot stylesheet or inline style uses a font size, family or weight outside the five
 * tokens, an uppercase transform, letter-spacing, or italics. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const quiet = readdirSync(new URL('../src/quiet/', import.meta.url))
const sheets = quiet.filter((name) => name.endsWith('.css') && name !== 'tokens.css' && name !== 'legacy.css')
/** The LAMINA wordmark is the logo: the only letter-spaced text (shell, and sign-in/onboarding/setup). */
const WORDMARKS = ['.calm-wordmark', '.claim-shell .brand .wordmark']
/** Home, quieter (boards 44-45): the ONE uppercase label in the pilot, "NEEDS YOU · n" -- home.css only. */
const HOME_LABEL = '.home-quiet .home-label'
/** Home's own type scale, scoped to `.home-quiet` in home.css (the five global styles are unchanged). */
const HOME_SIZES = /^var\(--home-(narrative|name|more|button|reason|note|small|label)-size\)$/
/** The one page frame (Home, Patients, Activity: board 45 at the canvas's ~87%), scoped tokens in frame.css only. */
const FRAME_SIZES = /^var\(--frame-(wordmark|nav|avatar|title|sub|ask|name|detail)-size\)$/
/** The quiet style (docs/QUIET_STYLE.md): Lead, Label, Row title, Body, Small, footnote, Number, Tab -- defined in quiet.css, usable everywhere. */
const QUIET_SIZES = /^var\(--qs-(lead|label|row|body|small|foot|number|tab)-size\)$/
/** A section Label ("WAITING FOR YOU · 2"): uppercase and letter-spaced, quiet.css only. */
const QUIET_LABEL = '.qs-label'
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** Every declaration of `prop` in a stylesheet, with the selector it belongs to. */
function declarations(css, prop) {
  const out = []
  const pattern = new RegExp(`(?:^|[;{\\s])${prop}\\s*:\\s*([^;}]+)`, 'g')
  for (const match of strip(css).matchAll(pattern)) {
    const before = strip(css).slice(0, match.index)
    const selector = before.slice(before.lastIndexOf('}') + 1, before.lastIndexOf('{')).trim()
    out.push({ selector, value: match[1].trim() })
  }
  return out
}

test('tokens.css holds exactly the five styles: Title, Heading, Reading, Interface, Small', () => {
  const tokens = strip(read('../src/quiet/tokens.css'))
  const sizes = [...tokens.matchAll(/--type-([a-z]+)-size:\s*([^;]+);/g)].map((match) => `${match[1]} ${match[2].trim()}`)
  assert.deepEqual(sizes, ['title 38px', 'heading 22px', 'reading 17px', 'interface 15px', 'small 13px', 'title 32px'], 'five sizes (the title is 32 on phones)')
  assert.match(tokens, /--type-serif: "Newsreader", Georgia, serif;/, 'the serif is Newsreader, as on main')
  assert.match(tokens, /--type-sans: "Inter",/)
  assert.deepEqual([...tokens.matchAll(/--type-(regular|selected):\s*(\d+)/g)].map((match) => `${match[1]} ${match[2]}`), ['regular 400', 'selected 500'])
  assert.match(tokens, /--type-reading-line: 1\.55;/)
  assert.deepEqual([...tokens.matchAll(/--type-(ink|body|secondary):\s*(#[0-9a-f]+)/gi)].map((match) => match[2].toLowerCase()), ['#1c2430', '#3e4652', '#5a6270'])
  assert.match(tokens, /@media \(max-width: 640px\)[^}]*--type-title-size: 32px/)
  // Nothing else in tokens.css is a font token.
  assert.doesNotMatch(tokens, /--t-[a-z]/, 'the old tokens are gone')
})

test('every pilot stylesheet uses only the five sizes, the two families and the two weights', () => {
  for (const name of sheets) {
    const css = read(`../src/quiet/${name}`)
    for (const { selector, value } of declarations(css, 'font-size')) {
      if (name === 'home.css' && HOME_SIZES.test(value)) continue
      if (name === 'frame.css' && FRAME_SIZES.test(value)) continue
      if (QUIET_SIZES.test(value)) continue
      assert.match(value, /^(var\(--type-(title|heading|reading|interface|small)-size\)|inherit)$/, `${name} ${selector}: font-size ${value}`)
    }
    for (const { selector, value } of declarations(css, 'font-family')) {
      assert.match(value, /^(var\(--type-(serif|sans)\)|inherit)$/, `${name} ${selector}: font-family ${value}`)
    }
    for (const { selector, value } of declarations(css, 'font-weight')) {
      assert.match(value, /^(var\(--type-(regular|selected)\)|inherit)$/, `${name} ${selector}: font-weight ${value}`)
    }
    for (const { selector, value } of declarations(css, 'font')) {
      assert.equal(value, 'inherit', `${name} ${selector}: the font shorthand only ever inherits`)
    }
    for (const { selector, value } of declarations(css, 'line-height')) {
      assert.doesNotMatch(value, /px|rem|em$/, `${name} ${selector}: unitless line-height (${value})`)
    }
  }
})

test('no uppercase, no letter-spacing and no italics anywhere in the pilot (the LAMINA wordmark is the logo)', () => {
  for (const name of sheets) {
    const css = read(`../src/quiet/${name}`)
    for (const { selector, value } of declarations(css, 'text-transform')) {
      if ((name === 'home.css' && selector === HOME_LABEL) || (name === 'quiet.css' && selector === QUIET_LABEL)) continue
      assert.equal(value, 'none', `${name} ${selector}: text-transform ${value}`)
    }
    for (const { selector, value } of declarations(css, 'font-style')) assert.equal(value, 'normal', `${name} ${selector}: font-style ${value}`)
    for (const { selector, value } of declarations(css, 'letter-spacing')) {
      if (WORDMARKS.includes(selector) || (name === 'home.css' && selector === HOME_LABEL) || (name === 'quiet.css' && selector === QUIET_LABEL)) continue
      assert.match(value, /^(normal|0)$/, `${name} ${selector}: letter-spacing ${value}`)
    }
  }
  assert.deepEqual(sheets.flatMap((name) => declarations(read(`../src/quiet/${name}`), 'letter-spacing').filter((item) => !/^(normal|0)$/.test(item.value)).map((item) => item.selector)),
    [...WORDMARKS, HOME_LABEL, QUIET_LABEL], 'the wordmark and the section Labels are the only letter-spaced text')
  assert.deepEqual(sheets.flatMap((name) => declarations(read(`../src/quiet/${name}`), 'text-transform').filter((item) => item.value !== 'none').map((item) => `${name} ${item.selector}`)),
    [`home.css ${HOME_LABEL}`, `quiet.css ${QUIET_LABEL}`], 'the only uppercase text in the pilot is a section Label')
  // The quiet style's sizes are defined once, in quiet.css.
  const quietTokens = strip(read('../src/quiet/quiet.css'))
  assert.deepEqual([...quietTokens.matchAll(/--qs-([a-z]+)-size:\s*([^;]+);/g)].map((match) => `${match[1]} ${match[2].trim()}`),
    ['lead 19px', 'label 11px', 'row 15px', 'body 13.5px', 'small 12.5px', 'foot 11.5px', 'number 28px', 'tab 13px'])
  for (const name of sheets.filter((sheet) => sheet !== 'quiet.css')) assert.doesNotMatch(read(`../src/quiet/${name}`), /--qs-[a-z]+-size:/, `${name} defines no quiet sizes`)
  assert.match(quietTokens, /--qs-space-1: 4px; --qs-space-2: 8px; --qs-space-3: 12px; --qs-space-4: 16px; --qs-space-5: 28px; --qs-space-6: 40px;/, 'Home’s spacing steps')
  // Home's sizes are tokens scoped to .home-quiet, defined only in home.css; tokens.css is untouched.
  for (const name of sheets.filter((sheet) => sheet !== 'home.css')) assert.doesNotMatch(read(`../src/quiet/${name}`), /--home-[a-z]+-size/, name)
  for (const name of sheets.filter((sheet) => sheet !== 'frame.css')) assert.doesNotMatch(read(`../src/quiet/${name}`), /--frame-[a-z]+-size/, name)
  const frame = strip(read('../src/quiet/frame.css'))
  assert.deepEqual([...frame.matchAll(/--frame-([a-z]+)-size:\s*([^;]+);/g)].map((match) => `${match[1]} ${match[2].trim()}`),
    ['wordmark 17px', 'nav 13px', 'avatar 12px', 'title 36px', 'sub 12.5px', 'ask 14px', 'name 15px', 'detail 12.5px', 'title 30px', 'title 30px'], 'the frame’s sizes (the title is 30 on phones, on the public page too)')
  // The floor resets the shared stylesheet's uppercase labels, letter-spacing and italics on every pilot surface.
  const floor = strip(read('../src/quiet/type.css'))
  assert.match(floor, /:where\(\.quiet, \.calm-backdrop, \.claim-shell\) :where\(\*\) \{[^}]*letter-spacing: normal; text-transform: none; font-style: normal;/)
  assert.match(floor, /:where\(strong, b, em, i, cite, mark\) \{ font-weight: inherit; font-style: normal;/)
})

test('pilot components use no inline font sizes, weights, families, uppercase, letter-spacing or italic text', () => {
  const pilotSources = [
    ...quiet.filter((name) => name.endsWith('.tsx')).map((name) => `quiet/${name}`),
    ...readdirSync(new URL('../src/', import.meta.url)).filter((name) => /^(Pilot.*\.tsx|pilotUi\.tsx|trustedBrowser\.ts|Claim\.tsx)$/.test(name)),
  ]
  assert.ok(pilotSources.length > 20)
  for (const file of pilotSources) {
    const source = read(`../src/${file}`)
    assert.doesNotMatch(source, /\b(fontSize|fontWeight|fontFamily|fontStyle|letterSpacing|textTransform)\s*:/, `${file}: inline type`)
    assert.doesNotMatch(source, /style=["'][^"']*(font-|letter-spacing|text-transform)/, `${file}: inline type`)
    assert.doesNotMatch(source, /<(em|i|cite)>[^<]/, `${file}: no italic text`)
  }
})

test('the shared stylesheet sits under the pilot in a low cascade layer; the demo loads it as before', () => {
  assert.match(strip(read('../src/quiet/legacy.css')), /^\s*@import "\.\.\/styles\.css" layer\(legacy\);\s*$/)
  const styles = read('../src/quiet/styles.ts')
  const order = ['legacy', 'tokens', 'type', 'calm', 'referral', 'polish', 'agent'].map((name) => styles.indexOf(`import './${name}.css'`))
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])), 'cascade order')
  const main = read('../src/main.tsx')
  assert.doesNotMatch(main, /^import '\.\/styles\.css'/m, 'no unlayered copy in a pilot build')
  assert.match(main, /^import 'lamina:styles'$/m, 'one static, build-chosen stylesheet import')
  assert.match(read('../vite.config.ts'), /productMode === 'pilot' \? '\.\/src\/quiet\/styles\.ts' : '\.\/src\/styles\.css'/)
})
