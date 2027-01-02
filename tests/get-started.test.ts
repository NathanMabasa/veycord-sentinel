import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { endingKeys } from '../src/features/workspace/key-reminders.js'
import { original, readable } from '../src/features/workspace/readable.js'
import { parseEventBatch } from '../server/private-validation.js'

const settings = { VEYCORD_URL: 'https://veycord.example.test', VEYCORD_KEY: 'vsc_synthetic' }

for (const file of ['nextjs/veycord.ts', 'express/veycord.js']) test(`${file} stays light and never breaks a sign-in`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { reportFailedSignIn } = await import(`../integrations/${file}`) as { reportFailedSignIn: () => Promise<void> }
  const realFetch = globalThis.fetch, realWarn = console.warn
  const calls: { url: string; init: RequestInit }[] = [], warnings: string[] = []
  let answer: () => Promise<Response> = async () => new Response(null, { status: 202 })
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init: init! }); return answer() }
  console.warn = (...parts: unknown[]) => { warnings.push(parts.join(' ')) }
  t.after(() => { globalThis.fetch = realFetch; console.warn = realWarn; for (const name of Object.keys(settings)) delete process.env[name] })
  // The server adds the name of the key's app.
  const sent = (call: number) => parseEventBatch({ events: JSON.parse(String(calls[call].init.body)).events.map((event: object) => ({ source: 'shop', host: 'shop', ...event })) })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const pass = async (seconds: number) => { t.mock.timers.tick(seconds * 1000); await settle() }

  await reportFailedSignIn()
  assert.equal(calls.length, 0, 'nothing is sent before it is set up')
  Object.assign(process.env, settings)
  let cancelled = 0
  answer = async () => new Response(new ReadableStream({ cancel() { cancelled += 1 } }), { status: 202 })
  await reportFailedSignIn()
  assert.equal(calls[0].url, 'https://veycord.example.test/api/collector/v1/events')
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), 'Bearer vsc_synthetic')
  assert.equal(calls[0].init.redirect, 'error', 'the key never follows a redirect')
  const [event] = sent(0)
  assert.deepEqual([event.source, event.host, event.outcome, event.attributes], ['shop', 'shop', 'failure', { category: 'authentication', action: 'login_failed' }])
  assert.equal(cancelled, 1, 'the connection is given back')

  for (let i = 0; i < 500; i++) void reportFailedSignIn()
  await settle()
  assert.equal(calls.length, 1, 'an attack does not turn into a flood of requests')
  await pass(7)
  assert.equal(calls.length, 2)
  assert.equal(sent(1).length, 100, 'what waits in memory is bounded')
  await pass(7)
  assert.equal(calls.length, 2, 'nothing runs when nothing waits')

  for (const failure of [async () => new Response(null, { status: 429 }), async () => new Response(null, { status: 503 }), async () => { throw new Error('offline') }]) {
    const before: number = calls.length
    answer = failure; void reportFailedSignIn(); await settle()
    assert.equal(calls.length, before + 1)
    void reportFailedSignIn(); await pass(59)
    assert.equal(calls.length, before + 1, 'it rests a minute after a problem')
    answer = async () => new Response(null, { status: 202 }); await pass(1)
    assert.deepEqual([sent(before + 1).length, sent(before + 1)[0].eventId], [2, sent(before)[0].eventId], 'kept, and sent again under the same id')
    await pass(7)
  }
  const refused = calls.length
  answer = async () => new Response(null, { status: 401 }); await reportFailedSignIn(); await pass(60)
  assert.equal(calls.length, refused + 1, 'a refused key is not tried over and over')

  process.env.VEYCORD_URL = 'http://veycord.example.test'
  await reportFailedSignIn(); await pass(60)
  process.env.VEYCORD_URL = 'veycord.example.test'
  await reportFailedSignIn()
  assert.equal(calls.length, refused + 1, 'the key is never sent without encryption')
  assert.equal(warnings.length, 6)
  assert.ok(!warnings.join().includes('vsc_synthetic'))
})

for (const file of ['nextjs/veycord.ts', 'express/veycord.js']) test(`${file} keeps a host that pauses awake until everything is sent`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { reportFailedSignIn } = await import(`../integrations/${file}?paused`) as { reportFailedSignIn: () => Promise<void> }
  const realFetch = globalThis.fetch, realWarn = console.warn
  const received = new Set<string>()
  let status = 202, requests = 0
  globalThis.fetch = async (_url, init) => {
    requests += 1
    if (status === 202) for (const event of JSON.parse(String(init!.body)).events) received.add(event.eventId)
    return new Response(null, { status })
  }
  console.warn = () => {}
  Object.assign(process.env, settings)
  t.after(() => { globalThis.fetch = realFetch; console.warn = realWarn; for (const name of Object.keys(settings)) delete process.env[name] })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  let working = 0
  const after = (work: () => Promise<void>) => { working += 1; void work().finally(() => { working -= 1 }) }
  // As on Vercel: time stands still as soon as no answer and no after() is left. Returns how long the host stayed awake.
  const untilPaused = async () => { let seconds = 0; await settle(); while (working > 0 && seconds < 600) { t.mock.timers.tick(1000); seconds += 1; await settle() } return seconds }

  for (let i = 0; i < 5; i++) after(reportFailedSignIn)
  assert.ok(await untilPaused() <= 7)
  assert.equal(received.size, 5, 'an attack is reported in full before the host pauses')

  t.mock.timers.tick(7000); await settle()
  after(reportFailedSignIn)
  assert.equal(await untilPaused(), 0, 'a single failure does not keep the host awake')
  assert.equal(received.size, 6)

  t.mock.timers.tick(7000); await settle()
  status = 503; after(reportFailedSignIn); await settle(); status = 202
  assert.equal(await untilPaused(), 60, 'the host stays for a second try')
  assert.equal(received.size, 7)

  t.mock.timers.tick(7000); await settle()
  status = 409; after(reportFailedSignIn)
  assert.equal(await untilPaused(), 0, 'a full workspace can stay full for days, so nothing stays awake for it')
  status = 202; t.mock.timers.tick(60_000); await settle()
  assert.equal(received.size, 8, 'the event was kept all the same')

  t.mock.timers.tick(7000); await settle()
  status = 503
  for (let i = 0; i < 300; i++) after(reportFailedSignIn)
  assert.ok(await untilPaused() <= 120, 'a problem at Veycord does not keep the host awake for long')
  status = 202; const before = requests
  t.mock.timers.tick(60_000); await settle()
  assert.deepEqual([requests - before, received.size], [1, 108], 'what was kept goes out when the host runs again')
})

for (const file of ['nextjs/veycord.ts', 'express/veycord.js']) test(`${file} links a sign-in to its failures without saying who`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { reportFailedSignIn, reportSignIn } = await import(`../integrations/${file}?people`) as { reportFailedSignIn: (account?: unknown) => Promise<void>; reportSignIn: (account?: unknown) => Promise<void> }
  const realFetch = globalThis.fetch, bodies: string[] = []
  globalThis.fetch = async (_url, init) => { bodies.push(String(init!.body)); return new Response(null, { status: 202 }) }
  t.after(() => { globalThis.fetch = realFetch; for (const name of Object.keys(settings)) delete process.env[name] })
  Object.assign(process.env, settings)
  // The codes are made on another thread, which a busy computer can take long over: wait for the work, not for a while.
  let coding = 0
  for (const step of ['importKey', 'sign'] as const) {
    const real = crypto.subtle[step].bind(crypto.subtle) as (...all: unknown[]) => Promise<unknown>
    t.mock.method(crypto.subtle, step, ((...all: unknown[]) => { coding += 1; return real(...all).finally(() => { coding -= 1 }) }) as never)
  }
  const settle = async () => { for (let quiet = 0; quiet < 5; quiet = coding ? 0 : quiet + 1) await new Promise(resolve => setImmediate(resolve)) }
  const next = async () => { t.mock.timers.tick(7000); await settle() }
  const events = (body: string) => parseEventBatch({ events: JSON.parse(body).events.map((event: object) => ({ source: 'shop', host: 'shop', ...event })) })

  await reportFailedSignIn('Gale@Example.test ')
  void reportSignIn('gale@example.test'); void reportFailedSignIn('someone@example.test'); void reportFailedSignIn(); await settle(); await next()
  const [failed] = events(bodies[0]), together = events(bodies[1]), worked = together.find(event => event.outcome === 'success')!
  const [other, unknown] = [true, false].map(known => together.find(event => event.outcome === 'failure' && Boolean(event.attributes!.personCode) === known)!)
  assert.match(String(failed.attributes!.personCode), /^[a-f0-9]{32}$/)
  assert.deepEqual([worked.outcome, worked.attributes!.action, worked.attributes!.personCode], ['success', 'login_succeeded', failed.attributes!.personCode], 'written differently, still the same account')
  assert.notEqual(other.attributes!.personCode, failed.attributes!.personCode)
  assert.equal(unknown.attributes!.personCode, undefined)
  assert.ok(!/gale|someone|example\.test/i.test(bodies.join()), 'the address stays on the server')

  // Called the older way, a host can pass something of its own. And a sign-in of nobody is not worth an event.
  void reportFailedSignIn({ request: 1 }); void reportSignIn(); void reportSignIn('  '); await settle(); await next()
  assert.deepEqual(events(bodies[2]).map(event => [event.outcome, event.attributes!.personCode]), [['failure', undefined]])

  void reportSignIn('gale@example.test'); await settle()
  for (let i = 0; i < 300; i++) void reportFailedSignIn('gale@example.test')
  await settle(); await next()
  assert.deepEqual([events(bodies[3]).length, events(bodies[3])[0].outcome], [100, 'success'], 'a flood of failures does not push out the sign-in that worked')

  // Made-up names, an account of the attacker and more failures must not push out what happened to the guessed account.
  void reportFailedSignIn('first'); await settle()
  for (let i = 0; i < 10; i++) void reportFailedSignIn('gale@example.test')
  await settle(); void reportSignIn('gale@example.test'); await settle()
  for (let i = 0; i < 150; i++) { void reportFailedSignIn(`name-${i}`); void reportSignIn('attacker@example.test') }
  await settle(); for (let i = 0; i < 150; i++) void reportFailedSignIn('gale@example.test')
  await settle(); await next(); await next()
  const gale = bodies.slice(4).flatMap(events).filter(event => event.attributes!.personCode === failed.attributes!.personCode).map(event => event.outcome)
  assert.ok(gale.indexOf('success') >= 10, 'the failures before the sign-in that worked arrive with it')
  assert.equal(gale.filter(outcome => outcome === 'failure').length, 25)

  process.env.VEYCORD_KEY = 'vsc_another'
  void reportFailedSignIn('gale@example.test'); await settle(); await next()
  assert.notEqual(events(bodies.at(-1)!)[0].attributes!.personCode, failed.attributes!.personCode, 'another app gives another code')
})

test('the Next.js file passes the type check of an older, strict project', async () => {
  const check = promisify(execFile)(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--skipLibCheck', '--target', 'es2020', '--lib', 'es2020,dom', '--module', 'esnext', '--moduleResolution', 'bundler', '--types', 'node', 'integrations/nextjs/veycord.ts'])
  await check.catch((error: { stdout: string }) => assert.fail(error.stdout))
})

test('both copies of the connection code are the same', async () => {
  const [next, express] = await Promise.all(['nextjs/veycord.ts', 'express/veycord.js'].map(file => readFile(`integrations/${file}`, 'utf8')))
  const plain = next.replaceAll(/: Promise<(void|string)>|: void(?= \{)|what: \{[^}]*\}/g, found => found.startsWith('what') ? 'what' : '').replaceAll(/(account|action|secret)\??: string/g, '$1')
  assert.equal(plain, express)
})

test('keys are mentioned in their last week and shortly after they end', () => {
  const now = Date.parse('2026-12-23T12:00:00Z'), source = (name: string, days: number | null) => ({ source: name, credentialExpiresAt: days === null ? null : new Date(now + days * 86_400_000).toISOString() }) as never
  assert.deepEqual(endingKeys([source('fine', 30), source('none', null), source('week', 6.5), source('today', 0.2), source('ended', -2), source('old', -60)], now).map(item => [item.source, item.text]),
    [['week', 'ends in 6 days'], ['today', 'ends within a day'], ['ended', 'has ended, so this app can no longer send events']])
})

test('hidden marks are spelled out and ordinary text is untouched', () => {
  assert.deepEqual(readable({ host: 'a\u202egpj.exe', list: ['é 👩‍💻\n\tنص'] }), { host: 'a\\u{202e}gpj.exe', list: ['é 👩‍💻\n\tنص'] })
  const stored = [{ user: 'eve\u202egpj' }], [shown] = readable(stored)
  assert.equal(shown.user, 'eve\\u{202e}gpj')
  assert.equal(original(shown).user, 'eve\u202egpj', 'a search asks for the stored name, not the spelled-out one')
})
