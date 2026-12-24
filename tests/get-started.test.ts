import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { endingKeys } from '../src/features/workspace/key-reminders.js'
import { original, readable } from '../src/features/workspace/readable.js'
import { parseEventBatch } from '../server/private-validation.js'

const settings = { VEYCORD_URL: 'https://veycord.example.test', VEYCORD_KEY: 'vsc_synthetic', VEYCORD_APP: 'shop' }

for (const file of ['nextjs/veycord.ts', 'express/veycord.js']) test(`${file} sends one accepted event and never breaks a sign-in`, async t => {
  const { reportFailedSignIn } = await import(`../integrations/${file}`) as { reportFailedSignIn: () => Promise<void> }
  const realFetch = globalThis.fetch, realWarn = console.warn
  const calls: { url: string; init: RequestInit }[] = [], warnings: string[] = []
  let answer: () => Promise<Response> = async () => new Response(null, { status: 202 })
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init: init! }); return answer() }
  console.warn = (...parts: unknown[]) => { warnings.push(parts.join(' ')) }
  t.after(() => { globalThis.fetch = realFetch; console.warn = realWarn; for (const name of Object.keys(settings)) delete process.env[name] })

  await reportFailedSignIn()
  assert.equal(calls.length, 0, 'nothing is sent before it is set up')
  Object.assign(process.env, settings)
  await reportFailedSignIn()
  assert.equal(calls[0].url, 'https://veycord.example.test/api/collector/v1/events')
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), 'Bearer vsc_synthetic')
  assert.equal(calls[0].init.redirect, 'error', 'the key never follows a redirect')
  const [event] = parseEventBatch(JSON.parse(String(calls[0].init.body)))
  assert.deepEqual([event.source, event.host, event.outcome, event.attributes], ['shop', 'shop', 'failure', { category: 'authentication', action: 'login_failed' }])
  answer = async () => new Response(null, { status: 429 }); await reportFailedSignIn()
  answer = async () => { throw new Error('offline') }; await reportFailedSignIn()
  process.env.VEYCORD_URL = 'http://veycord.example.test'
  const before = calls.length; await reportFailedSignIn()
  assert.equal(calls.length, before, 'the key is never sent without encryption')
  assert.equal(warnings.length, 3)
  assert.ok(!warnings.join().includes('vsc_synthetic'))
})

test('both copies of the connection code are the same', async () => {
  const [next, express] = await Promise.all(['nextjs/veycord.ts', 'express/veycord.js'].map(file => readFile(`integrations/${file}`, 'utf8')))
  assert.equal(next.replace(': Promise<void>', ''), express)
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
