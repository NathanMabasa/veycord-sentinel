import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EventInput } from '../server/data-model.js'
import { linkKeys, storySteps, visitorNetwork, type LinkedRow } from '../server/stories.js'

const event = (more: Partial<EventInput> = {}): EventInput => ({ eventId: 'e', timestamp: '2026-12-31T10:00:00.000Z', event: 'A sign-in succeeded', source: 'shop', host: 'shop', severity: 'low', ...more })
const keys = (more: Partial<EventInput>, workspace = 'one') => linkKeys(workspace, event(more))

test('a visitor is one IPv4 address or one IPv6 network, and never an address that many people have', () => {
  assert.equal(visitorNetwork('203.0.113.9'), '203.0.113.9')
  assert.equal(visitorNetwork('::ffff:203.0.113.9'), '203.0.113.9')
  assert.equal(visitorNetwork('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64')
  assert.equal(visitorNetwork('2001:0DB8:0001:0002::ffff'), '2001:db8:1:2::/64')
  assert.equal(visitorNetwork('2001:db8::1'), '2001:db8:0:0::/64')
  assert.notEqual(visitorNetwork('2001:db8:1:3::1'), visitorNetwork('2001:db8:1:2::1'))
  for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '100.64.0.1', '169.254.1.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'fe80::1%en0', 'nonsense', '']) assert.equal(visitorNetwork(address), null, address)
})

test('accounts and codes belong to one app, addresses to the workspace, and nothing crosses workspaces', () => {
  assert.deepEqual(keys({}), { person: null, visitor: null })
  assert.equal(keys({ user: ' Admin ' }).person, keys({ user: 'admin' }).person)
  assert.notEqual(keys({ user: 'admin' }).person, keys({ user: 'admin', source: 'blog' }).person)
  assert.equal(keys({ srcIp: '203.0.113.9' }).visitor, keys({ srcIp: '203.0.113.9', source: 'blog' }).visitor)
  assert.notEqual(keys({ srcIp: '203.0.113.9' }).visitor, keys({ srcIp: '203.0.113.9' }, 'two').visitor)
  const code = 'ab'.repeat(16)
  assert.notEqual(keys({ attributes: { visitorCode: code } }).visitor, keys({ attributes: { visitorCode: code }, source: 'blog' }).visitor)
  assert.notEqual(keys({ attributes: { personCode: code } }).person, keys({ attributes: { visitorCode: code } }).visitor)
  assert.equal(keys({ attributes: { personCode: code }, user: 'admin' }).person, keys({ attributes: { personCode: code } }).person)
  for (const bad of ['new', '', 'AB'.repeat(16), 'a'.repeat(65), 7, true, null]) assert.deepEqual(keys({ attributes: { personCode: bad, visitorCode: bad } }), { person: null, visitor: null }, String(bad))
  for (const value of Object.values(keys({ user: 'admin', srcIp: '203.0.113.9' }))) assert.match(value!, /^[a-f0-9]{32}$/)
})

test('repeats are counted and the event that raised the finding stays in view', () => {
  const row = (second: number, more: Partial<LinkedRow> = {}): LinkedRow => ({ event: 'A sign-in attempt failed', source: 'shop', timestamp: new Date(Date.UTC(2026, 11, 31, 10, 0, second)), person: true, visitor: true, trigger: false, ...more })
  const steps = storySteps([row(0), row(1), row(2, { person: false }), row(3), row(4, { event: 'A sign-in succeeded', trigger: true })])
  assert.deepEqual(steps.map(step => [step.what, step.count, step.by, step.trigger]), [['A sign-in attempt failed', 2, 'both', false], ['A sign-in attempt failed', 1, 'visitor', false], ['A sign-in attempt failed', 1, 'both', false], ['A sign-in succeeded', 1, 'both', true]])
  assert.deepEqual([steps[0].first, steps[0].last], ['2026-12-31T10:00:00.000Z', '2026-12-31T10:00:01.000Z'])
  for (const place of [0, 50, 99]) {
    const many = storySteps(Array.from({ length: 100 }, (_, index) => row(index, { event: `Change ${index}`, trigger: index === place })))
    assert.equal(many.length, 40)
    assert.ok(many.some(step => step.trigger), String(place))
  }
  assert.deepEqual(storySteps([]), [])
})
