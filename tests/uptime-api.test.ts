import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { DataStore, UptimeAdded, UptimeCheck, UptimeEmail, UptimeMonitor, UptimeSchedule, UptimeStore } from '../server/data-model.js'
import { createGateway } from '../server/gateway.js'
import { createVerificationMailer } from '../server/identity/email.js'
import { createPrivateApi } from '../server/private-api.js'
import type { CheckResult } from '../server/uptime/checker.js'
import { findingMessage } from '../server/finding-alerts.js'
import { uptimeMessage } from '../server/uptime/message.js'
import { checkerUrl, createCheckerClient, createUptimeSchedule, operatorAlerts, parseCheckResult } from '../server/uptime/schedule.js'

const ID = '00000000-0000-4000-8000-000000000001'
const up: CheckResult = { outcome: 'up', ms: 120, status: 200, certificateExpiresAt: null }
const outage = { startedAt: '2026-12-23T14:02:00.000Z', endedAt: null, reason: 'timeout' as const, status: null }
const email: UptimeEmail = { workspaceId: ID, id: ID, kind: 'down', host: 'shop.example.com', outage, certificateExpiresAt: null }

function api(options: { listed?: string[]; check?: ((url: string) => Promise<CheckResult | null>) | null; added?: UptimeAdded } = {}) {
  const calls: string[] = []
  const store: UptimeStore = {
    uptimeOverview: async () => ({ monitors: (options.listed ?? []).map(url => ({ url }) as UptimeMonitor), alerts: [], unread: 0 }),
    addUptimeMonitor: async input => { calls.push(`${input.url} ${input.host}`); return options.added ?? 'added' },
    removeUptimeMonitor: async id => id === ID,
    readUptimeAlerts: async () => true,
  }
  const app = createPrivateApi({ store: {} as DataStore, token: 'A'.repeat(43), prefix: '/api/workspace/v1', authenticate: async (c, next) => { c.set('workspaceId', c.req.header('x-test-verified-workspace')); await next() }, consumeBudget: async () => ({ allowed: true, retryAfterSeconds: 1 }), uptime: { store, check: options.check === undefined ? async () => up : options.check, emailAlerts: false } } as Parameters<typeof createPrivateApi>[0])
  const add = (body: unknown, headers: Record<string, string> = {}) => app.request('/api/workspace/v1/uptime/monitors', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  return { app, add, calls }
}

test('a website is checked before it is saved, and unsafe addresses never reach the checker', async () => {
  const { add, calls } = api()
  assert.equal((await add({ url: 'https://Shop.Example.com/#x' })).status, 201)
  assert.deepEqual(calls, ['https://shop.example.com/ shop.example.com'])
  let asked = 0
  const guarded = api({ check: async () => { asked++; return up } })
  for (const url of ['http://127.0.0.1:54329', 'http://localhost', 'https://a:b@example.com', 'file:///etc/passwd', '', 5]) assert.equal((await guarded.add({ url })).status, 400, String(url))
  for (const body of [null, [], {}, { url: 'https://example.com', workspaceId: ID }]) assert.equal((await guarded.add(body)).status, 400)
  assert.equal((await guarded.add({ url: 'https://example.com' }, { origin: 'https://evil.example' })).status, 403)
  assert.equal(asked, 0); assert.deepEqual(guarded.calls, [])
})

test('adding explains why it did not work', async () => {
  const problem = async (options: Parameters<typeof api>[0]) => { const response = await api(options).add({ url: 'https://example.com' }); return [response.status, (await response.json() as { error: { code: string } }).error.code] }
  assert.deepEqual(await problem({ check: null }), [503, 'UPTIME_DISABLED'])
  assert.deepEqual(await problem({ check: async () => null }), [503, 'CHECKER_UNAVAILABLE'])
  assert.deepEqual(await problem({ check: async () => ({ outcome: 'blocked', reason: 'private_address' }) }), [400, 'ADDRESS_NOT_ALLOWED'])
  assert.deepEqual(await problem({ added: 'denied' }), [403, 'ACCESS_DENIED'])
  for (const added of ['limit', 'host_limit', 'duplicate'] as const) assert.deepEqual(await problem({ added }), [409, 'UPTIME_LIMIT'])
  assert.equal((await api({ check: async () => ({ outcome: 'down', reason: 'timeout', status: null, certificateExpiresAt: null }) }).add({ url: 'https://example.com' })).status, 201, 'a site that is down now can still be watched')
})

test('a full list or a repeated website causes no visit, and one workspace adds one at a time', async () => {
  let asked = 0
  const check = async () => { asked++; return up }
  assert.equal((await api({ check, listed: ['https://example.com/'] }).add({ url: 'https://example.com' })).status, 409)
  assert.equal((await api({ check, listed: Array.from({ length: 10 }, (_, index) => `https://${index}.example.com/`) }).add({ url: 'https://example.com' })).status, 409)
  assert.equal(asked, 0)
  const waiting: ((result: CheckResult) => void)[] = []
  const { add } = api({ check: () => new Promise(done => { waiting.push(done) }) })
  const from = (workspace: number) => add({ url: 'https://example.com' }, { 'x-test-verified-workspace': `w${workspace}`, 'x-veycord-workspace-id': 'the header alone decides nothing' })
  const open = [1, 2, 3, 4].map(from)
  while (waiting.length < 4) await new Promise(done => setImmediate(done))
  assert.deepEqual([(await from(1)).status, (await from(5)).status], [503, 503])
  for (const done of waiting) done(up)
  assert.deepEqual((await Promise.all(open)).map(response => response.status), [201, 201, 201, 201])
  const again = from(1)
  while (waiting.length < 5) await new Promise(done => setImmediate(done))
  waiting[4](up)
  assert.equal((await again).status, 201, 'a finished add frees its place')
})

test('uptime routes answer only the methods they support', async () => {
  const { app } = api()
  const status = async (path: string, method: string) => (await app.request(`/api/workspace/v1/uptime${path}`, { method })).status
  assert.equal(await status('', 'GET'), 200)
  assert.equal(await status(`/monitors/${ID}`, 'DELETE'), 200)
  assert.equal(await status('/monitors/nope', 'DELETE'), 400)
  const read = async (body: unknown) => (await app.request('/api/workspace/v1/uptime/alerts/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status
  assert.deepEqual([await read({ newest: ID }), await read({ newest: 'x' }), await read({}), await read(null)], [200, 400, 400, 400])
  const wrong = await app.request(`/api/workspace/v1/uptime/monitors/${ID}`, { method: 'PUT' })
  assert.deepEqual([wrong.status, wrong.headers.get('allow')], [405, 'DELETE'])
  assert.equal(await status('/other', 'GET'), 404)
})

test('the checker is reached on loopback only and its answers are not trusted', async () => {
  assert.equal(checkerUrl(undefined), null)
  assert.equal(checkerUrl('http://127.0.0.1:8789')?.href, 'http://127.0.0.1:8789/check')
  for (const bad of ['http://localhost:8789', 'http://10.0.0.1:8789', 'https://example.com', 'http://127.0.0.1', 'http://127.0.0.1:8789/x', 'true']) assert.throws(() => checkerUrl(bad), /SENTINEL_UPTIME_CHECKER_URL/, bad)
  assert.throws(() => createGateway({ SENTINEL_UPTIME_CHECKER_URL: 'http://127.0.0.1:8789' }), /requires accounts/)
  for (const bad of [null, 'up', {}, { outcome: 'up' }, { outcome: 'up', ms: '1', status: 200 }, { outcome: 'down', reason: '<script>' }, { outcome: 'down', reason: 'toString' }]) assert.equal(parseCheckResult(bad), null)
  assert.deepEqual(parseCheckResult({ ...up, certificateExpiresAt: 'soon', extra: 1 }), up)
  const client = (response: () => Promise<Response>) => createCheckerClient(new URL('http://127.0.0.1:8789/check'), response as typeof fetch)('https://example.com')
  assert.deepEqual(await client(async () => Response.json(up)), up)
  for (const response of [async () => new Response('no', { status: 503 }), async () => new Response('x'.repeat(2000)), async () => { throw new Error('refused') }]) assert.equal(await client(response), null)
})

test('the schedule records every claimed check and retries email through the store', async () => {
  const recorded: string[] = [], finished: number[] = [], alerts: string[] = []
  const item = (url: string): UptimeCheck => ({ workspaceId: ID, monitorId: ID, url, lease: ID })
  let claims = 0
  const queue = [email, email, email]
  const store: UptimeSchedule = {
    claimUptimeChecks: async limit => claims++ ? [item('silent')] : Array.from({ length: limit }, () => item('fine')),
    recordUptimeCheck: async (_check, result) => { recorded.push(result.outcome) },
    claimUptimeEmails: async () => queue.splice(0, 1), finishUptimeEmail: async (_email, sent) => { finished.push(sent) },
  }
  let tries = 0
  const schedule = createUptimeSchedule({ store, check: async url => url === 'fine' ? up : null, notify: async () => { tries++; if (tries === 2) throw new Error('mail'); return { sent: 2, failed: tries === 3 ? 1 : 0 } }, alert: event => alerts.push(event) })
  const first = schedule.tick()
  assert.equal(schedule.tick(), first, 'rounds never overlap')
  await first
  assert.deepEqual(finished, [2, 0], 'a failing mail service ends the round')
  await schedule.tick()
  assert.equal(recorded.filter(outcome => outcome === 'up').length, 15)
  assert.equal(recorded.at(-1), 'unknown', 'a silent checker says nothing about the website')
  assert.deepEqual(finished, [2, 0, 2])
  assert.deepEqual(alerts, ['uptime.checker_unavailable', 'uptime.email_failed', 'uptime.checker_unavailable', 'uptime.email_failed'], 'someone who was not reached is reported too')
  const lines: string[] = []
  const say = operatorAlerts(line => lines.push(line)); say('a'); say('a'); say('b')
  assert.equal(lines.length, 2)
  await createUptimeSchedule({ store: { ...store, claimUptimeChecks: async () => { throw new Error('database') } }, check: async () => up, notify: null, alert: event => alerts.push(event) }).tick()
  assert.equal(alerts.at(-1), 'uptime.schedule_failed')
})

test('one database error does not stop the other checks or the emails', async () => {
  const alerts: string[] = [], finished: number[] = [], queue = [email]
  let recorded = 0, claims = 0
  await createUptimeSchedule({
    store: { claimUptimeChecks: async () => claims++ ? [] : ['a', 'b', 'c'].map(url => ({ workspaceId: ID, monitorId: ID, url, lease: ID })), recordUptimeCheck: async item => { if (item.url === 'a') throw new Error('database'); recorded++ },
      claimUptimeEmails: async () => queue.splice(0, 1), finishUptimeEmail: async (_email, sent) => { finished.push(sent) } },
    check: async url => url === 'b' ? { outcome: 'unknown' } : up, notify: async () => ({ sent: 1, failed: 0 }), alert: event => alerts.push(event),
  }).tick()
  assert.deepEqual([recorded, finished, alerts], [2, [1], ['uptime.schedule_failed', 'uptime.check_inconclusive']])
})

test('stopping finishes the work in hand and starts nothing new', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let claims = 0, emails = 0
  const waiting: (() => void)[] = []
  const stop = createUptimeSchedule({
    store: { claimUptimeChecks: async limit => { claims++; return Array.from({ length: limit }, () => ({ workspaceId: ID, monitorId: ID, url: 'x', lease: ID })) }, recordUptimeCheck: async () => {}, claimUptimeEmails: async () => { emails++; return [] }, finishUptimeEmail: async () => {} },
    check: () => new Promise(done => { waiting.push(() => done(up)) }), notify: async () => ({ sent: 1, failed: 0 }),
  }).start()
  t.mock.timers.tick(10_000)
  await new Promise(done => setImmediate(done))
  const stopped = stop()
  for (const done of waiting) done()
  await stopped
  assert.deepEqual([waiting.length, claims, emails], [15, 1, 0])
})

test('alert emails say what happened in plain words', async () => {
  const down = uptimeMessage(email)!
  assert.deepEqual(down.lines, ['shop.example.com has not worked since 2026-12-23 at 14:02 UTC.', 'Two checks in a row failed: it did not answer within 10 seconds.', 'We will email you once more when it is back.'])
  assert.deepEqual({ subject: down.subject, tone: down.tone, facts: down.facts }, { subject: 'shop.example.com is down', tone: 'bad', facts: [['Website', 'shop.example.com'], ['Down since', '2026-12-23 at 14:02 UTC'], ['What happened', 'It did not answer within 10 seconds']] })
  assert.match(uptimeMessage({ ...email, kind: 'up', outage: { ...outage, endedAt: '2026-12-23T16:03:00.000Z' } })!.lines[1], /2 hours 1 minute\./)
  assert.match(uptimeMessage({ ...email, kind: 'certificate', outage: null, certificateExpiresAt: '2027-01-01T00:00:00.000Z' })!.subject, /ends soon/)
  assert.equal(uptimeMessage({ ...email, outage: null }), null)
  const sent: { to: string; html: string; text: string }[] = []
  const mailer = createVerificationMailer({ origin: 'https://app.example.test', email: { accountId: 'a', token: 't', from: 'alerts@example.test' } } as Parameters<typeof createVerificationMailer>[0], (async (_url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)); sent.push(body); return Response.json({ success: true, result: { delivered: [body.to] } }) }) as typeof fetch)!
  await mailer.sendUptimeAlert('admin@example.test', { subject: '<b>', host: 'x.example.com', tone: 'bad', lines: ['a & b'], summary: 'c & d', facts: [['Website', '"><img src=x>']] })
  for (const escaped of ['&lt;b&gt;', 'a &amp; b', 'c &amp; d', '&quot;&gt;&lt;img src=x&gt;']) assert.ok(sent[0].html.includes(escaped))
  assert.ok(sent[0].html.includes('src="https://app.example.test/brand/veycord-email-logo.png"'))
  for (const raw of ['<b>', '<img src=x>']) assert.ok(!sent[0].html.includes(raw))
  assert.equal(sent[0].text.split('\n\n')[1], 'Open your workspace: https://app.example.test/workspace')
})

test('every email links where it should and reports a failed delivery', async () => {
  const origin = 'https://app.example.test', to = 'person@example.test'
  let answer = () => Response.json({ success: true, result: { queued: ['PERSON@example.test'] } })
  const sent: { html: string; text: string }[] = []
  const mailer = createVerificationMailer({ origin, email: { accountId: 'a', token: 't', from: 'mail@example.test' } } as Parameters<typeof createVerificationMailer>[0], (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return answer() }) as typeof fetch)!
  const confirm = `${origin}/account#confirm-email=a.b.c`, reset = `${origin}/account#reset-password=${'A'.repeat(24)}`
  const up = uptimeMessage({ ...email, kind: 'up', outage: { ...outage, endedAt: '2026-12-23T16:03:00.000Z' } })!
  const certificate = uptimeMessage({ ...email, kind: 'certificate', outage: null, certificateExpiresAt: '2027-01-01T00:00:00.000Z' })!
  const cases: [() => Promise<void>, string, boolean][] = [
    [() => mailer.send(to, confirm), confirm, true], [() => mailer.sendCode(to, '01234567'), `${origin}/account?mode=code`, false], [() => mailer.sendPasswordReset(to, 'A'.repeat(24)), reset, true],
    [() => mailer.sendPasswordChanged(to), `${origin}/account`, false], [() => mailer.sendExistingAccount(to), `${origin}/account`, false],
    [() => mailer.sendFindingAlert(to, findingMessage({ workspaceId: ID, id: ID, ruleId: 'VC-008', name: 'Repeated failed sign-ins', severity: 'high', source: 'shop', firstSeenAt: outage.startedAt, count: 2 })), `${origin}/workspace#findings`, false],
    [() => mailer.sendUptimeAlert(to, up), `${origin}/workspace`, false], [() => mailer.sendUptimeAlert(to, certificate), `${origin}/workspace`, false],
  ]
  for (const [send, link, written] of cases) {
    await send()
    const { html, text } = sent.at(-1)!
    assert.ok(html.includes(`<a href="${link}" style="display:inline-block`), 'the button opens the link')
    assert.equal(html.includes(`>${link}</a>`), written)
    assert.ok(text.includes(link))
    for (const href of html.matchAll(/href="([^"]*)"/g)) assert.equal(href[1], link, 'an email never links anywhere else')
  }
  assert.deepEqual([up.tone, up.facts.at(-1), certificate.tone, certificate.facts], ['good', ['Lasted about', '2 hours 1 minute'], 'warning', [['Website', 'shop.example.com'], ['Ends', '2027-01-01 at 00:00 UTC']]])
  assert.ok(sent.at(-2)!.html.includes('>shop.example.com</a> is back up</h1>'))
  for (const refused of [() => new Response('', { status: 500 }), () => Response.json({ success: false }), () => Response.json({ success: true, result: { delivered: ['other@example.test'] } })]) {
    answer = refused
    for (const [send] of cases) await assert.rejects(send(), /delivery failed$/)
  }
})

test('the checker container holds no secret and cannot join the host network', async () => {
  const compose = await readFile(new URL('../infra/compose.production.yml', import.meta.url), 'utf8')
  const service = /\n {2}uptime-checker:\n([\s\S]*?)\n {2}[a-z]/.exec(compose)?.[1] ?? ''
  for (const needed of [/networks: \["uptime"\]/, /"127\.0\.0\.1:8789:8790"/, /read_only: true/, /cap_drop:\n\s+- ALL/, /no-new-privileges:true/, /mem_limit/, /pids_limit/]) assert.match(service, needed)
  for (const never of [/network_mode/, /env_file/, /secrets:/, /volumes:/, /DATABASE/, /privileged/]) assert.doesNotMatch(service, never)
})
