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

test('both copies of the connection code are the same', async () => {
  const [next, express] = await Promise.all(['nextjs/veycord.ts', 'express/veycord.js'].map(file => readFile(`integrations/${file}`, 'utf8')))
  assert.equal(next.replaceAll(': Promise<void>', ''), express)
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
