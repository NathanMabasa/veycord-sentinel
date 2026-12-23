import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { loadSession } from '../src/features/account/session.ts'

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
