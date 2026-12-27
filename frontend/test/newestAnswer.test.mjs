/* The shared newest-answer guard (src/newestAnswer.ts): overlapping requests, simulated with
 * promises resolved by hand, in every arrival order. This is the bug class that left Home,
 * readiness and Network stuck on "Loading…" under React's development double-mount. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { newestAnswer, sharedRead } from '../src/newestAnswer.ts'

/** A request whose answer the test releases by hand. */
function deferred() {
  let resolve, reject
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}
const settle = () => new Promise((done) => setTimeout(done, 5))

test('two overlapping reads, older answer first: it shows at once, then the newer replaces it', async () => {
  const guard = newestAnswer()
  const shown = []
  const first = deferred(), second = deferred()
  guard.read(null, () => first.promise, (value) => shown.push(value))
  guard.read(null, () => second.promise, (value) => shown.push(value))
  first.resolve('older')
  await settle()
  assert.deepEqual(shown, ['older'], 'the first answer is shown immediately: no stuck loading state')
  second.resolve('newer')
  await settle()
  assert.deepEqual(shown, ['older', 'newer'])
})

test('two overlapping reads, newer answer first: the older one arriving later is dropped', async () => {
  const guard = newestAnswer()
  const shown = []
  const first = deferred(), second = deferred()
  guard.read(null, () => first.promise, (value) => shown.push(value))
  guard.read(null, () => second.promise, (value) => shown.push(value))
  second.resolve('newer')
  await settle()
  first.resolve('older')
  await settle()
  assert.deepEqual(shown, ['newer'], 'an older answer never replaces a newer one')
})

test('an older error never replaces a newer answer, and a newer error replaces an older answer', async () => {
  const guard = newestAnswer()
  const events = []
  const first = deferred(), second = deferred()
  guard.read(null, () => first.promise, (value) => events.push(`value:${value}`), () => events.push('error:first'))
  guard.read(null, () => second.promise, (value) => events.push(`value:${value}`), () => events.push('error:second'))
  second.resolve('newer')
  await settle()
  first.reject(new Error('late failure'))
  await settle()
  assert.deepEqual(events, ['value:newer'])

  const third = deferred(), fourth = deferred()
  guard.read(null, () => third.promise, (value) => events.push(`value:${value}`), () => events.push('error:third'))
  guard.read(null, () => fourth.promise, (value) => events.push(`value:${value}`), () => events.push('error:fourth'))
  third.resolve('older')
  fourth.reject(new Error('newer failure'))
  await settle()
  assert.deepEqual(events, ['value:newer', 'value:older', 'error:fourth'])
})

test('a value shown directly (a write result) wins over a read that started before it', async () => {
  const guard = newestAnswer()
  const shown = []
  const read = deferred()
  guard.read('network', () => read.promise, (value) => shown.push(value))
  guard.show(() => shown.push('after write'))
  read.resolve('before write')
  await settle()
  assert.deepEqual(shown, ['after write'])
})

test('an answer to a question the page stopped asking (the tab it left) is dropped', async () => {
  const guard = newestAnswer()
  const shown = []
  const open = deferred(), done = deferred()
  guard.read('intake:open', () => open.promise, (value) => shown.push(value))
  guard.read('intake:done', () => done.promise, (value) => shown.push(value))
  open.resolve('open items')
  await settle()
  assert.deepEqual(shown, [], 'the old tab’s items never show on the new tab')
  done.resolve('done items')
  await settle()
  assert.deepEqual(shown, ['done items'])
})

test('a double mount sends ONE request, and both mounts get its answer', async () => {
  let calls = 0
  const request = deferred()
  const fetch = () => { calls += 1; return request.promise }
  const firstMount = newestAnswer(), secondMount = newestAnswer()
  const shown = []
  firstMount.read('home', fetch, (value) => shown.push(`first:${value}`))
  secondMount.read('home', fetch, (value) => shown.push(`second:${value}`))
  assert.equal(calls, 1, 'identical reads in the same tick share one request')
  request.resolve('day')
  await settle()
  assert.deepEqual(shown.sort(), ['first:day', 'second:day'])
})

test('a read started later never reuses a finished request (nothing stale is served)', async () => {
  let calls = 0
  const fetch = () => { calls += 1; return Promise.resolve(calls) }
  assert.equal(await sharedRead('home', fetch), 1)
  await settle()
  assert.equal(await sharedRead('home', fetch), 2, 'after the tick, the next load asks the server again')
})

test('no page keeps its own copy of the guard: every pilot read goes through newestAnswer', () => {
  // ux-agent: the Readiness page is Your agent → Capabilities (quiet/AgentPages.tsx, listed with quiet/).
  const files = ['src/PilotIntake.tsx', 'src/PilotNetwork.tsx',
    ...readdirSync('src/quiet').filter((name) => name.endsWith('.tsx')).map((name) => `src/quiet/${name}`)]
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /=== *(ticket|latest)\.current|mine *> *shown/, `${file} has its own newest-only guard`)
  }
  // Home's reads live in quiet/homeParts.tsx (useNeeds), shared with the full Needs-you list.
  for (const file of ['src/quiet/homeParts.tsx', 'src/quiet/ActivityPage.tsx', 'src/quiet/PatientsPage.tsx', 'src/quiet/QuietShell.tsx',
    'src/PilotIntake.tsx', 'src/PilotNetwork.tsx', 'src/quiet/AgentPages.tsx']) {
    assert.match(readFileSync(file, 'utf8'), /useNewestAnswer\(\)/, `${file} uses the shared guard`)
  }
})
