import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DataStore, FindingAlertStore, FindingEmail } from '../server/data-model.js'
import { createConnectionWatch, createFindingMailer, createLevelNotice, findingMessage } from '../server/finding-alerts.js'
import { createWeeklyMailer, weeklyMessage } from '../server/weekly-email.js'
import { createVerificationMailer } from '../server/identity/email.js'
import { createLiveSignals, LIVE_LIMITS, LIVE_VERSION } from '../server/live.js'
import { createPrivateApi } from '../server/private-api.js'
import { eventsKey, isAhead, newEvents, retryAfterFailure, workKey } from '../src/features/workspace/live.ts'

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b'
const never = new AbortController().signal
const email: FindingEmail = { workspaceId: A, id: A, ruleId: 'VC-008', name: 'Repeated failed sign-ins', severity: 'medium', source: 'online-shop', firstSeenAt: '2026-12-24T14:05:09.000Z', count: 1 }

test('a waiting screen hears about its own workspace only', async () => {
  const live = createLiveSignals(60)
  const first = await live.wait(A, 'ann', null, never)
  assert.ok(first && LIVE_VERSION.test(first.version))
  let done = false
  const mine = live.wait(A, 'ann', first.version, never).then(state => { done = true; return state })
  live.changed(B, { events: 5, work: true })
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(done, false, 'another workspace wakes nobody here')
  live.changed(A, { events: 3 })
  const next = await mine
  assert.deepEqual([next?.events, next?.work], [3, 0])
  assert.equal((await live.wait(A, 'ann', first.version, never))?.events, 3, 'a screen that is behind is answered at once')
  const quiet = await live.wait(A, 'ann', next!.version, never)
  assert.equal(quiet?.version, next!.version, 'nothing happened, so the hold simply ends')
})

test('waiting screens are limited per person and workspace, and leaving gives the place back', async () => {
  const live = createLiveSignals(60_000)
  const many = new AbortController(), both = Array.from({ length: LIVE_LIMITS.person }, (_, index) => live.wait(index % 2 ? A : B, 'eve', live.now(index % 2 ? A : B), many.signal))
  assert.equal(await live.wait(A, 'eve', live.now(A), never), null, 'more workspaces do not give one person more places')
  many.abort(); await Promise.all(both)
  const seen = live.now(A), leave = new AbortController()
  const held = Array.from({ length: LIVE_LIMITS.person }, () => live.wait(A, 'ann', seen, leave.signal))
  assert.equal(await live.wait(A, 'ann', seen, never), null)
  const bob = live.wait(A, 'bob', seen, leave.signal)
  leave.abort(); await Promise.all([...held, bob])
  const people = Array.from({ length: LIVE_LIMITS.workspace }, (_, index) => live.wait(A, `p${index}`, seen, never))
  assert.equal(await live.wait(A, 'late', seen, never), null)
  const elsewhere = live.wait(B, 'late', live.now(B), never)
  live.close()
  await Promise.all([...people, elsewhere])
  assert.ok(await live.wait(A, 'late', seen, never), 'after closing nobody is held')
})

test('the live route needs a verified person, and says nothing but that something changed', async () => {
  const live = createLiveSignals(20)
  const app = createPrivateApi({ store: {} as DataStore, token: 'A'.repeat(43), prefix: '/api/workspace/v1', live, consumeBudget: async () => { throw new Error('not counted as reading') },
    authenticate: async (c, next) => { if (c.req.header('x-test-person')) { c.set('workspaceId', A); c.set('userId', 'ann') } await next() } } as Parameters<typeof createPrivateApi>[0])
  const ask = (query = '', headers: Record<string, string> = { 'x-test-person': 'yes' }, method = 'GET') => app.request(`/api/workspace/v1/live${query}`, { headers, method })
  live.changed(B, { events: 9 }); live.changed(A, { events: 2, work: true })
  const body = await (await ask()).json() as { data: Record<string, unknown> }
  assert.deepEqual(Object.keys(body.data).sort(), ['events', 'version', 'work'])
  assert.deepEqual([body.data.events, body.data.work], [2, 1])
  assert.equal((await ask(`?since=${body.data.version}`)).status, 200)
  for (const query of ['?since=', '?since=x', '?since=1.2.3', '?workspace=b', `?since=${body.data.version}&since=${body.data.version}`]) assert.equal((await ask(query)).status, 400, query)
  assert.equal((await ask('', { 'x-veycord-workspace-id': B })).status, 403)
  assert.equal((await ask('', undefined, 'POST')).status, 405)
})

test('the alert setting takes three values and nothing else', async () => {
  const saved: string[] = [], told: string[] = [], weekly: boolean[] = []
  const store: FindingAlertStore = { findingAlerts: async () => ({ level: 'medium', weekly: true, alerts: [], unread: 0 }), setWeeklyEmail: async on => { weekly.push(on); return (['changed', 'changed', 'same', 'refused'] as const)[weekly.length - 1] }, setFindingEmailLevel: async level => { saved.push(level); return level !== 'off' }, readFindingAlerts: async until => until < '2027' }
  const app = createPrivateApi({ store: {} as DataStore, token: 'A'.repeat(43), prefix: '/api/workspace/v1', authenticate: async (_c, next) => { await next() }, consumeBudget: async () => ({ allowed: true, retryAfterSeconds: 1 }), findingAlerts: { store, emailAlerts: true, tellReduced: (_workspace, level) => { told.push(level) } } } as Parameters<typeof createPrivateApi>[0])
  const call = (method: string, path: string, body: unknown, headers = {}) => app.request(`/api/workspace/v1/finding-alerts${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  assert.equal((await call('PATCH', '', { level: 'high' })).status, 200)
  assert.equal((await call('PATCH', '', { level: 'off' })).status, 409, 'a refusal by the database is not shown as saved')
  for (const body of [null, [], {}, { level: 'low' }, { level: ['high'] }, { level: 'high', workspaceId: B }]) assert.equal((await call('PATCH', '', body)).status, 400, JSON.stringify(body))
  assert.equal((await call('PATCH', '', { level: 'high' }, { origin: 'https://evil.example' })).status, 403)
  assert.deepEqual(saved, ['high', 'off'])
  assert.equal((await call('PATCH', '', { level: 'medium' })).status, 200)
  assert.deepEqual(told, ['high'], 'administrators hear about fewer emails, not about a refusal or no change')
  const statuses: number[] = []; for (const on of [true, false, false, false]) statuses.push((await call('PATCH', '', { weekly: on })).status)
  assert.deepEqual([statuses, told], [[200, 200, 200, 409], ['high', 'weekly-off']], 'administrators hear once that it was turned off, not about a repeat or a refusal')
  for (const body of [{ weekly: 'off' }, { weekly: null }, { weekly: false, level: 'off' }]) assert.equal((await call('PATCH', '', body)).status, 400, JSON.stringify(body))
  assert.deepEqual([weekly, saved.length], [[true, false, false, false], 3], 'one setting does not touch the other')
  assert.equal((await call('POST', '/read', { until: '2026-12-24T14:05:09.123Z' })).status, 200)
  assert.equal((await call('POST', '/read', { until: '2027-12-24T14:05:09.123Z' })).status, 403)
  for (const until of ['x', '2026-12-24', '2026-99-99T14:05:09.123Z', null, 5, 'infinity']) assert.equal((await call('POST', '/read', { until })).status, 400, String(until))
  assert.equal((await app.request('/api/workspace/v1/finding-alerts', { method: 'DELETE' })).headers.get('allow'), 'GET, HEAD, PATCH')
})

test('the email uses our own words and cannot be bent by an app name', async () => {
  const sent: { url: string; body: Record<string, unknown> }[] = []
  const config = { origin: 'https://sentinel.example.test', email: { provider: 'cloudflare', accountId: 'a'.repeat(32), token: 'synthetic', from: 'alerts@example.test' } }
  const mailer = createVerificationMailer(config as unknown as Parameters<typeof createVerificationMailer>[0], (async (url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ success: true, result: { delivered: ['admin@example.test'], queued: [], permanent_bounces: [] } }) }) as unknown as typeof fetch)!
  const message = findingMessage({ ...email, source: 'shop\r\nBcc: x@evil.test<img src=x onerror=1>\u202e', count: 1200 })
  assert.equal(message.subject, 'Medium: Repeated failed sign-ins')
  assert.match(message.text, /Findings: 1,200/)
  assert.match(message.text, /2026-12-24 at 14:05 UTC/)
  assert.doesNotMatch(message.facts[0][1], /[\r\n\u202e]/)
  assert.match(findingMessage({ ...email, ruleId: 'constructor' }).paragraphs[0], /reason to look, not proof/)
  await mailer.sendFindingAlert('admin@example.test', message)
  const html = String(sent[0].body.html)
  assert.doesNotMatch(html, /<img src=x/)
  assert.match(html, /workspace#findings/)
})

test('the emails about a connection say what stopped, since when and what to do', () => {
  const about = (ruleId: string, severity: 'high' | 'medium' = 'high') => findingMessage({ ...email, ruleId, severity, source: 'shop' })
  const quiet = about('VC-APP-QUIET'), ending = about('VC-KEY-ENDING', 'medium'), ended = about('VC-KEY-ENDED')
  assert.deepEqual([quiet.subject, ending.subject, ended.subject], ['shop went quiet', 'The key for shop ends soon', 'The key for shop has ended'])
  const when = '2026-12-24 at 14:05 UTC'
  assert.deepEqual([quiet.facts[1], ending.facts[1], ended.facts[1]], [['Last contact', when], ['Key ends', when], ['Key ended', when]])
  for (const message of [quiet, ending, ended]) {
    assert.equal(message.page, 'sources')
    for (const part of [message.heading, ...message.paragraphs, ...message.facts.map(fact => fact.join(': '))]) assert.ok(message.text.includes(part), part)
  }
})

test('connections are looked at after half an hour, not at once, and a failure is reported', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const alerts: string[] = []; let looked = 0
  const stop = createConnectionWatch({ store: { raiseConnectionAlerts: async () => { if (++looked === 2) throw new Error('down') } }, alert: event => { alerts.push(event) } }).start()
  t.mock.timers.tick(29 * 60_000); assert.equal(looked, 0)
  t.mock.timers.tick(60_000); assert.equal(looked, 1)
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(30 * 60_000); await stop()
  assert.deepEqual([looked, alerts], [2, ['connections.schedule_failed']])
})

test('emails go one at a time, one failure holds up nobody else, and three in a row end the round', async () => {
  const finished: number[] = [], alerts: string[] = [], queue = [email, email, email]
  let tries = 0
  const mailer = createFindingMailer({ store: { claimFindingEmails: async () => queue.splice(0, 1), finishFindingEmail: async (_email, sent) => { finished.push(sent) } },
    notify: async () => { if (++tries === 2) throw new Error('mail'); return { sent: 1, failed: 0 } }, alert: event => alerts.push(event) })
  const round = mailer.tick()
  assert.equal(mailer.tick(), round)
  await round
  assert.deepEqual([finished, alerts], [[1, 0, 1], ['findings.email_failed']])
  let asked = 0
  const down = createFindingMailer({ store: { claimFindingEmails: async () => { asked++; return [email] }, finishFindingEmail: async () => {} }, notify: async () => ({ sent: 0, failed: 1 }) })
  await down.tick()
  assert.equal(asked, 3)
  const stop = mailer.start(); await stop(); queue.push(email); await mailer.tick()
  assert.equal(finished.length, 3, 'nothing new starts after stopping')
})

const week = { workspaceId: 'w', week: '2027-01-04', events: 1234, high: 1, medium: 3, low: 0, open: 2, most: [{ name: 'Repeated failed sign-ins', source: 'shop', count: 3 }, { name: 'Other', source: 'blog', count: 1 }], stopped: ['blog'], fullness: 0.371, refused: false }
test('the weekly email says what happened, and a calm week is not called safe', () => {
  const busy = weeklyMessage(week, 'Studio\r\n\u202e')
  assert.equal(busy.subject, 'Your week in Veycord: 1 app stopped sending, 4 findings')
  assert.match(busy.text, /4 findings last week\. 2 are still open/)
  for (const line of ['Workspace: Studio', 'Week: 28 December to 4 January', 'Findings: 1 high, 3 medium', 'Most often: Repeated failed sign-ins on shop: 3', 'Events kept: 1,234', 'Apps that stopped: blog', 'Space used: 37%']) assert.ok(busy.text.includes(line), line)
  assert.deepEqual([busy.page, busy.tone], [undefined, 'warning'])
  const calm = weeklyMessage({ ...week, high: 0, medium: 0, open: 0, most: [], stopped: [], fullness: 0.004 }, 'Studio')
  assert.deepEqual([calm.subject, calm.page, calm.tone], ['Your week in Veycord: no findings', 'overview', 'brand'])
  assert.match(calm.text, /not proof that nothing happened[\s\S]*Space used: Less than 1%/)
  assert.match(weeklyMessage({ ...week, events: 0, high: 0, medium: 0, open: 0, most: [] }, 'Studio').text, /nothing to check/)
  assert.match(weeklyMessage({ ...week, open: 0, fullness: 0.9 }, 'Studio').text, /resolved all of them[\s\S]*more than 80% full/)
  assert.match(weeklyMessage({ ...week, high: 1, medium: 0, open: 1 }, 'Studio').text, /1 finding last week\. It is still open\.\n/)
  assert.match(weeklyMessage({ ...week, high: 1, medium: 0, open: 0 }, 'Studio').text, /your team resolved it\./)
  const full = weeklyMessage({ ...week, events: 0, high: 0, medium: 0, open: 0, most: [], stopped: [], fullness: 0.8, refused: true }, 'Studio')
  assert.deepEqual([full.subject, full.page, full.tone], ['Your week in Veycord: some events were refused', 'operations', 'warning'])
  assert.match(full.text, /refused are not checked/); assert.doesNotMatch(full.text, /nothing to check|good sign/)
  assert.ok(weeklyMessage({ ...week, stopped: Array.from({ length: 9 }, (_, index) => `app-${index}`) }, 'Studio').text.includes('app-4 and 4 more'))
})

test('weekly emails go one at a time, and a failure is reported and given back', async () => {
  const queue = [week, { ...week, workspaceId: 'x' }], finished: [string, number][] = [], alerts: string[] = []
  const mailer = createWeeklyMailer({ store: { claimWeeklyEmail: async () => queue.shift() ?? null, finishWeeklyEmail: async (id, sent) => { finished.push([id, sent]) } },
    notify: async email => { if (email.workspaceId === 'w') throw new Error('mail'); return { sent: 2, failed: 0 } }, alert: event => { alerts.push(event) } })
  const round = mailer.tick(); assert.equal(mailer.tick(), round); await round
  assert.deepEqual([finished, alerts], [[['w', 0], ['x', 2]], ['weekly.email_failed']])
  const down = Array.from({ length: 5 }, () => week); queue.push(...down); await mailer.tick()
  assert.equal(queue.length, 2, 'three in a row means email is down, so the others keep their tries'); queue.length = 0
  await mailer.start()(); queue.push(week); await mailer.tick()
  assert.equal(queue.length, 1, 'nothing new starts after stopping')
})

test('the screen counts what is new, also across a restart of the server', () => {
  const now = { version: 'aaaaaaaa.12.3', events: 12, work: 3 }
  assert.equal(newEvents('aaaaaaaa.10.1', now), 2)
  assert.equal(newEvents('aaaaaaaa.12.3', now), 0)
  assert.equal(newEvents('aaaaaaaa.15.3', now), 0, 'a list newer than the last signal has nothing missing')
  assert.equal(newEvents('99999999.500.9', now), 12)
  assert.equal(newEvents('bbbbbbbb.500.9', now), 0, 'a list from the restarted server is newer than the last signal of the old one')
  assert.deepEqual([isAhead('a.3', 'a.2'), isAhead('a.2', 'a.2'), isAhead('a.1', 'a.2'), isAhead('b.0', 'a.2'), isAhead('a.9', 'b.0'), isAhead('a.1', null), isAhead(null, 'a.1')], [true, false, false, true, false, true, false])
  assert.equal(newEvents(null, now), 0)
  assert.deepEqual([workKey(now.version), eventsKey(now.version), workKey(null)], ['aaaaaaaa.3', 'aaaaaaaa.12', null])
  assert.deepEqual([retryAfterFailure(1, 0), retryAfterFailure(2, 0), retryAfterFailure(50, 0)], [5_000, 10_000, 60_000])
})

test('administrators are told when finding emails are reduced', async () => {
  const sent: string[] = [], alerts: string[] = []
  const notice = createLevelNotice(async (workspace, message) => { sent.push(message.subject); return workspace === A ? { sent: 1, failed: 0 } : { sent: 0, failed: 1 } }, event => { alerts.push(event) })
  notice(A, 'off'); notice(A, 'high'); notice(B, 'off')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(sent, ['Finding emails were turned off', 'Finding emails were reduced', 'Finding emails were turned off'])
  assert.deepEqual(alerts, ['findings.notice_failed'], 'operators hear when nobody could be told')
})
