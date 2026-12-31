import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { forgetSession, knownEmpty, lastSession, loadSession, noteEmpty } from '../src/features/account/session.ts'
import { pendingSignup, rememberSignup } from '../src/features/account/pending-signup.ts'

const DEFAULT = '11111111-1111-4111-8111-111111111111', A = '22222222-2222-4222-8222-222222222222', B = '33333333-3333-4333-8333-333333333333'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; Reflect.deleteProperty(globalThis, 'sessionStorage') })
function server(memberships: string[]) {
  const stored = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) } })
  globalThis.fetch = (async (_url: string, init: { headers: Record<string, string> }) => {
    const workspaceId = init.headers['x-veycord-workspace-id'] ?? DEFAULT
    return Response.json({ data: { mfa: true, role: memberships.includes(workspaceId) ? 'admin' : null, workspaceId, workspaces: memberships.map(id => ({ workspaceId: id })) } })
  }) as unknown as typeof fetch
  return stored
}
const open = async (chosen?: string) => { const data = (await loadSession(AbortSignal.timeout(1000), chosen)).result.data!; return data.role ? data.workspaceId : null }

test('a person whose only workspace is not the default can open it', async () => {
  server([A]); assert.equal(await open(), A); assert.equal(await open(), A)
})
test('a chosen workspace stays chosen on the next page', async () => {
  server([DEFAULT, B]); assert.equal(await open(), DEFAULT); assert.equal(await open(B), B); assert.equal(await open(), B)
})
test('an unavailable remembered workspace falls back, and several without a default ask the person', async () => {
  const stored = server([DEFAULT]); stored.set('veycord.workspace.selected.v1', B); assert.equal(await open(), DEFAULT)
  stored.set('veycord.workspace.selected.v1', 'junk'); assert.equal(await open(), DEFAULT)
  server([A, B]); assert.equal(await open(), null)
})
test('the last session is kept only while the server confirms it', async () => {
  const answer = (data: unknown, status = 200) => { globalThis.fetch = (async () => Response.json({ data }, { status })) as unknown as typeof fetch }
  const good = { mfa: true, role: 'admin', workspaceId: A, workspaces: [{ workspaceId: A }] }
  forgetSession(); assert.equal(lastSession(), null)
  answer(good); await loadSession(AbortSignal.timeout(1000)); assert.deepEqual(lastSession(), good)
  answer(undefined, 503); await loadSession(AbortSignal.timeout(1000)); assert.deepEqual(lastSession(), good)
  for (const [data, status] of [[null, 200], [undefined, 401], [{ ...good, mfa: false }, 200], [{ ...good, role: null, workspaces: [] }, 200]] as const) {
    answer(good); await loadSession(AbortSignal.timeout(1000))
    answer(data, status); await loadSession(AbortSignal.timeout(1000)); assert.equal(lastSession(), null)
  }
  answer(good); await loadSession(AbortSignal.timeout(1000)); forgetSession(); assert.equal(lastSession(), null)
})
test('a late answer cannot undo signing out or choosing another workspace', async () => {
  const session = (workspaceId: string) => ({ mfa: true, role: 'admin', workspaceId, workspaces: [{ workspaceId: A }, { workspaceId: B }] })
  const stored = server([A, B]); let answerFirst = () => {}
  const slowly = () => { globalThis.fetch = (() => new Promise(resolve => { answerFirst = () => resolve(Response.json({ data: session(A) })) })) as unknown as typeof fetch; return loadSession(AbortSignal.timeout(1000)) }
  const beforeSignOut = slowly(); forgetSession(); answerFirst()
  assert.equal((await beforeSignOut).stale, true); assert.equal(lastSession(), null); assert.equal(stored.size, 0)
  const beforeChoice = slowly()
  globalThis.fetch = (async () => Response.json({ data: session(B) })) as unknown as typeof fetch
  assert.equal((await loadSession(AbortSignal.timeout(1000), B)).stale, undefined); answerFirst()
  assert.equal((await beforeChoice).stale, true); assert.equal(lastSession()?.workspaceId, B); assert.deepEqual([...stored.values()], [B])
})
test('an empty workspace is remembered for that workspace, until signing out', () => {
  noteEmpty(A, true); assert.equal(knownEmpty(A), true); assert.equal(knownEmpty(B), false); assert.equal(knownEmpty(null), false)
  noteEmpty(A, false); assert.equal(knownEmpty(A), false)
  noteEmpty(A, true); forgetSession(); assert.equal(knownEmpty(A), false)
})

test('a sign-up that waits for its code survives a reload, without the password, for one hour', t => {
  const kept = new Map<string, string>()
  const real = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) }, removeItem: (key: string) => { kept.delete(key) } } })
  t.after(() => { if (real) Object.defineProperty(globalThis, 'sessionStorage', real); else delete (globalThis as { sessionStorage?: unknown }).sessionStorage })
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  assert.equal(pendingSignup(), null)
  rememberSignup('person@example.test')
  assert.equal(pendingSignup(), 'person@example.test')
  assert.deepEqual(Object.keys(JSON.parse([...kept.values()][0])), ['email', 'at'])
  t.mock.timers.setTime(1_000_000 + 3_600_000)
  assert.equal(pendingSignup(), null, 'an old one is ignored')
  assert.equal(kept.size, 0, 'and forgotten')
  t.mock.timers.setTime(1_000_000)
  rememberSignup(null)
  assert.equal(kept.size, 0)
  for (const broken of ['nonsense', 'null', '{"email":5,"at":1000000}']) { kept.set('veycord.signup.waiting.v1', broken); assert.equal(pendingSignup(), null, broken); assert.equal(kept.size, 0, broken) }
})
