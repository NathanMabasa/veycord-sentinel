import assert from 'node:assert/strict'
import test from 'node:test'
import { createSessionGuard, SESSION_LIMITS } from '../server/identity/session-guard.js'
import { backgroundMark } from '../src/features/workspace/activity.js'

test('one session or network cannot flood the sign-in database, and others are not affected', () => {
  let now = 0
  const tooMany = createSessionGuard(() => now)
  const cookie = (token: string) => `__Secure-veycord.session_token=${token}`
  for (let count = 0; count < SESSION_LIMITS.session; count += 1) assert.equal(tooMany(cookie('a'), '198.51.100.1'), false)
  assert.equal(tooMany(cookie('a'), '198.51.100.1'), true)
  assert.equal(tooMany(`other=1; ${cookie('a')}`, '198.51.100.2'), true, 'changing address does not help')
  assert.equal(tooMany(`${cookie('fresh')}; ${cookie('a')}`, null), true, 'a second session cookie does not start a new allowance')
  for (const spelling of ['__Secure-veycord.session_token =a', '__Secure-veycord.session_token=%61', '__Secure-veycord.session_token="a"']) assert.equal(tooMany(spelling, null), true, `the same session written as ${spelling}`)
  assert.equal(tooMany(cookie('b'), '198.51.100.3'), false)
  assert.equal(tooMany(Array.from({ length: 5 }, (_, index) => cookie(`many-${index}`)).join('; '), null), true)
  assert.equal(tooMany(null, '198.51.100.1'), false, 'without a session there is nothing to look up')
  for (let count = 0; count < SESSION_LIMITS.network; count += 1) tooMany(cookie(`invented-${count}`), '198.51.100.9')
  assert.equal(tooMany(cookie('invented-last'), '198.51.100.9'), true, 'invented cookies are counted by network')
  now = 60_000
  assert.equal(tooMany(cookie('a'), '198.51.100.1'), false, 'the next minute starts again')
})

test('requests are marked as background only after two quiet minutes', () => {
  assert.deepEqual(backgroundMark(Date.now()), {})
  assert.deepEqual(backgroundMark(Date.now() + 121_000), { 'x-veycord-background': '1' })
})
