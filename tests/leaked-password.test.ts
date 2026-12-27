import assert from 'node:assert/strict'
import test from 'node:test'
import { isLeakedPassword } from '../server/identity/leaked-password.js'

test('a password is refused only when the leak list clearly has it, and no answer never blocks anyone', async () => {
  // The known SHA-1 of this text, so the test does not repeat the calculation it checks.
  const password = 'a synthetic password', hash = 'EFA981A76126B93CEF4115ACDA7712FCEE29D9DF'
  const text = (body: string, status = 200) => async () => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } })
  const cases: [string, () => Promise<Response>, boolean][] = [
    ['in the list', text(`${'0'.repeat(35)}:3\r\n${hash.slice(5)}:12\r\n`), true],
    ['only a padding line', text(`${hash.slice(5)}:0`), false],
    ['not in the list', text(`${'0'.repeat(35)}:3`), false],
    ['an error from the list', text('busy', 503), false],
    ['an answer that makes no sense', text(`${hash.slice(5)}:many`), false],
    ['no connection', async () => { throw new Error('down') }, false],
    ['no answer at all', () => new Promise(() => {}), false],
  ]
  const realFetch = globalThis.fetch, sent: string[] = []
  try {
    for (const [name, answer, expected] of cases) {
      globalThis.fetch = async (input, init) => { sent.push(JSON.stringify([String(input instanceof Request ? input.url : input), init?.body ?? null, new Headers(init?.headers).get('Add-Padding')])); return answer() }
      const started = Date.now()
      assert.equal(await isLeakedPassword(password), expected, name)
      assert.ok(Date.now() - started < 3_000, `${name}: answered in time`)
    }
  } finally { globalThis.fetch = realFetch }
  assert.deepEqual([...new Set(sent)], [JSON.stringify([`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, null, 'true'])], 'only the first five characters of the hash leave')
})
