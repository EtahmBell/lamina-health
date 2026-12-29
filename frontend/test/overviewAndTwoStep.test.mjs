/**
 * Your agent Overview fixes and two-step sign-in polish: the dot row, summary and "See where" on one
 * line; no gap before "Referrals you take" (a button wore the shell's `quiet` class and grew to the
 * window's height); the teaching hint; the setup QR beside the steps on desktop; every code field
 * offers one-time codes; "Trust this computer for 12 hours" signs a browser-held proof. Synthetic only.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { signProof, trustUsable, PROOF_HEADER, TRUST_HOURS } from '../src/trustProof.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const pages = read('../src/quiet/AgentPages.tsx')
const agentCss = read('../src/quiet/agent.css')
const calmCss = read('../src/quiet/calm.css')
const access = read('../src/PilotAccess.tsx')
const trusted = read('../src/trustedBrowser.ts')
const shell = read('../src/quiet/QuietShell.tsx')
const overview = pages.slice(pages.indexOf('function OverviewTab'), pages.indexOf('const lowerFirst'))

const quietCss = read('../src/quiet/quiet.css')

test('Overview (quiet style): one Body match line and "See where"; the dot strip lives inside "See where"', () => {
  const line = overview.slice(overview.indexOf('className="qs-body agent-match'), overview.indexOf('aria-labelledby="agent-waiting"'))
  assert.match(line, /\{matchLine\(differences, differences\.groups\)\}/)
  assert.match(line, /className="qs-link agent-learning-where" onClick=\{\(\) => setShowWhere\(true\)\}>See where</)
  assert.doesNotMatch(overview, /agent-dots|agent-learning-row|learningSentence/, 'no dot strip and no "still learning" sentence on the page')
  const where = pages.slice(pages.indexOf('function WhereItDiffered'), pages.indexOf('/* ================================================================== Rules'))
  assert.match(where, /className="agent-dots agent-dots-dialog" role="img" aria-label=\{dotsLabel\(view\)\}/)
})

test('Overview: no gap before or under "Referrals you take" -- nothing in Your agent wears the shell class `quiet`', () => {
  // The cause once: a button with className="agent-link quiet" (`.quiet` is the calm shell's own full-height class).
  for (const match of pages.matchAll(/className="([^"]*)"/g)) assert.ok(!match[1].split(/\s+/).includes('quiet'), match[1])
  // A Label with "+ Teach a rule" on its right, then the rows right under it (they don't fade in).
  const section = overview.slice(overview.indexOf('aria-labelledby="agent-types"'), overview.indexOf('{showWhere'))
  assert.match(section, /<div className="qs-head agent-types-head">\s*<h2 id="agent-types" className="qs-label">/)
  assert.match(section, /className="qs-link plain" onClick=\{\(\) => teachDraft\(''\)\}>\{physician \? '\+ Teach a rule'/)
  assert.match(section, /<\/div>\s*\{!rules \?/)
  assert.doesNotMatch(section.slice(section.indexOf('agent-type-rows')), /calm-in/)
  // One row per type: a line-clamped Small summary, "4 rules ›" on the right; 5, then "Show next 5".
  assert.match(section, /<span className="qs-row-sub qs-clamp">\{sentenceCase\(type\.summary\)\}<\/span>/)
  assert.match(section, /<span className="qs-row-meta">\{plural\(type\.count, 'rule', 'rules'\)\} ›<\/span>/)
  assert.match(section, /rules\.types\.slice\(0, typesShown\)/)
  assert.match(section, />Show next \{Math\.min\(TYPES_STEP, rules\.types\.length - typesShown\)\}</)
  assert.match(pages, /const TYPES_STEP = 5/)
})

test('Overview: no teaching hint on the page -- the ask bar says it ("Teach your agent a rule, or ask about it…")', () => {
  assert.doesNotMatch(overview, /agent-hint|You can teach your agent a rule any time/)
  assert.match(pages, /useAskScope\('agent', null, physician \? 'Teach your agent a rule, or ask about it…' : `Suggest a rule for \$\{doctor\}, or ask about it…`\)/)
  // Waiting rows are Home's rows: a one-line title, a Small reason, Later + Answer / Review, no cards or dots.
  const waiting = overview.slice(overview.indexOf('aria-labelledby="agent-waiting"'), overview.indexOf('aria-labelledby="agent-types"'))
  assert.match(waiting, /<p className="qs-row-title qs-clamp">\{short\.title\}<\/p>/)
  assert.match(waiting, /className="qs-button" aria-label=[\s\S]*?>Later<\/button>/)
  assert.match(waiting, /className="qs-button primary" onClick=[\s\S]*?\}\}>\{physician \? 'Answer' : 'View'\}<\/button>/)
  assert.doesNotMatch(waiting, /calm-dot|calm-pill/)
  assert.match(quietCss, /\.qs-button \{[^}]*border-radius: var\(--qs-radius\);/)
})

test('two-step setup: an authenticator app first; the QR always beside the steps on desktop and tablet; phones get the link', () => {
  const guide = access.slice(access.indexOf('function AuthenticatorGuide'), access.indexOf('/** Copy the setup key'))
  assert.match(guide, /Easiest: use Google Authenticator or Microsoft Authenticator/)
  assert.ok(guide.indexOf("onApp('app')") < guide.indexOf("onApp('iphone')"), 'the app is offered first')
  assert.match(guide, /Or: my iPhone’s Passwords/)
  assert.match(guide, /tap <strong>\+<\/strong>, and choose <strong>Scan QR code<\/strong>/)
  assert.match(access, /useState<AuthenticatorApp \| null>\('app'\)/, 'the recommended option is open from the start')
  // The QR block is a sibling of the guide and the steps, never inside one option's instructions.
  const setup = access.slice(access.indexOf('{enrollment && <div className="pilot-mfa-setup">'), access.indexOf('Keep this account in your authenticator app'))
  assert.ok(setup.indexOf('className="pilot-mfa-secret"') < setup.indexOf('<ol className="pilot-mfa-steps">'))
  assert.ok(setup.indexOf('className="pilot-mfa-qr"') < setup.indexOf('aria-label="Setup key"') && setup.indexOf('aria-label="Setup key"') < setup.indexOf('<CopyKey'))
  assert.match(calmCss, /\.pilot-mfa-setup \{ display: grid; grid-template-columns: minmax\(0, 1fr\) 220px; grid-template-areas: "guide secret" "steps secret" "note note";/)
  assert.match(calmCss, /@media \(max-width: 640px\) \{\s*\.pilot-mfa-qr, \.pilot-mfa-wide \{ display: none; \}\s*\.pilot-mfa-setup \{ grid-template-columns: minmax\(0, 1fr\);/)
})

test('the sign-in code screen: one line of help, room under Verify, and the trust box off by default', () => {
  const signIn = access.slice(access.indexOf('<h1>Enter your code</h1>'), access.indexOf('<RecoveryRequest'))
  assert.match(signIn, /<p>Open your authenticator app and enter the 6-digit code for Lamina\.<\/p>\s*\{codeForm\(true\)\}/)
  assert.doesNotMatch(signIn, /whereTheCodeLives|Settings → Passwords/)
  assert.match(access, /const \[trust, setTrust\] = useState\(false\)/)
  assert.match(access, /Trust this computer for \{TRUST_HOURS\} hours/)
  assert.match(access, /\{signIn && <div className="pilot-mfa-alternatives" data-slot="passkey" \/>\}/)
  assert.ok(access.indexOf("{busy ? 'Checking…' : 'Verify'}") < access.indexOf('pilot-mfa-alternatives'), 'the room is under Verify')
  assert.doesNotMatch(access, /Use your phone instead/, 'the passkey option is not built yet')
})

test('every two-step code field offers one-time codes: autocomplete, numeric keypad, 6-digit pattern', () => {
  const inputs = access.split('<span>6-digit code</span><input').slice(1).map((rest) => rest.slice(0, rest.indexOf('/></label>')))
  assert.ok(inputs.length >= 1)
  for (const input of inputs) {
    assert.match(input, /autoComplete="one-time-code"/)
    assert.match(input, /inputMode="numeric"/)
    assert.match(input, /pattern="\[0-9\]\{6\}"/)
    assert.match(input, /maxLength=\{6\}/)
  }
  // Setup and sign-in share that one field.
  assert.match(access, /<li><strong>Enter the 6-digit code it shows\.<\/strong>\{codeForm\(false\)\}<\/li>/)
  assert.match(access, /\{codeForm\(true\)\}/)
})

test('trust: a browser-held proof (ES256 JWS over the account and the time) that verifies with the public key only', async () => {
  assert.equal(TRUST_HOURS, 12)
  assert.equal(PROOF_HEADER, 'X-Lamina-Browser-Proof')
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  assert.equal(keys.privateKey.extractable, false, 'the private key can never be read out')
  const proof = await signProof(keys.privateKey, 'user-synthetic', 'tb_1', Date.UTC(2026, 11, 2))
  const [header, payload, signature] = proof.split('.')
  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
  assert.deepEqual(decode(header), { alg: 'ES256', typ: 'lamina-browser-proof', kid: 'tb_1' })
  assert.deepEqual(decode(payload), { sub: 'user-synthetic', iat: Date.UTC(2026, 11, 2) / 1000 })
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, keys.publicKey, Buffer.from(signature, 'base64url'), new TextEncoder().encode(`${header}.${payload}`))
  assert.ok(ok)
  // Browser-scoped and time-boxed on this side too: another account or an expired trust sends nothing.
  const now = Date.UTC(2026, 11, 2, 12)
  assert.equal(trustUsable({ userId: 'a', expiresAt: new Date(now + 60_000).toISOString() }, 'a', now), true)
  assert.equal(trustUsable({ userId: 'a', expiresAt: new Date(now + 60_000).toISOString() }, 'b', now), false)
  assert.equal(trustUsable({ userId: 'a', expiresAt: new Date(now - 1).toISOString() }, 'a', now), false)
  assert.equal(trustUsable(null, 'a', now), false)
  assert.match(trusted, /generateKey\(\{ name: 'ECDSA', namedCurve: 'P-256' \}, false, \['sign', 'verify'\]\)/)
  assert.doesNotMatch(trusted, /sessionStorage|console\./, 'nothing is logged')
  // The key lives in IndexedDB only; localStorage holds just a marker ('1') in the flag helper.
  const storageLines = trusted.split('\n').filter((line) => line.includes('localStorage'))
  assert.ok(storageLines.length > 0 && storageLines.every((line) => /^\s+(get|set): /.test(line)), 'localStorage only in the flag helper')
  assert.doesNotMatch(trusted, /localStorage\?\.setItem\(TRUST_FLAG, (?!'1')/, 'only the marker is stored')
})

test('trust ends on "Sign out" (server first, then the key) and on "Sign out everywhere"; the idle sign-out keeps it', () => {
  // A trusted browser ends its trust on the server, forgets the key, then signs out; others sign out at once.
  assert.match(trusted, /export async function signOutAndEndTrust[\s\S]*?if \(!flag\.get\(\)\) return signOut\(\)[\s\S]*?await endBrowserTrustRequest\(\)[\s\S]*?await forgetBrowserTrust\(\)[\s\S]*?await signOut\(\)/)
  assert.match(trusted, /forgetBrowserTrust\(\): Promise<void> \{\n  flag\.set\(false\)/, 'forgetting clears the marker')
  assert.match(trusted, /writeStored\([^\n]*\n  flag\.set\(true\)/, 'the marker is set only once the trust is stored')
  assert.match(shell, /\{ label: 'Sign out', onSelect: \(\) => void signOutAndEndTrust\(signOut\)/)
  assert.match(shell, /const onIdle = useCallback\(\(\) => \{ void signOut\(\)\.then/, 'the idle sign-out still signs out; trust stays for the next sign-in')
  for (const file of ['../src/PilotAccess.tsx', '../src/quiet/Settings.tsx']) assert.match(read(file), /await signOutEverywhereAndForget\(\)/, file)
  assert.match(read('../src/Pilot.tsx'), /installBrowserProof\(\)/)
  assert.match(read('../src/api.ts'), /if \(accessToken\) for \(const \[name, value\] of Object\.entries\(await extraRequestHeaders\(path\)\)\) headers\.set\(name, value\)/,
    'only authenticated requests get the proof; the demo registers no provider')
  // Trust is offered on the sign-in code screen only, and only after the code is checked.
  assert.match(access, /await verifyTotp\(factorId, code\); markActivity\(\)\s*\/\/[^\n]*\n\s*if \(verified && trust && user\?\.id\)/)
})
