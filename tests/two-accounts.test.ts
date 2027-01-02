import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { execFile as execCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { createServer } from 'vite'
import { createGateway } from '../server/gateway.js'
import { identityFixture } from './helpers/identity-fixture.js'

const execFile = promisify(execCallback)
function totp(secret: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const letter of secret.replace(/=+$/, '')) bits += alphabet.indexOf(letter).toString(2).padStart(5, '0')
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))
  const digest = createHmac('sha1', Buffer.from((bits.match(/.{8}/g) ?? []).map(byte => parseInt(byte, 2)))).update(counter).digest()
  return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/**
 * Two strangers sign up through the public form. Each is an administrator, so nothing but the workspace boundary
 * stands between them: every route is tried with the other person's identifiers, and the other person's rows are
 * compared before and after.
 */
test('two people who sign up separately can never read or change each other\'s data', { timeout: 120_000 }, async t => {
  try { await execFile('initdb', ['--version']); await execFile('pg_ctl', ['--version']) } catch {
    if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error('PostgreSQL binaries required in CI')
    t.skip('PostgreSQL binaries unavailable; account isolation not exercised'); return
  }
  const fixture = await identityFixture()
  const { admin, env } = fixture
  const origin = env.SENTINEL_AUTH_ORIGIN!
  const gateway = createGateway({ ...env, SENTINEL_COLLECTOR_ENABLED: 'true', SENTINEL_ENDPOINTS_ENABLED: 'true', SENTINEL_OPEN_SIGNUP: 'true', SENTINEL_OPEN_SIGNUP_DAILY_LIMIT: '5', SENTINEL_AI_URL: 'https://ai.example.test', SENTINEL_AI_KEY: 'k'.repeat(43),
    SENTINEL_TURNSTILE_SITE_KEY: 'synthetic_site_key_000000', SENTINEL_TURNSTILE_SECRET: 'synthetic_turnstile_secret_000',
    SENTINEL_CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', SENTINEL_CLOUDFLARE_EMAIL_TOKEN: 'synthetic-email-token-0000000', SENTINEL_EMAIL_FROM: 'accounts@veycordsentinel.com' })
  const mail: { to: string; text: string }[] = []
  const sentToAi: string[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const target = input instanceof Request ? input.url : String(input)
    if (target.startsWith('https://challenges.cloudflare.com/')) return Response.json({ success: true, hostname: new URL(origin).hostname, action: 'signup' })
    if (target.startsWith('https://api.cloudflare.com/')) { const message = JSON.parse(String(init?.body)); mail.push(message); return Response.json({ success: true, result: { delivered: [message.to] } }) }
    if (target === 'https://ai.example.test/v1/answer') { sentToAi.push(String(init?.body)); return Response.json({ answer: JSON.stringify({ lead: 'Several sign-ins failed.', what: [{ text: 'App 1 recorded them.', evidence: [1] }], why: [], next: ['Check the account.'] }) }) }
    throw new Error('No outbound request is expected here')
  }
  const resetBudgets = () => admin.query('TRUNCATE sentinel_identity."rateLimit",sentinel_identity.request_budget,sentinel_identity.workspace_budget,sentinel_identity.totp_codes_used')

  class Person {
    cookies = new Map<string, string>()
    workspace = ''
    readonly marker = `private-${randomUUID().slice(0, 13)}`
    ids: Record<string, string> = {}
    key = ''
    constructor(readonly name: string) {}
    async request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', workspace: string | null = this.workspace) {
      const response = await gateway.fetch(new Request(origin + path, { method, headers: {
        cookie: [...this.cookies].map(pair => pair.join('=')).join('; '), ...(method === 'GET' ? {} : { origin }), ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(workspace ? { 'x-veycord-workspace-id': workspace } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }))
      for (const cookie of response.headers.getSetCookie()) { const [name, ...value] = cookie.split(';')[0].split('='); this.cookies.set(name, value.join('=')) }
      return response
    }
    async join() {
      const email = `${this.name}@strangers.example.test`, password = `synthetic-password-${this.name}`
      const { termsVersion } = (await (await this.request('/api/auth/config')).json()).data
      assert.equal((await this.request('/api/auth/sign-up/email', { email, name: this.marker, password, workspaceName: this.marker, acceptedTerms: termsVersion, turnstileToken: 'synthetic' })).status, 200)
      for (let i = 0; i < 100 && !mail.some(item => item.to === email); i++) await new Promise(resolve => setTimeout(resolve, 20))
      const code = mail.find(item => item.to === email)!.text.match(/code is (\d{8})/)![1]
      assert.equal((await this.request('/api/auth/confirm-email', { email, code })).status, 200)
      assert.equal((await this.request('/api/auth/sign-in/email', { email, password })).status, 200)
      const setup = await (await this.request('/api/auth/two-factor/enable', { password, method: 'totp' })).json()
      assert.equal((await this.request('/api/auth/two-factor/verify-totp', { code: totp(new URL(setup.totpURI).searchParams.get('secret')!) })).status, 200)
      const membership = (await admin.query('SELECT m.workspace_id,m.user_id FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id WHERE u.email=$1', [email])).rows[0]
      this.workspace = membership.workspace_id; this.ids.person = membership.user_id
    }
    async send(events: Record<string, unknown>[]) {
      return gateway.fetch(new Request(`${origin}/api/collector/v1/events`, { method: 'POST', headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ events }) }))
    }
    failedSignIn = (index: number) => ({ eventId: `failed-${index}`, timestamp: new Date(Date.now() - 60_000 + index * 1000).toISOString(), event: this.marker, source: 'shop', host: this.marker, severity: 'medium', outcome: 'failure', attributes: { category: 'authentication' } })
    async fill() {
      const data = async (response: Response, status: number) => { const body = await response.json(); assert.equal(response.status, status, JSON.stringify(body)); return body.data }
      const source = await data(await this.request('/api/workspace/v1/sources', { source: 'shop', ttlHours: 2160 }), 201)
      this.key = source.token; this.ids.source = source.id
      const sent = await data(await this.send([0, 1, 2, 3, 4].map(this.failedSignIn)), 202)
      assert.deepEqual(sent, { accepted: 5, duplicates: 0, findings: 1 })
      // Settled here, so the emails the server sends by itself cannot change a row while two pictures are compared.
      this.ids.findingAlert = (await admin.query("UPDATE public.finding_alerts SET email_state='skipped' WHERE workspace_id=$1 RETURNING id", [this.workspace])).rows[0].id
      this.ids.finding = (await data(await this.request('/api/workspace/v1/findings'), 200))[0].id
      this.ids.case = (await data(await this.request('/api/workspace/v1/cases', { title: this.marker, note: this.marker, findingId: this.ids.finding }), 201)).id
      this.ids.guest = `${this.name}-guest@guests.example.test`
      await data(await this.request('/api/workspace/v1/invitations', { email: this.ids.guest, role: 'admin' }), 201)
      this.ids.monitor = randomUUID(); this.ids.endpoint = randomUUID()
      await admin.query('INSERT INTO public.uptime_monitors(id,workspace_id,url,host) VALUES($1,$2,$3,$4)', [this.ids.monitor, this.workspace, `https://${this.marker}.example.test/`, `${this.marker}.example.test`])
      await admin.query("INSERT INTO public.uptime_alerts(id,workspace_id,monitor_id,kind) VALUES($1,$2,$3,'down')", [this.ids.alert = randomUUID(), this.workspace, this.ids.monitor])
      await admin.query("INSERT INTO public.endpoints(id,workspace_id,host_name,platform,os_version,agent_version,status) VALUES($1,$2,$3,'macos','macOS 27','5.24.1','pending')", [this.ids.endpoint, this.workspace, this.marker])
    }
  }
  /** Every row the workspace owns, except request counters that its own key moves. */
  async function rows(workspace: string) {
    const tables = (await admin.query("SELECT table_schema s, table_name t FROM information_schema.columns WHERE column_name='workspace_id' AND table_schema IN ('public','sentinel_identity') AND table_name NOT IN ('collector_credentials','workspace_budget') ORDER BY 1,2")).rows
    assert.ok(tables.length >= 14, 'the table scan found too few tables to be trusted')
    const result: Record<string, string> = {}
    for (const { s, t: name } of tables) result[`${s}.${name}`] = (await admin.query(`SELECT count(*) || ':' || COALESCE(md5(string_agg(x::text, '|' ORDER BY x::text)),'') AS value FROM ${s}."${name}" x WHERE workspace_id=$1`, [workspace])).rows[0].value
    result.keys = JSON.stringify((await admin.query('SELECT id,source,expires_at,revoked_at FROM public.collector_credentials WHERE workspace_id=$1 ORDER BY id', [workspace])).rows)
    result.workspace = JSON.stringify((await admin.query('SELECT * FROM public.workspaces WHERE id=$1', [workspace])).rows)
    return result
  }
  const reads = ['health', 'summary', 'rules', 'analytics', 'attack-origins', 'operations', 'audit', 'events', 'event-counts', 'findings', 'source-health', 'cases', 'members', 'sources', 'endpoints', 'uptime', 'detection-settings', 'team', 'ai', 'finding-alerts', 'live']

  try {
    // A failed deployment removes the newest version's row and applies it again later.
    await admin.query('DELETE FROM sentinel_identity.schema_version WHERE version >= 13')
    await fixture.setup()
    await admin.query('TRUNCATE sentinel_identity.open_signup_daily,sentinel_identity.verification_sends')
    const alice = new Person('alice'), bob = new Person('bob')
    for (const person of [alice, bob]) { await resetBudgets(); await person.join(); await person.fill() }
    assert.notEqual(alice.workspace, bob.workspace)
    const everyRole = [[alice, bob], [bob, alice]] as const

    await t.test('each person sees their own data and nothing of the other\'s', async () => {
      for (const [me, other] of everyRole) {
        await resetBudgets()
        let seen = ''
        for (const route of reads) {
          const response = await me.request(`/api/workspace/v1/${route}`)
          assert.equal(response.status, 200, route)
          seen += await response.text()
        }
        seen += await (await me.request('/api/session/v1')).text()
        assert.ok(seen.includes(me.marker))
        for (const secret of [other.marker, other.workspace, other.key, ...Object.values(other.ids)]) assert.ok(!seen.includes(secret))
      }
    })
    await t.test('AI answers only about your own records, and hides names before sending', async () => {
      const explain = (person: Person, id: string) => person.request(`/api/workspace/v1/ai/findings/${id}`, { ask: 'explain', style: 'plain' })
      await resetBudgets()
      assert.equal((await explain(alice, alice.ids.finding)).status, 409, 'off until an administrator turns it on')
      assert.equal(sentToAi.length, 0)
      for (const person of [alice, bob]) assert.equal((await person.request('/api/workspace/v1/ai/switch', { enabled: true })).status, 200)
      for (const [me, other] of everyRole) {
        await resetBudgets()
        const response = await explain(me, me.ids.finding)
        assert.equal(response.status, 200)
        assert.match(await response.text(), /shop recorded them/, 'the real name is put back here')
        const sent = sentToAi.at(-1)!
        for (const secret of [other.marker, me.workspace, other.workspace, me.key, me.ids.finding, '"shop"']) assert.ok(!sent.includes(secret))
        assert.match(sent, /App 1/)
        assert.equal((await explain(me, other.ids.finding)).status, 404)
      }
      assert.equal(sentToAi.length, 2)
      const foreign = await gateway.fetch(new Request(`${origin}/api/workspace/v1/ai/switch`, { method: 'POST', headers: { origin: 'https://evil.example', cookie: [...alice.cookies].map(pair => pair.join('=')).join('; '), 'content-type': 'application/json', 'x-veycord-workspace-id': alice.workspace }, body: '{"enabled":false}' }))
      assert.equal(foreign.status, 403)
    })
    await t.test('naming the other workspace is refused on every route, for reading and writing', async () => {
      const before = await rows(alice.workspace)
      for (const route of reads) {
        await resetBudgets()
        const response = await bob.request(`/api/workspace/v1/${route}`, undefined, 'GET', alice.workspace)
        assert.equal(response.status, 403, route)
        assert.ok(!(await response.text()).includes(alice.marker))
      }
      const session = await (await bob.request('/api/session/v1', undefined, 'GET', alice.workspace)).json()
      assert.equal(session.data.role, null)
      assert.ok(!JSON.stringify(session).includes(alice.marker))
      assert.deepEqual(await rows(alice.workspace), before)
    })
    await t.test('the other person\'s identifiers change nothing and look like unknown ones', async () => {
      const before = await rows(alice.workspace)
      const attempts = (ids: Record<string, string>): [string, string, unknown?][] => [
        ['PATCH', `findings/${ids.finding}`, { status: 'resolved' }], ['GET', `findings/${ids.finding}/story`], ['PATCH', `cases/${ids.case}`, { note: 'changed', version: 1 }], ['GET', `cases/${ids.case}/report`],
        ['POST', 'cases', { title: 'Borrowed finding', note: '', findingId: ids.finding }], ['DELETE', `sources/${ids.source}`],
        ['GET', `endpoints/${ids.endpoint}/processes`], ['POST', `endpoints/${ids.endpoint}/approve`], ['POST', `endpoints/${ids.endpoint}/revoke`],
        ['DELETE', `uptime/monitors/${ids.monitor}`], ['POST', 'uptime/alerts/read', { newest: ids.alert }],
        ['POST', `ai/findings/${ids.finding}`, { ask: 'explain', style: 'plain' }], ['POST', `ai/cases/${ids.case}`, { style: 'plain' }],
        ['POST', 'team/members', { memberId: ids.person, role: 'removed' }], ['POST', 'team/members', { memberId: ids.person, role: 'viewer' }], ['POST', 'team/invitations/cancel', { email: ids.guest }],
      ]
      const unknown = attempts({ finding: randomUUID(), case: randomUUID(), source: randomUUID(), endpoint: randomUUID(), monitor: randomUUID(), alert: randomUUID(), person: 'nobody', guest: 'nobody@guests.example.test' })
      for (const [index, [method, path, body]] of attempts(alice.ids).entries()) {
        await resetBudgets()
        const response = await bob.request(`/api/workspace/v1/${path}`, body, method)
        const text = await response.text()
        const stranger = await bob.request(`/api/workspace/v1/${unknown[index][1]}`, unknown[index][2], method)
        // Marking alerts as read answers the same way for any identifier; the row comparison below proves it did nothing.
        if (path !== 'uptime/alerts/read') assert.ok(response.status >= 400, `${method} ${path}: ${response.status}`)
        assert.equal(response.status, stranger.status, `${method} ${path} must not reveal that the record exists`)
        assert.equal(text, await stranger.text())
        await resetBudgets()
        assert.equal((await bob.request(`/api/workspace/v1/${path}`, body, method, alice.workspace)).status, 403, `${method} ${path}`)
      }
      assert.deepEqual(await rows(alice.workspace), before)
    })
    await t.test('an administrator can cancel an invitation and remove a colleague at once, but not themselves', async () => {
      await resetBudgets()
      const team = async () => (await (await alice.request('/api/workspace/v1/team')).json()).data
      const change = (person: Person, memberId: string, role: string) => person.request('/api/workspace/v1/team/members', { memberId, role })
      assert.deepEqual((await team()).invitations.map((item: { email: string; role: string }) => [item.email, item.role]), [[alice.ids.guest, 'admin']])
      assert.equal((await alice.request('/api/workspace/v1/team/invitations/cancel', { email: alice.ids.guest })).status, 200)
      assert.equal((await alice.request('/api/workspace/v1/team/invitations/cancel', { email: alice.ids.guest })).status, 404)
      assert.deepEqual((await team()).invitations, [])

      await admin.query("INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES($1,$2,'admin')", [bob.ids.person, alice.workspace])
      const visit = () => bob.request('/api/workspace/v1/events', undefined, 'GET', alice.workspace)
      assert.equal((await visit()).status, 200)
      assert.equal((await change(alice, alice.ids.person, 'viewer')).status, 409, 'nobody changes their own access')
      assert.equal((await change(alice, bob.ids.person, 'viewer')).status, 200)
      assert.equal((await bob.request('/api/workspace/v1/team', undefined, 'GET', alice.workspace)).status, 403, 'email addresses are for administrators')
      await resetBudgets()
      assert.equal((await change(alice, bob.ids.person, 'admin')).status, 200)
      // Both try to remove the other in the same moment: one wins and an administrator is left.
      const [first, second] = await Promise.all([change(alice, bob.ids.person, 'removed'), bob.request('/api/workspace/v1/team/members', { memberId: alice.ids.person, role: 'removed' }, 'POST', alice.workspace)])
      assert.equal([first, second].filter(reply => reply.status === 200).length, 1)
      assert.equal((await admin.query("SELECT count(*) FROM sentinel_identity.memberships WHERE workspace_id=$1 AND active AND role='admin'", [alice.workspace])).rows[0].count, '1')
      await admin.query('UPDATE sentinel_identity.memberships SET active=(user_id=$2), role=$3 WHERE workspace_id=$1', [alice.workspace, alice.ids.person, 'admin'])
      assert.equal((await visit()).status, 403, 'removal takes effect on the next request')
      assert.ok((await team()).members.some((item: { id: string; role: string }) => item.id === bob.ids.person && item.role === 'removed'))
      assert.equal((await change(alice, bob.ids.person, 'admin')).status, 200, 'someone removed by mistake can be let back in')
      await resetBudgets()
      assert.equal((await bob.request('/api/workspace/v1/invitations', { email: 'backdoor@guests.example.test', role: 'admin' }, 'POST', alice.workspace)).status, 201)
      assert.equal((await change(alice, bob.ids.person, 'removed')).status, 200)
      assert.deepEqual((await team()).invitations, [], 'invitations end with the administrator who sent them')
      const log = JSON.stringify((await (await alice.request('/api/workspace/v1/audit')).json()).data)
      for (const action of ['member.invited', 'member.invite_cancelled', 'member.changed', 'member.removed']) assert.ok(log.includes(action), action)
      await admin.query("UPDATE sentinel_identity.session SET \"mfaVerifiedAt\"=now()-interval '6 minutes' WHERE \"userId\"=$1", [alice.ids.person])
      assert.equal((await change(alice, bob.ids.person, 'viewer')).status, 403, 'an older check is not enough')
      await admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now() WHERE "userId"=$1', [alice.ids.person])
      await admin.query('DELETE FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2', [bob.ids.person, alice.workspace])
    })
    await t.test('people can leave, and never leave a workspace without an administrator', async () => {
      await resetBudgets()
      const leave = async (person: Person, workspaceId: unknown) => { const reply = await person.request('/api/auth/workspace/leave', { workspaceId }); return [reply.status, (await reply.json()).error?.code] }
      const join = (person: Person, role: string) => admin.query('INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES($1,$2,$3) ON CONFLICT(user_id,workspace_id) DO UPDATE SET role=$3,active=true,left_at=NULL', [person.ids.person, alice.workspace, role])
      const people = async () => (await admin.query('SELECT user_id FROM sentinel_identity.memberships WHERE workspace_id=$1 AND active', [alice.workspace])).rows.map(row => row.user_id)
      assert.deepEqual(await leave(bob, alice.workspace), [404, 'NOT_A_MEMBER'], 'nobody leaves for someone else')
      assert.deepEqual(await leave(bob, 'not-a-workspace'), [400, 'WORKSPACE_INVALID'])
      assert.deepEqual(await leave(alice, alice.workspace), [409, 'ONLY_PERSON'])
      await join(bob, 'viewer')
      assert.deepEqual(await leave(alice, alice.workspace), [409, 'ONLY_ADMINISTRATOR'])
      await admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now()-interval \'6 minutes\' WHERE "userId"=$1', [bob.ids.person])
      assert.deepEqual(await leave(bob, alice.workspace), [403, 'FRESH_MFA_REQUIRED'])
      await admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now() WHERE "userId"=$1', [bob.ids.person])
      const address = (await admin.query('SELECT email FROM sentinel_identity."user" WHERE id=$1', [bob.ids.person])).rows[0].email
      await admin.query("INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,expires_at,issued_by) VALUES(repeat('a',64),$1,$3,'admin',now()+interval '1 day',$4),(repeat('b',64),'friend@strangers.example.test',$3,'viewer',now()+interval '1 day',$2),(repeat('c',64),'other@strangers.example.test',$3,'viewer',now()+interval '1 day',$4)", [address, bob.ids.person, alice.workspace, alice.ids.person])
      assert.deepEqual(await leave(bob, alice.workspace), [200, undefined])
      const invited = (await admin.query('DELETE FROM sentinel_identity.signup_invites WHERE workspace_id=$1 AND redeemed_at IS NULL RETURNING left(token_hash,1) AS name', [alice.workspace])).rows.map(row => row.name)
      assert.deepEqual(invited, ['c'], 'invitations to and from the person end, and others stay')
      assert.notEqual((await alice.request('/api/workspace/v1/team/members', { memberId: bob.ids.person, role: 'viewer' })).status, 200, 'an administrator cannot bring them back')
      await assert.rejects(admin.query('UPDATE sentinel_identity.memberships SET active=true WHERE user_id=$1 AND workspace_id=$2', [bob.ids.person, alice.workspace]), /memberships_left_check/)
      assert.ok((await admin.query('SELECT left_at FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2', [bob.ids.person, alice.workspace])).rows[0].left_at, 'deleting the account later still finds this workspace')
      assert.equal((await bob.request('/api/workspace/v1/events', undefined, 'GET', alice.workspace)).status, 403)
      assert.ok(!JSON.stringify((await (await alice.request('/api/workspace/v1/team')).json()).data.members).includes(bob.ids.person), 'nobody can switch their access on again')
      assert.ok(JSON.stringify((await (await alice.request('/api/workspace/v1/audit')).json()).data).includes('member.left'))
      // Two administrators who leave in the same moment: one goes and the other stays.
      await join(bob, 'admin'); await resetBudgets()
      const both = await Promise.all([leave(alice, alice.workspace), leave(bob, alice.workspace)])
      assert.deepEqual(both.map(reply => reply[0]).sort(), [200, 409])
      assert.equal((await people()).length, 1)
      await admin.query('DELETE FROM sentinel_identity.memberships WHERE workspace_id=$1', [alice.workspace]); await join(alice, 'admin')
    })
    await t.test('one key cannot use up the room of the other apps', async () => {
      await resetBudgets()
      const second = (await (await bob.request('/api/workspace/v1/sources', { source: 'blog', ttlHours: 24 })).json()).data.token
      const { max_events: maximum } = (await admin.query('SELECT max_events FROM public.workspaces WHERE id=$1', [bob.workspace])).rows[0]
      const used = Number((await admin.query('SELECT count(*) FROM public.events WHERE workspace_id=$1', [bob.workspace])).rows[0].count)
      await admin.query('UPDATE public.workspaces SET max_events=$2 WHERE id=$1', [bob.workspace, used + 5])
      const flood = await bob.send(Array.from({ length: 5 }, (_, index) => ({ ...bob.failedSignIn(100 + index), outcome: 'success', attributes: { category: 'web' } })))
      assert.equal(flood.status, 409)
      bob.key = second
      assert.equal((await bob.send([{ ...bob.failedSignIn(200), source: 'blog' }])).status, 202)
      await admin.query('UPDATE public.workspaces SET max_events=$2 WHERE id=$1', [bob.workspace, maximum])
    })
    await t.test('a flood through a login form leaves room for other events, and still raises a finding', async () => {
      await resetBudgets()
      const count = async () => Number((await admin.query('SELECT count(*) FROM public.events WHERE workspace_id=$1', [bob.workspace])).rows[0].count)
      const { max_events: maximum } = (await admin.query('SELECT max_events FROM public.workspaces WHERE id=$1', [bob.workspace])).rows[0]
      const used = await count()
      await admin.query('UPDATE public.workspaces SET max_events=$2 WHERE id=$1', [bob.workspace, used * 2])
      const attempt = (index: number) => ({ ...bob.failedSignIn(0), eventId: `flood-${index}`, source: 'blog', timestamp: new Date(Date.now() - 30_000).toISOString() })
      const reply = await bob.send(Array.from({ length: 100 }, (_, index) => attempt(index)))
      assert.equal(reply.status, 202)
      const { data } = await reply.json()
      assert.equal(data.accepted + data.skipped, 100); assert.ok(data.accepted <= 5, JSON.stringify(data))
      const other = await bob.send([{ ...attempt(200), outcome: 'success', attributes: { category: 'web' } }])
      assert.equal(other.status, 202)
      assert.equal((await bob.send([{ ...attempt(201), source: 'shop' }])).status, 403, 'a wrong name is told apart from bad data')
      await admin.query('UPDATE public.workspaces SET max_events=$2 WHERE id=$1', [bob.workspace, maximum])
      const burst = (minutes: number) => Array.from({ length: 5 }, (_, index) => ({ ...attempt(1000 + minutes * 10 + index), timestamp: new Date(Date.now() - minutes * 60_000 + index * 1000).toISOString() }))
      assert.equal((await (await bob.send([...burst(400), ...burst(200)])).json()).data.findings, 2, 'two attacks in one delivery are two findings')
      const attack = (from: number, minutes: number) => Array.from({ length: 20 }, (_, index) => ({ ...attempt(from + index), timestamp: new Date(Date.now() - minutes * 60_000 + index * 1000).toISOString() }))
      assert.equal((await bob.send(Array.from({ length: 100 }, (_, index) => ({ ...attempt(500 + index), outcome: 'success', attributes: { category: 'web' } })))).status, 202)
      await admin.query('UPDATE public.workspaces SET max_events=$2 WHERE id=$1', [bob.workspace, Math.floor(await count() / 0.78)])
      const fresh = (await (await bob.send(attack(300, 900))).json()).data
      assert.equal(fresh.findings, 1, 'filling the workspace does not switch the detection off'); assert.equal(fresh.accepted, 5)
      const covered = (await (await bob.send(attack(400, 880))).json()).data
      assert.deepEqual([covered.accepted, covered.skipped], [0, 20], 'an open finding already tells this story')
      // Past half full, a script that signs in again and again fills little, and a guessed password is still noticed.
      const newMinute = () => admin.query('UPDATE public.collector_credentials SET window_start=NULL,request_count=0 WHERE workspace_id=$1', [bob.workspace])
      await newMinute()
      const signIn = (who: string, name: string, secondsAgo: number, worked: boolean, place = {}) => ({ ...attempt(0), eventId: `${who}-${name}`, timestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(), outcome: worked ? 'success' : 'failure', attributes: { category: 'authentication', action: worked ? 'login_succeeded' : 'login_failed', personCode: who.repeat(32), ...place } })
      const deliver = async (events: Record<string, unknown>[]) => { await admin.query('UPDATE public.workspaces SET max_events=$2 WHERE id=$1', [bob.workspace, Math.floor(await count() / 0.55)]); const reply = await bob.send(events), text = await reply.text(); assert.equal(reply.status, 202, text); const { accepted, skipped, findings } = JSON.parse(text).data; return [accepted, skipped ?? 0, findings] }
      const many = (length: number, each: (index: number) => Record<string, unknown>) => Array.from({ length }, (_, index) => each(index))
      assert.deepEqual(await deliver(many(50, index => signIn('a', `again-${index}`, 120 - index, true))), [20, 30, 0])
      assert.deepEqual(await deliver(many(10, index => signIn('d', `office-${index}`, 120 - index, true, { visitorCode: 'e'.repeat(32) }))), [1, 9, 0])
      assert.deepEqual(await deliver([signIn('b', 'owner', 3000, true), ...many(5, index => signIn('b', `guess-${index}`, 2000 - index * 350, false)), signIn('b', 'in', 60, true)]), [7, 0, 1])
      assert.deepEqual(await deliver([...many(30, index => signIn('c', `job-${index}`, 3500 - index, true)), ...many(5, index => signIn('c', `guess-${index}`, 2100 - index * 350, false)), signIn('c', 'in', 50, true), signIn('c', 'in-again', 40, true)]), [26, 11, 1], 'an account that signs in all the time does not hide a guessed password')
      const counted = signIn('a', 'counted', 30, true)
      assert.deepEqual(await deliver([{ ...counted, attributes: { ...counted.attributes, failureCount: 12 } }]), [1, 0, 1], 'an event with a finding is always kept')
      assert.deepEqual(await deliver([...many(20, index => signIn('f', `job-${index}`, 3500 - index, true)), signIn('f', 'in', 50, true), ...many(5, index => signIn('f', `guess-${index}`, 2100 - index * 350, false))]), [26, 0, 1], 'the order inside one delivery does not matter')
      await newMinute()
      await admin.query('UPDATE public.workspaces SET max_events=$2 WHERE id=$1', [bob.workspace, maximum])
    })
    await t.test('a flood of refused sign-ins never costs an important entry or a new workspace', async () => {
      await admin.query('ALTER TABLE sentinel_identity.security_audit DISABLE TRIGGER identity_audit_capacity')
      await admin.query("INSERT INTO sentinel_identity.security_audit(action,success,occurred_at) SELECT 'sign-in.email',false,now()-make_interval(secs=>n) FROM generate_series(1,100000) n")
      await admin.query("INSERT INTO sentinel_identity.security_audit(action,success,occurred_at) VALUES('signup_invite.issued',true,now()-interval '90 days')")
      await admin.query("INSERT INTO sentinel_identity.security_audit(action,user_id,success,occurred_at) SELECT 'revoke-other-sessions',$1,true,now()-make_interval(secs=>n) FROM generate_series(1,1500) n", [bob.ids.person])
      await admin.query("INSERT INTO sentinel_identity.security_audit(action,user_id,success,occurred_at) SELECT 'change-password',$1,n=1500,now()-make_interval(secs=>n) FROM generate_series(1,1500) n", [alice.ids.person])
      await admin.query('ALTER TABLE sentinel_identity.security_audit ENABLE TRIGGER identity_audit_capacity')
      await admin.query('TRUNCATE sentinel_identity.open_signup_daily')
      const carol = new Person('carol')
      await resetBudgets(); await carol.join()
      assert.ok(carol.workspace, 'a full log does not stop a new workspace')
      for (let pass = 0; pass < 10; pass++) await admin.query('SELECT sentinel_identity.purge_identity_retention()')
      const left = (await admin.query("SELECT count(*) FILTER (WHERE NOT success) AS refused, count(*) FILTER (WHERE action='signup_invite.issued' AND occurred_at<now()-interval '80 days') AS kept FROM sentinel_identity.security_audit")).rows[0]
      assert.ok(Number(left.refused) <= 60_000, left.refused); assert.equal(left.kept, '1')
      assert.equal((await admin.query("SELECT count(*)::int AS count FROM sentinel_identity.security_audit WHERE action='revoke-other-sessions' AND user_id=$1", [bob.ids.person])).rows[0].count, 1000, 'one person cannot fill the log')
      assert.equal((await admin.query("SELECT count(*)::int AS count FROM sentinel_identity.security_audit WHERE action='change-password' AND success AND user_id=$1", [alice.ids.person])).rows[0].count, 1, 'failing on purpose does not erase what worked')
    })
    await t.test('changing a password tells the owner by email', async () => {
      await resetBudgets()
      // Only these: an alert about a finding from an earlier test may arrive at any moment.
      const notices = () => mail.filter(item => /password was changed/i.test(item.text))
      const before = notices().length
      await admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now() WHERE "userId"=$1', [bob.ids.person])
      assert.ok((await bob.request('/api/auth/change-password', { currentPassword: 'not-the-current-password', newPassword: 'x'.repeat(20) })).status >= 400)
      assert.equal(notices().length, before, 'a refused change sends nothing')
      assert.equal((await bob.request('/api/auth/change-password', { currentPassword: 'synthetic-password-bob', newPassword: 'synthetic-password-bob-2' })).status, 200)
      for (let attempt = 0; attempt < 50 && notices().length === before; attempt++) await new Promise(resolve => setTimeout(resolve, 20))
      assert.equal(notices().length, before + 1); assert.match(notices().at(-1)!.to, /^bob@/)
      await admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now() WHERE "userId"=$1', [bob.ids.person])
    })
    await t.test('replaced keys do not use up the limit of working keys', async () => {
      await resetBudgets()
      const add = (age: string) => admin.query(`INSERT INTO public.collector_credentials(id,workspace_id,source,token_hash,created_at,expires_at,revoked_at) SELECT gen_random_uuid(),$1,'old-app',encode(sha256(gen_random_uuid()::text::bytea),'hex'),now()-interval '${age}',now()+interval '1 day',now()-interval '${age}'+interval '1 second' FROM generate_series(1,40)`, [bob.workspace])
      const issue = () => bob.request('/api/workspace/v1/sources', { source: 'new-app', ttlHours: 24 })
      await add('40 days'); assert.equal((await issue()).status, 201)
      await add('1 hour'); assert.notEqual((await issue()).status, 201, 'making keys in a loop still stops')
      await admin.query("DELETE FROM public.collector_credentials WHERE workspace_id=$1 AND source IN ('old-app','new-app')", [bob.workspace])
    })
    await t.test('many writes at once in one workspace leave the others working', async () => {
      await resetBudgets()
      const batch = (index: number) => Array.from({ length: 100 }, (_, item) => ({ ...bob.failedSignIn(0), eventId: `write-${index}-${item}`, outcome: 'success', attributes: { category: 'web' } }))
      const flood = Array.from({ length: 10 }, (_, index) => bob.request('/api/workspace/v1/events', { events: batch(index) }))
      const others = await Promise.all(Array.from({ length: 5 }, () => alice.request('/api/workspace/v1/summary')))
      assert.deepEqual(others.map(response => response.status), Array(5).fill(200))
      const statuses = (await Promise.all(flood)).map(response => response.status)
      assert.ok(statuses.every(status => [200, 201, 202, 409, 503].includes(status)), statuses.join()); assert.ok(statuses.some(status => status < 300), statuses.join())
    })
    await t.test('a database that drops its connections fails the request in progress, not the application', async () => {
      const crashes: unknown[] = []
      const crashed = (error: unknown) => crashes.push(error)
      process.on('uncaughtException', crashed)
      try {
        for (const [table, role, ask] of [
          ['public.cases', 'sentinel_app', () => alice.request('/api/workspace/v1/cases')],
          ['sentinel_identity.account', 'sentinel_identity_app', () => new Person('nobody').request('/api/auth/sign-in/email', { email: 'alice@strangers.example.test', password: 'synthetic-password-alice' })],
        ] as const) {
          await resetBudgets()
          const holder = await admin.connect()
          await holder.query('BEGIN'); await holder.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`)
          const answer = ask()
          let dropped = 0
          for (let attempt = 0; attempt < 100 && !dropped; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 20))
            dropped = (await admin.query("SELECT count(pg_terminate_backend(pid))::int AS count FROM pg_stat_activity WHERE usename=$1 AND wait_event_type='Lock'", [role])).rows[0].count
          }
          await holder.query('ROLLBACK'); holder.release()
          assert.ok(dropped, `${role} was waiting`); assert.ok((await answer).status >= 500, role)
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      } finally { process.off('uncaughtException', crashed) }
      assert.deepEqual(crashes, [])
      await resetBudgets(); assert.equal((await alice.request('/api/workspace/v1/cases')).status, 200)
    })
    await t.test('settings, practice and same-named sources stay inside one workspace', async () => {
      await resetBudgets()
      const alices = await rows(alice.workspace), bobs = await rows(bob.workspace)
      const practice = await (await bob.request('/api/workspace/v1/practice-attack', undefined, 'POST')).json()
      assert.equal(practice.data.ruleId, 'VC-008')
      assert.deepEqual(await rows(bob.workspace), bobs, 'a practice attack leaves nothing behind')
      assert.equal((await bob.request('/api/workspace/v1/detection-settings', { failedSignInThreshold: 20 }, 'PATCH')).status, 200)
      assert.equal((await (await bob.request('/api/workspace/v1/detection-settings')).json()).data.failedSignInThreshold, 20)
      assert.equal((await (await alice.request('/api/workspace/v1/detection-settings')).json()).data.failedSignInThreshold, 5)
      assert.equal((await bob.send([{ ...bob.failedSignIn(50), source: 'blog' }])).status, 202)
      assert.deepEqual(await rows(alice.workspace), alices)
    })
    await t.test('interleaved requests on shared connections never mix', async () => {
      await resetBudgets()
      await Promise.all(Array.from({ length: 80 }, async (_, index) => {
        const [me, other] = everyRole[index % 2]
        const text = await (await me.request(`/api/workspace/v1/${['events', 'findings', 'cases', 'uptime'][index % 8 >> 1]}`)).text()
        assert.ok(text.includes(me.marker) && !text.includes(other.marker))
      }))
    })
    await t.test('no route lets one person into the other\'s workspace, even as an invited guest elsewhere', async () => {
      await resetBudgets()
      const invited = await bob.request('/api/workspace/v1/invitations', { email: 'alice@strangers.example.test', role: 'viewer' })
      assert.ok([201, 409].includes(invited.status), String(invited.status))
      assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity.memberships WHERE workspace_id=$1', [bob.workspace])).rows[0].count, '1', 'an invitation alone gives no access')
      assert.equal((await bob.request('/api/workspace/v1/invitations', { email: 'bob@strangers.example.test', role: 'admin' }, 'POST', alice.workspace)).status, 403)
      assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity.memberships WHERE workspace_id=$1', [alice.workspace])).rows[0].count, '1')
    })
    await t.test('the code shown on Get started connects an app and raises a finding', async () => {
      type Files = { name: string; code: string }[]
      // Read as the page reads it, so what is tested is exactly what people copy.
      const vite = await createServer({ configFile: false, logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } })
      const folder = await mkdtemp(join(tmpdir(), 'veycord-apps-'))
      const listening = await new Promise<ReturnType<typeof serve>>(resolve => { const server = serve({ fetch: gateway.fetch, hostname: '127.0.0.1', port: 0 }, () => resolve(server)) })
      const address = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`
      const node = (file: string, settings: string) => (cwd: string) => {
        const app = `const { reportFailedSignIn, reportSignIn } = await import('./${file}'); for (let i = 0; i < 5; i++) reportFailedSignIn('gale@example.test'); setTimeout(() => reportSignIn('gale@example.test'), 200); setTimeout(() => {}, 9000)`
        return execFile(process.execPath, [`--env-file=${settings}`, '--import', import.meta.resolve('tsx'), '--input-type=module', '-e', app], { cwd, env: { PATH: process.env.PATH } })
      }
      const apps: Record<string, (cwd: string, files: Files) => Promise<{ stderr: string }>> = {
        nextjs: node('lib/veycord.ts', '.env.local'),
        express: node('veycord.js', '.env'),
        other: (cwd, files) => execFile('bash', ['-ec', `for i in 1 2 3 4 5; do\n${files[0].code.replace('curl ', 'curl -sS --fail-with-body ')}\ndone`], { cwd, env: { PATH: process.env.PATH } }),
      }
      try {
        const { starterFiles, assistantText } = await vite.ssrLoadModule('/src/features/workspace/starter-code.ts') as { starterFiles: (kind: string, connection: object) => Files; assistantText: (kind: string) => string }
        for (const kind of ['nextjs', 'express', 'laravel', 'other']) { const text = assistantText(kind); assert.match(text, /login_failed/); assert.doesNotMatch(text, /vsc_|VEYCORD_(URL|KEY)=/) }
        await resetBudgets()
        await Promise.all(Object.entries(apps).map(async ([kind, run]) => {
          const app = `connect-${kind}`, cwd = join(folder, kind)
          const created = await alice.request('/api/workspace/v1/sources', { source: app, ttlHours: 2160 })
          assert.equal(created.status, 201)
          const files = starterFiles(kind, { origin: address, key: (await created.json()).data.token, app })
          await mkdir(cwd)
          await writeFile(join(cwd, 'package.json'), '{"type":"module"}')
          for (const file of files) if (/^[\w./-]+$/.test(file.name)) { await mkdir(dirname(join(cwd, file.name)), { recursive: true }); await writeFile(join(cwd, file.name), file.code) }
          const { stderr } = await run(cwd, files)
          assert.equal(stderr, '', `${kind} connects without a complaint`)
        }))
        const health = (await (await alice.request('/api/workspace/v1/source-health')).json()).data.sources as { source: string; lastReceivedAt: string | null }[]
        const findings = (await (await alice.request('/api/workspace/v1/findings')).json()).data as { source: string; ruleId: string }[]
        await admin.query("UPDATE public.events SET received_at=received_at-interval '3 days' WHERE workspace_id=$1 AND source='connect-express'", [alice.workspace])
        const quiet = ((await (await alice.request('/api/workspace/v1/source-health')).json()).data.sources as { source: string; lastReceivedAt: string | null; lastEventAt: string | null }[]).find(item => item.source === 'connect-express')!
        assert.equal(quiet.lastReceivedAt, null)
        assert.ok(quiet.lastEventAt, 'an app that is quiet for days still counts as connected')
        for (const kind of Object.keys(apps)) {
          assert.ok(health.find(item => item.source === `connect-${kind}`)?.lastReceivedAt, `${kind} shows as connected`)
          assert.deepEqual(findings.filter(item => item.source === `connect-${kind}`).map(item => item.ruleId).sort(), kind === 'other' ? ['VC-008'] : ['VC-008', 'VC-009'], `${kind} notices the guessing${kind === 'other' ? '' : ', and that it worked'}`)
          assert.equal((await admin.query('SELECT count(*)::int AS n FROM public.events WHERE workspace_id=$1 AND source=$2 AND host=$2', [alice.workspace, `connect-${kind}`])).rows[0].n, kind === 'other' ? 5 : 6, `${kind} loses nothing`)
        }
      } finally {
        await vite.close(); await new Promise(resolve => listening.close(resolve)); await rm(folder, { recursive: true, force: true })
      }
    })
    await t.test('deleting an account removes everything of that person and nothing of anyone else', async () => {
      const remove = async (body: unknown, args: string[] = []) => {
        const running = execFile(process.execPath, ['--import', 'tsx', 'db/identity/delete-account.ts', ...args], { env: env as NodeJS.ProcessEnv, timeout: 30_000 })
        running.child.stdin!.end(JSON.stringify(body))
        return running.then(({ stdout }) => ({ ok: true, text: stdout }), (error: { stderr: string }) => ({ ok: false, text: error.stderr }))
      }
      /** Every table in both schemas, so a table added later cannot be forgotten. */
      const find = async (values: string[]) => {
        const tables = (await admin.query("SELECT schemaname s, tablename t FROM pg_tables WHERE schemaname IN ('public','sentinel_identity')")).rows
        assert.ok(tables.length >= 30)
        const found: string[] = []
        for (const { s, t: name } of tables) if ((await admin.query(`SELECT 1 FROM ${s}."${name}" x WHERE EXISTS (SELECT 1 FROM unnest($1::text[]) v WHERE strpos(lower(x::text), lower(v)) > 0) LIMIT 1`, [values])).rowCount) found.push(name)
        return found.sort()
      }
      const email = 'alice@strangers.example.test'
      const join = (role: string, active = true) => admin.query('INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role,active) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,workspace_id) DO UPDATE SET role=$3,active=$4', [bob.ids.person, alice.workspace, role, active])
      await admin.query("INSERT INTO sentinel_identity.auth_failure_origins(day,workspace_id,country,failures) VALUES(current_date,$1,'ZA',2) ON CONFLICT DO NOTHING", [alice.workspace])
      await admin.query("INSERT INTO sentinel_identity.bug_reports(user_id,workspace_id,page,summary,details) VALUES($1,$3,'other','from alice',''),($2,$3,'other','from bob','')", [alice.ids.person, bob.ids.person, alice.workspace])
      await admin.query('UPDATE public.cases SET assignee_id=$1 WHERE workspace_id=$2', [alice.ids.person, bob.workspace])
      const everything = async () => Promise.all([rows(alice.workspace), rows(bob.workspace)])
      // Later steps raised another alert, and the server emails it by itself within seconds.
      await admin.query("UPDATE public.finding_alerts SET email_state='skipped'")
      const before = await everything()

      await join('viewer')
      const teammate = await remove({ email })
      assert.ok(!teammate.ok && teammate.text.includes('no other administrator'), teammate.text)
      await join('admin')
      const shared = JSON.parse((await remove({ email })).text).workspaces
      assert.deepEqual(shared.map((item: { deletes: boolean }) => item.deletes), [false], 'a workspace with another member is never deleted')
      assert.equal((await remove({ email, workspaces: [alice.workspace] }, ['--apply'])).ok, false, 'an approval from before someone joined is not used')
      await join('viewer', false)
      assert.equal((await remove({ email: 'nobody@strangers.example.test' })).ok, false)
      assert.equal((await remove({ email }, ['--apply'])).ok, false, 'deleting needs the workspaces from the preview')
      await admin.query('DELETE FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2', [bob.ids.person, alice.workspace])
      assert.deepEqual(await everything(), before, 'a preview or refusal changes nothing')

      await join('viewer', false)
      // Alice helps out in the workspace of Bob, which has to survive.
      await admin.query("INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES($1,$2,'admin')", [alice.ids.person, bob.workspace])
      await admin.query('INSERT INTO public.uptime_reads(workspace_id,user_id,read_at) VALUES($1,$2,now())', [bob.workspace, alice.ids.person])
      const plan = JSON.parse((await remove({ email })).text).workspaces as { workspaceId: string; deletes: boolean }[]
      assert.deepEqual(plan.filter(item => item.deletes).map(item => item.workspaceId), [alice.workspace])
      const done = await remove({ email, workspaces: [alice.workspace] }, ['--apply'])
      assert.ok(done.ok, done.text)
      const mine = [alice.workspace, alice.ids.person, email, alice.marker]
      assert.deepEqual(await find(mine), ['security_audit'], 'only security entries with the account number stay')
      const after = await rows(bob.workspace)
      for (const table of Object.keys(after)) if (!['public.audit_entries', 'public.cases', 'sentinel_identity.memberships', 'sentinel_identity.bug_reports', 'sentinel_identity.signup_invites'].includes(table)) assert.equal(after[table], before[1][table], table)
      assert.equal(after['public.audit_entries'].split(':')[0], before[1]['public.audit_entries'].split(':')[0], 'the log of the other workspace keeps every entry')
      assert.equal((await admin.query("SELECT workspace_id FROM sentinel_identity.bug_reports WHERE summary='from bob'")).rows[0].workspace_id, null)
      await resetBudgets()
      assert.equal((await bob.request('/api/workspace/v1/cases')).status, 200)
      assert.ok([401, 403].includes((await alice.request('/api/workspace/v1/events')).status), 'a signed-in browser stops working')
      assert.equal((await alice.send([alice.failedSignIn(900)])).status, 401, 'its keys stop working')
    })
  } finally {
    globalThis.fetch = realFetch
    await gateway.close()
    await fixture.close()
  }
})
