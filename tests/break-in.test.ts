import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { execFile as execCallback } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { Pool } from 'pg'
import { createGateway } from '../server/gateway.js'
import { identityFixture } from './helpers/identity-fixture.js'

const execFile = promisify(execCallback)
function totp(secret: string, step = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const letter of secret.replace(/=+$/, '')) bits += alphabet.indexOf(letter).toString(2).padStart(5, '0')
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + step))
  const digest = createHmac('sha1', Buffer.from((bits.match(/.{8}/g) ?? []).map(byte => parseInt(byte, 2)))).update(counter).digest()
  return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Attacks on a disposable local copy. Each one starts from something a real attacker could have: a password, a cookie, a key or nothing. */
test('break-in attempts against a disposable installation', { timeout: 120_000 }, async t => {
  try { await execFile('initdb', ['--version']); await execFile('pg_ctl', ['--version']) } catch {
    if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error('PostgreSQL binaries required in CI')
    t.skip('PostgreSQL binaries unavailable; break-in attempts not exercised'); return
  }
  const fixture = await identityFixture()
  const { admin, env } = fixture
  const origin = env.SENTINEL_AUTH_ORIGIN!
  const gateway = createGateway({ ...env, SENTINEL_COLLECTOR_ENABLED: 'true', SENTINEL_OPEN_SIGNUP: 'true', SENTINEL_OPEN_SIGNUP_DAILY_LIMIT: '5',
    SENTINEL_TURNSTILE_SITE_KEY: 'synthetic_site_key_000000', SENTINEL_TURNSTILE_SECRET: 'synthetic_turnstile_secret_000',
    SENTINEL_CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', SENTINEL_CLOUDFLARE_EMAIL_TOKEN: 'synthetic-email-token-0000000', SENTINEL_EMAIL_FROM: 'accounts@veycordsentinel.com' })
  const mail: { to: string; text: string }[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const target = input instanceof Request ? input.url : String(input)
    if (target.startsWith('https://challenges.cloudflare.com/')) return Response.json({ success: true, hostname: new URL(origin).hostname, action: String(init?.body).includes('reset-challenge') ? 'password-reset' : 'signup' })
    if (target.startsWith('https://api.cloudflare.com/')) { const message = JSON.parse(String(init?.body)); mail.push(message); return Response.json({ success: true, result: { delivered: [message.to] } }) }
    throw new Error('No outbound request is expected here')
  }
  const fresh = () => admin.query('TRUNCATE sentinel_identity."rateLimit",sentinel_identity.request_budget,sentinel_identity.workspace_budget,sentinel_identity.totp_codes_used')
  const letter = async (to: string, seen: number) => { for (let i = 0; i < 150 && mail.filter(item => item.to === to).length <= seen; i++) await new Promise(resolve => setTimeout(resolve, 20)); return mail.filter(item => item.to === to).at(-1)! }

  type Jar = Map<string, string>
  const jar = () => new Map<string, string>()
  const home = new WeakMap<Jar, string>()
  async function call(cookies: Jar, path: string, { body, method = body === undefined ? 'GET' : 'POST', headers = {}, raw }: { body?: unknown; method?: string; headers?: Record<string, string>; raw?: BodyInit } = {}) {
    const response = await gateway.fetch(new Request(origin + path, { method, headers: { cookie: [...cookies].map(pair => pair.join('=')).join('; '), ...(home.has(cookies) ? { 'x-veycord-workspace-id': home.get(cookies)! } : {}), ...(method === 'GET' ? {} : { origin, 'content-type': 'application/json' }), ...headers }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }))
    for (const cookie of response.headers.getSetCookie()) { const [name, ...value] = cookie.split(';')[0].split('='); cookies.set(name, value.join('=')) }
    return response
  }
  async function join(name: string) {
    const email = `${name}@targets.example.test`, password = `synthetic-password-${name}`, cookies = jar()
    const { termsVersion } = (await (await call(cookies, '/api/auth/config')).json()).data
    assert.equal((await call(cookies, '/api/auth/sign-up/email', { body: { email, name, password, workspaceName: `${name}-secret-workspace`, acceptedTerms: termsVersion, turnstileToken: 'synthetic' } })).status, 200)
    const confirm = (await letter(email, 0)).text.match(/code is (\d{8})/)![1]
    assert.equal((await call(cookies, '/api/auth/confirm-email', { body: { email, code: confirm } })).status, 200)
    assert.equal((await call(cookies, '/api/auth/sign-in/email', { body: { email, password } })).status, 200)
    const setup = await (await call(cookies, '/api/auth/two-factor/enable', { body: { password } })).json()
    const secret = new URL(setup.totpURI).searchParams.get('secret')!
    assert.equal((await call(cookies, '/api/auth/two-factor/verify-totp', { body: { code: totp(secret) } })).status, 200)
    const { data } = await (await call(cookies, '/api/session/v1')).json()
    return { email, password, secret, cookies, confirm, workspace: data.workspaces[0].workspaceId as string }
  }

  try {
    await admin.query('TRUNCATE sentinel_identity.open_signup_daily,sentinel_identity.verification_sends')
    const victim = await join('victim'); await fresh(); const thief = await join('thief'); await fresh()
    for (const person of [victim, thief]) home.set(person.cookies, person.workspace)
    const inside = (cookies: Jar, workspace = victim.workspace) => call(cookies, '/api/workspace/v1/events', { headers: { 'x-veycord-workspace-id': workspace } })
    const old = () => admin.query(`UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now()-interval '20 minutes' WHERE "userId"=(SELECT id FROM sentinel_identity."user" WHERE email=$1)`, [victim.email])
    assert.equal((await inside(victim.cookies)).status, 200, 'the victim is really signed in, so refusals below mean something')

    await t.test('a stolen password alone opens nothing', async () => {
      const cookies = jar()
      assert.equal((await call(cookies, '/api/auth/sign-in/email', { body: { email: victim.email, password: victim.password } })).status, 200)
      assert.ok(cookies.size > 0)
      assert.equal((await inside(cookies)).status, 401)
      assert.equal((await (await call(cookies, '/api/session/v1')).json()).data, null)
      for (const path of ['/api/auth/two-factor/enable', '/api/auth/change-password', '/api/auth/revoke-other-sessions']) {
        await fresh()
        assert.ok((await call(cookies, path, { body: { password: victim.password, currentPassword: victim.password, newPassword: 'attacker-password-1' } })).status >= 400, path)
      }
      // The half-finished sign-in cookie must not work under the name of the finished one.
      for (const value of cookies.values()) for (const name of victim.cookies.keys()) assert.equal((await inside(new Map([[name, value]]))).status, 401)
    })

    await t.test('an authenticator code cannot be guessed or used twice', async () => {
      await fresh()
      const cookies = jar(), body = { email: victim.email, password: victim.password }
      await call(cookies, '/api/auth/sign-in/email', { body })
      const halfway = new Map(cookies), code = totp(victim.secret)
      assert.equal((await call(cookies, '/api/auth/two-factor/verify-totp', { body: { code } })).status, 200)
      const second = jar(); await call(second, '/api/auth/sign-in/email', { body })
      assert.ok((await call(second, '/api/auth/two-factor/verify-totp', { body: { code } })).status >= 400, 'a code seen over a shoulder')
      assert.equal((await inside(second)).status, 401)
      assert.ok((await call(halfway, '/api/auth/two-factor/verify-totp', { body: { code } })).status >= 400, 'the same challenge again')
      assert.equal((await inside(halfway)).status, 401)
      const guesser = jar(); await fresh(); await call(guesser, '/api/auth/sign-in/email', { body })
      const statuses: number[] = []
      for (let i = 0; i < 14; i++) { await fresh(); statuses.push((await call(guesser, '/api/auth/two-factor/verify-totp', { body: { code: String(i).padStart(6, '0') } })).status) }
      assert.ok(statuses.every(status => status >= 400))
      await fresh()
      assert.ok((await call(guesser, '/api/auth/two-factor/verify-totp', { body: { code: totp(victim.secret, 1) } })).status >= 400, 'even the right code is refused after that many guesses')
      await admin.query('UPDATE sentinel_identity."twoFactor" SET "failedVerificationCount"=0,"lockedUntil"=NULL')
    })

    await t.test('a stolen cookie and password cannot swap the authenticator or the password', async () => {
      await fresh(); await old()
      const stolen = new Map(victim.cookies)
      const swap = await call(stolen, '/api/auth/two-factor/enable', { body: { password: victim.password } })
      const reply = await swap.text()
      assert.ok(swap.status >= 400, reply.slice(0, 60))
      assert.doesNotMatch(reply, /otpauth|backupCodes/)
      assert.equal((await call(stolen, '/api/auth/change-password', { body: { currentPassword: victim.password, newPassword: 'attacker-password-1' } })).status, 403)
      const codes = await admin.query('SELECT secret FROM sentinel_identity."twoFactor" t JOIN sentinel_identity."user" u ON u.id=t."userId" WHERE u.email=$1', [victim.email])
      assert.equal(codes.rowCount, 1)
      await fresh()
      assert.equal((await call(stolen, '/api/auth/two-factor/verify-totp', { body: { code: totp(victim.secret) } })).status, 200, 'the authenticator of the owner still works')
      await fresh()
      assert.equal((await call(stolen, '/api/auth/two-factor/enable', { body: { password: victim.password } })).status, 400, 'an enrolled account cannot start over, even with a fresh code')
    })

    await t.test('changed, unsigned or invented cookies are refused, and signing out ends a copied one', async () => {
      const [name, value] = [...victim.cookies].find(([key]) => key.includes('session_token'))!
      const [token, signature] = decodeURIComponent(value).split('.')
      const other = decodeURIComponent([...thief.cookies].find(([key]) => key.includes('session_token'))![1]).split('.')
      for (const forged of [token, `${token}.`, `${token}.${other[1]}`, `${other[0]}.${signature}`, `${token}.${Buffer.alloc(32).toString('base64')}`, 'undefined', '[object Object]', `${'a'.repeat(4000)}.${signature}`])
        assert.equal((await inside(new Map([[name, encodeURIComponent(forged)]]))).status, 401, forged.slice(0, 20))
      await fresh()
      const session = jar()
      await call(session, '/api/auth/sign-in/email', { body: { email: victim.email, password: victim.password } })
      assert.equal((await call(session, '/api/auth/two-factor/verify-totp', { body: { code: totp(victim.secret) } })).status, 200)
      const copied = new Map(session)
      assert.equal((await inside(copied)).status, 200)
      assert.equal((await call(session, '/api/auth/sign-out', { body: {} })).status, 200)
      assert.equal((await inside(copied)).status, 401)
    })

    await t.test('a reset link points only here, works once and signs everyone out', async () => {
      await fresh()
      const before = mail.filter(item => item.to === victim.email).length
      const forged = { host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http', forwarded: 'host=evil.example' }
      const ask = (extra: object) => call(jar(), '/api/auth/request-password-reset', { headers: forged, body: { email: victim.email, turnstileToken: 'reset-challenge', ...extra } })
      assert.equal((await ask({ redirectTo: 'https://evil.example/' })).status, 200)
      await new Promise(resolve => setTimeout(resolve, 300))
      assert.equal(mail.filter(item => item.to === victim.email).length, before, 'a request that names another website sends nothing')
      await fresh()
      assert.equal((await ask({})).status, 200)
      const { text } = await letter(victim.email, before)
      assert.doesNotMatch(text, /evil/)
      const link = text.match(/https?:\/\/\S+/)![0]
      assert.equal(new URL(link).origin, origin)
      const token = [...new URLSearchParams(new URL(link).hash.slice(1)).values()][0]
      const reset = (newPassword: string) => call(jar(), '/api/auth/reset-password', { body: { token, newPassword } })
      const results = await Promise.all([reset('synthetic-password-victim-2'), reset('attacker-password-22')])
      assert.equal(results.filter(result => result.status === 200).length, 1, 'two uses in the same moment')
      await fresh()
      assert.ok((await reset('attacker-password-33')).status >= 400)
      assert.equal((await inside(victim.cookies)).status, 401)
      const works: string[] = []
      for (const password of ['synthetic-password-victim-2', 'attacker-password-22', victim.password]) { await fresh(); if ((await call(jar(), '/api/auth/sign-in/email', { body: { email: victim.email, password } })).status === 200) works.push(password) }
      assert.equal(works.length, 1); assert.notEqual(works[0], victim.password)
      victim.password = works[0]
      await fresh(); victim.cookies.clear()
      await call(victim.cookies, '/api/auth/sign-in/email', { body: { email: victim.email, password: victim.password } })
      assert.equal((await call(victim.cookies, '/api/auth/two-factor/verify-totp', { body: { code: totp(victim.secret) } })).status, 200)
      assert.ok((await call(jar(), '/api/auth/confirm-email', { body: { email: victim.email, code: victim.confirm, newPassword: 'attacker-password-44' } })).status >= 400, 'an old confirmation code cannot set a password')
    })

    await t.test('extra fields in a form give no extra power', async () => {
      await fresh()
      const cookies = jar(), email = 'greedy@targets.example.test'
      const { termsVersion } = (await (await call(cookies, '/api/auth/config')).json()).data
      const response = await call(cookies, '/api/auth/sign-up/email', { body: { email, name: 'Greedy', password: 'synthetic-password-greedy', workspaceName: 'Greedy', acceptedTerms: termsVersion, turnstileToken: 'synthetic',
        id: 'chosen-id', role: 'admin', emailVerified: true, twoFactorEnabled: true, workspaceId: victim.workspace, workspace_id: victim.workspace, installationOwner: true, callbackURL: 'https://evil.example', image: 'https://evil.example/x.png', __proto__: { admin: true } } })
      assert.equal(response.status, 200)
      const row = (await admin.query('SELECT id,"emailVerified","twoFactorEnabled",image FROM sentinel_identity."user" WHERE email=$1', [email])).rows[0]
      assert.notEqual(row.id, 'chosen-id'); assert.equal(row.emailVerified, false); assert.notEqual(row.twoFactorEnabled, true); assert.equal(row.image, null)
      assert.equal((await admin.query('SELECT count(*) FROM sentinel_identity.memberships WHERE user_id=$1', [row.id])).rows[0].count, '0')
      assert.doesNotMatch((await letter(email, 0)).text, /evil/)
      await fresh()
      for (const role of ['owner', 'superadmin', '', null, ['admin'], { role: 'admin' }]) assert.equal((await call(thief.cookies, '/api/workspace/v1/invitations', { body: { email: 'x@targets.example.test', role } })).status, 400, String(role))
    })

    const signUp = async (cookies: Jar, email: unknown, extra: Record<string, unknown> = {}) => {
      const { termsVersion } = (await (await call(cookies, '/api/auth/config')).json()).data
      return call(cookies, '/api/auth/sign-up/email', { body: { email, name: 'Stranger', password: 'synthetic-password-stranger', workspaceName: 'Stranger', acceptedTerms: termsVersion, turnstileToken: 'synthetic', ...extra } })
    }
    await t.test('a confirmation code is only ever emailed to the exact address that signed up', async () => {
      await admin.query('TRUNCATE sentinel_identity.open_signup_daily')
      const owner = 'owner@targets.example.test', before = mail.length
      for (const odd of [`<${owner}>`, `Me <${owner}>`, `${owner}.`, `"${owner}"`, `(x)${owner}`, `x,${owner}`, `x;${owner}`, `${owner},thief@targets.example.test`, `${owner}\r\nBcc: thief@targets.example.test`, `${owner}%0abcc:thief@targets.example.test`,
        'owner@targets.example..test', '.owner@targets.example.test', 'owner..x@targets.example.test', 'owner@[127.0.0.1]', 'owner@127.0.0.1', 'owner@localhost', 'owner@targets.example\uFF0Etest', '\uFF4Fwner@targets.example.test', 'owner\u200b@targets.example.test',
        'r&d@targets.example.test', 'owner@targets.example.t1',
        [owner, 'thief@targets.example.test'], { to: owner }, null, 7]) {
        await fresh(); assert.equal((await signUp(jar(), odd)).status, 400, JSON.stringify(odd))
      }
      await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(mail.length, before, 'nothing was sent for any of them')
      await fresh(); const cookies = jar()
      assert.equal((await signUp(cookies, ' Owner@Targets.example.test ', { cc: 'thief@targets.example.test', bcc: 'thief@targets.example.test', to: 'thief@targets.example.test' })).status, 200)
      const code = (await letter(owner, 0)).text.match(/code is (\d{8})/)![1]
      assert.deepEqual(mail.slice(before).map(item => item.to), [owner])
      for (const response of [await signUp(jar(), 'other@targets.example.test')]) assert.ok(!(await response.text()).includes(code))
      // The code of one address opens no other, even in a browser with its own waiting account.
      const other = jar(); await fresh(); await signUp(other, 'another@targets.example.test'); await letter('another@targets.example.test', 0)
      for (const email of [owner, 'another@targets.example.test']) assert.equal((await call(other, '/api/auth/confirm-email', { body: { email, code } })).status, 400)
      assert.equal((await call(cookies, '/api/auth/confirm-email', { body: { email: owner, code } })).status, 200)
    })

    await t.test('someone who did get past the code would reach only an empty workspace of their own', async () => {
      await fresh(); await admin.query('TRUNCATE sentinel_identity.open_signup_daily')
      const intruder = await join('intruder'); await fresh()
      assert.notEqual(intruder.workspace, victim.workspace)
      assert.deepEqual((await admin.query('SELECT m.workspace_id,m.role FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id WHERE u.email=$1', [intruder.email])).rows, [{ workspace_id: intruder.workspace, role: 'admin' }])
      const session = await (await call(intruder.cookies, '/api/session/v1')).text()
      for (const secret of [victim.workspace, victim.email, 'victim-secret-workspace']) assert.ok(!session.includes(secret))
      home.set(intruder.cookies, intruder.workspace)
      for (const what of ['events', 'cases', 'findings', 'members', 'audit']) {
        const own = await (await call(intruder.cookies, `/api/workspace/v1/${what}`)).text()
        for (const secret of [victim.workspace, victim.email, thief.workspace, thief.email]) assert.ok(!own.includes(secret), what)
        const across = await call(intruder.cookies, `/api/workspace/v1/${what}`, { headers: { 'x-veycord-workspace-id': victim.workspace } })
        assert.ok(across.status >= 400 && !(await across.text()).includes(victim.email), what)
      }
      const limits = (await admin.query('SELECT max_events,max_cases FROM public.workspaces WHERE id=$1', [intruder.workspace])).rows
      if (limits.length) assert.ok(Number(limits[0].max_events) <= 50_000 && Number(limits[0].max_cases) <= 500)
      assert.equal((await inside(victim.cookies)).status, 200, 'the victim notices nothing')
    })

    await t.test('slow password guessing stops within a day, without locking out the owner or showing who has an account', async () => {
      const wait = () => admin.query('TRUNCATE sentinel_identity.request_budget')
      const guess = async (cookies: Jar, email: string, password: string) => { const reply = await call(cookies, '/api/auth/sign-in/email', { body: { email, password } }); return { status: reply.status, text: await reply.text() } }
      await admin.query('TRUNCATE sentinel_identity.password_failures')
      const known = new Map([...victim.cookies].filter(([name]) => name.endsWith('veycord_known')))
      assert.equal(known.size, 1, 'the browser that finished a sign-in is known')
      const answers: { status: number; text: string }[][] = []
      for (const email of [victim.email, 'nobody@targets.example.test']) {
        const seen: { status: number; text: string }[] = []
        for (let i = 0; i < 51; i++) { if (i % 9 === 0) await wait(); seen.push(await guess(jar(), i % 2 ? email : email.toUpperCase(), `wrong-password-number-${i}`)) }
        assert.deepEqual(seen.map(item => item.status), [...Array(50).fill(401), 429], email)
        answers.push(seen)
      }
      assert.deepEqual(answers[0], answers[1], 'an address without an account gets the same answers')
      await wait()
      assert.equal((await guess(jar(), victim.email, victim.password)).status, 429, 'even the right password waits, or the limit would confirm it')
      const thiefKnown = new Map([...thief.cookies].filter(([name]) => name.endsWith('veycord_known')))
      assert.equal((await guess(thiefKnown, victim.email, victim.password)).status, 429, 'the browser of someone else does not help')
      const [[name, value]] = [...known]
      assert.equal((await guess(new Map([[name, `${value.slice(0, -1)}${value.endsWith('0') ? '1' : '0'}`]]), victim.email, victim.password)).status, 429, 'an invented cookie does not help')
      assert.equal((await guess(new Map(known), victim.email, victim.password)).status, 200, 'the owner still gets in on a browser they used before')
      await wait()
      for (let i = 0; i < 21; i++) { if (i % 9 === 0) await wait(); const reply = await guess(new Map(known), victim.email, `wrong-password-number-${i}`); assert.equal(reply.status, i < 20 ? 401 : 429, `known browser ${i}`) }
      assert.equal((await admin.query("SELECT count(*)::int AS n FROM sentinel_identity.password_failures WHERE bucket LIKE '%@%' OR attempts>51")).rows[0].n, 0)
      await wait()
      const race = await Promise.all(Array.from({ length: 9 }, (_, i) => guess(jar(), 'race@targets.example.test', `wrong-password-number-${i}`)))
      assert.ok(race.every(item => item.status === 401))
      assert.deepEqual((await admin.query('SELECT attempts FROM sentinel_identity.password_failures ORDER BY attempts')).rows.map(row => row.attempts), [9, 20 + 1, 50 + 1, 50 + 1].sort((a, b) => a - b), 'guesses at the same moment are all counted')

      await admin.query("UPDATE sentinel_identity.password_failures SET started_at=now()-interval '25 hours'"); await wait()
      assert.equal((await guess(jar(), victim.email, victim.password)).status, 200, 'the limit ends after a day')
      await admin.query('UPDATE sentinel_identity.password_failures SET started_at=now(),attempts=51'); await wait()
      const seen = mail.filter(item => item.to === victim.email).length
      await admin.query('TRUNCATE sentinel_identity.password_reset_sends')
      assert.equal((await call(jar(), '/api/auth/request-password-reset', { body: { email: victim.email, turnstileToken: 'reset-challenge' } })).status, 200)
      const token = (await letter(victim.email, seen)).text.match(/reset-password=([A-Za-z0-9]{24})/)![1]
      const next = 'synthetic-password-after-lock'
      assert.equal((await call(jar(), '/api/auth/reset-password', { body: { token, newPassword: next } })).status, 200); victim.password = next
      assert.equal((await guess(jar(), victim.email, next)).status, 200, 'a reset by email ends the wait')
      assert.equal((await guess(new Map(known), victim.email, next)).status, 200, 'also on the browser of the owner')
      await fresh()
    })
    await t.test('nobody can delete an account without its authenticator and its password', async () => {
      const exists = async () => (await admin.query('SELECT count(*)::int AS n FROM sentinel_identity."user" WHERE email=ANY($1)', [[victim.email, thief.email]])).rows[0].n
      await admin.query('TRUNCATE sentinel_identity.open_signup_daily'); await fresh()
      for (const name of ['plan_account_deletion(text,uuid)', 'erase_account(text,uuid,uuid[],text)', 'require_own_recent_session(text,text)']) for (const role of ['sentinel_identity_app', 'sentinel_app']) assert.equal((await admin.query('SELECT has_function_privilege($1,$2,$3) AS may', [role, `sentinel_identity.${name}`, 'EXECUTE'])).rows[0].may, false, `${role} ${name}`)
      const target = await join('target');
      await admin.query(`INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role,active) SELECT id,$2,'viewer',false FROM sentinel_identity."user" WHERE email=$1`, [target.email, victim.workspace])
      await fresh(); home.set(target.cookies, target.workspace)
      const there = async () => (await admin.query('SELECT count(*)::int AS n FROM sentinel_identity."user" WHERE email=$1', [target.email])).rows[0].n
      const remove = (cookies: Jar, body: unknown) => call(cookies, '/api/auth/delete-account', { body })
      const right = { password: target.password, workspaces: [target.workspace] }
      const passwordOnly = jar(); assert.equal((await call(passwordOnly, '/api/auth/sign-in/email', { body: { email: target.email, password: target.password } })).status, 200)
      for (const cookies of [jar(), passwordOnly]) for (const path of ['/delete-account', '/delete-account/preview']) assert.equal((await call(cookies, `/api/auth${path}`, { body: right })).status, 403)
      await admin.query(`UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now()-interval '6 minutes' WHERE "userId"=(SELECT id FROM sentinel_identity."user" WHERE email=$1)`, [target.email])
      assert.equal((await remove(target.cookies, right)).status, 403, 'a stolen cookie is not enough after five minutes')
      await admin.query(`UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now() WHERE "userId"=(SELECT id FROM sentinel_identity."user" WHERE email=$1) AND "mfaVerifiedAt" IS NOT NULL`, [target.email])
      assert.equal((await call(target.cookies, '/api/auth/delete-account', { body: right, headers: { origin: 'https://evil.example.test' } })).status, 403)
      assert.equal((await remove(target.cookies, { ...right, password: 'wrong-password-here' })).status, 401)
      for (const workspaces of [[], [target.workspace, victim.workspace], [victim.workspace], [target.workspace, target.workspace]]) assert.equal((await remove(target.cookies, { ...right, workspaces })).status, 409, 'only what the preview listed')
      await fresh()
      for (const body of [{}, { password: target.password }, { ...right, workspaces: 'all' }, { ...right, workspaces: ["'; DROP TABLE users"] }, { ...right, password: { $ne: '' } }]) assert.equal((await remove(target.cookies, body)).status, 400)
      const shown = await (await call(target.cookies, '/api/auth/delete-account/preview', { body: { userId: 'someone-else', email: victim.email } })).text()
      assert.ok(shown.includes(target.workspace) && !shown.includes(victim.workspace), 'naming someone else changes nothing, and a workspace this person was removed from stays hidden')
      assert.equal(await there(), 1); assert.equal(await exists(), 2)
      await fresh()
      for (let i = 0; i < 19; i++) { if (i % 9 === 0) await fresh(); assert.equal((await remove(target.cookies, { ...right, password: `wrong-password-number-${i}` })).status, 401, String(i)) }
      await fresh()
      assert.equal((await remove(target.cookies, right)).status, 429, 'a stolen session cannot be used to guess the password')
      await admin.query('TRUNCATE sentinel_identity.password_failures')
      const seen = mail.filter(item => item.to === target.email).length
      const copied = new Map(target.cookies); home.set(copied, target.workspace)
      // A workspace at its limits, because deleting one is the slowest thing a person can ask for.
      await admin.query("INSERT INTO public.events(id,workspace_id,event_id,timestamp,event,source,host,severity,quota_bytes) SELECT gen_random_uuid(),$1,'full-'||n,now(),'Synthetic','synthetic','host.example.test','low',200 FROM generate_series(1,50000) n", [target.workspace])
      await admin.query("INSERT INTO public.audit_entries(id,workspace_id,action,actor,details) SELECT gen_random_uuid(),$1,'events.ingested','user','{}' FROM generate_series(1,100000) n", [target.workspace])
      const started = Date.now()
      const done = await remove(target.cookies, right)
      t.diagnostic(`deleting a full workspace took ${Date.now() - started} ms`)
      assert.equal(done.status, 200, await done.clone().text())
      assert.ok(done.headers.getSetCookie().length > 0 && done.headers.getSetCookie().every(cookie => /Max-Age=0/.test(cookie)))
      assert.match((await letter(target.email, seen)).text, /account was deleted/)
      assert.equal(await there(), 0); assert.equal(await exists(), 2)
      assert.equal((await admin.query('SELECT count(*)::int AS n FROM public.workspaces WHERE id=$1', [target.workspace])).rows[0].n, 0)
      assert.equal((await inside(copied, target.workspace)).status, 401, 'a copied cookie stops working')
      await fresh()
      assert.equal((await call(jar(), '/api/auth/sign-in/email', { body: { email: target.email, password: target.password } })).status, 401)
    })
    await t.test('hidden, renamed and disguised addresses lead nowhere', async () => {
      const hidden = ['/api/auth/update-user', '/api/auth/delete-user', '/api/auth/change-email', '/api/auth/two-factor/disable', '/api/auth/two-factor/generate-backup-codes', '/api/auth/two-factor/get-totp-uri', '/api/auth/two-factor/view-backup-codes', '/api/auth/two-factor/send-otp', '/api/auth/two-factor/verify-otp', '/api/auth/list-sessions', '/api/auth/get-session', '/api/auth/revoke-session', '/api/auth/revoke-sessions', '/api/auth/sign-in/social', '/api/auth/link-social', '/api/auth/callback/google', '/api/auth/verify-email', '/api/auth/admin/list-users', '/api/auth/ok', '/api/auth/error', '/api/auth/token', '/api/auth/jwks', '/api/auth/set-password', '/api/auth/unlink-account', '/api/auth/refresh-token', '/api/private/v1/events', '/api/private/v1/health', '/api/installation/v1/bug-reports', '/api/debug', '/api/.env', '/api/metrics', '/api/workspace/v1/../../private/v1/events']
      for (const path of hidden) for (const method of ['GET', 'POST']) {
        await fresh()
        const response = await call(thief.cookies, path, { method, ...(method === 'POST' ? { body: { password: thief.password } } : {}) })
        assert.ok(response.status >= 400 && response.status < 500, `${method} ${path}: ${response.status}`)
      }
      await fresh()
      for (const path of ['/api/workspace/v1//events', '/api/workspace/v1/events/', '/api/workspace/v1/%65vents', '/api/workspace/v1/events%2f', '/API/WORKSPACE/V1/EVENTS', '/api/workspace/v1/;/events', '/api/workspace/v1/events%00', '/api/workspace/v1\\events', '/api/workspace/v1/events.json'])
        assert.ok((await call(jar(), path)).status >= 400, path)
      for (const header of ['x-http-method-override', 'x-method-override', 'x-original-url', 'x-rewrite-url', 'x-forwarded-user', 'x-user-id', 'authorization']) {
        const response = await call(jar(), '/api/workspace/v1/events', { headers: { [header]: header === 'authorization' ? `Bearer ${env.SENTINEL_API_TOKEN}` : '/api/workspace/v1/events', 'x-veycord-workspace-id': victim.workspace } })
        assert.equal(response.status, 401, header)
      }
      assert.equal((await call(thief.cookies, '/api/workspace/v1/events', { headers: { 'x-veycord-workspace-id': `${thief.workspace}, ${victim.workspace}` } })).status, 400)
      assert.equal((await inside(thief.cookies)).status, 403)
    })

    await t.test('another website cannot act with the browser of a signed-in person', async () => {
      const attempt = { body: { title: 'planted', note: '' } }
      for (const from of ['https://evil.example', 'null', '', `${origin}.evil.example`, origin.replace('http', 'https') + '1', origin.replace('127.0.0.1', '127.0.0.1.evil.example')]) {
        assert.equal((await call(victim.cookies, '/api/workspace/v1/cases', { ...attempt, headers: { origin: from } })).status, 403, from)
        assert.equal((await call(victim.cookies, '/api/auth/sign-out', { body: {}, headers: { origin: from } })).status, 403, from)
      }
      assert.ok((await call(victim.cookies, '/api/workspace/v1/cases', { ...attempt, headers: { 'content-type': 'text/plain' } })).status >= 400, 'a plain form cannot carry JSON')
      const preflight = await call(victim.cookies, '/api/workspace/v1/cases', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })
      assert.equal(preflight.headers.get('access-control-allow-origin'), null)
      assert.equal((await (await call(victim.cookies, '/api/workspace/v1/cases')).text()).includes('planted'), false)
    })

    let key = ''
    const send = (body: unknown, headers: Record<string, string> = {}, raw?: BodyInit) => gateway.fetch(new Request(`${origin}/api/collector/v1/events`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers }, body: raw ?? JSON.stringify(body) }))
    const event = (extra: Record<string, unknown> = {}) => ({ eventId: randomUUID(), timestamp: new Date().toISOString(), event: 'auth.login', source: 'shop', host: 'web-01', severity: 'low', outcome: 'success', attributes: { category: 'web' }, ...extra })

    await t.test('a stolen event key cannot read anything', async () => {
      await fresh()
      const made = await call(thief.cookies, '/api/workspace/v1/sources', { body: { source: 'shop', ttlHours: 24 } })
      assert.equal(made.status, 201, await made.clone().text()); key = (await made.json()).data.token
      assert.equal((await send({ events: [event()] })).status, 202)
      for (const path of ['/api/workspace/v1/events', '/api/workspace/v1/sources', '/api/private/v1/events', '/api/session/v1', '/api/collector/v1/events', '/api/collector/v1/sources']) {
        const response = await gateway.fetch(new Request(origin + path, { headers: { authorization: `Bearer ${key}` } }))
        assert.ok(response.status >= 400 || (await response.json()).data === null, path)
      }
    })

    await t.test('poisoned events never crash the server or leak how it works', async () => {
      const deep = '{"events":'.repeat(3000) + '1' + '}'.repeat(3000)
      const bodies: [string, () => Promise<Response>][] = [
        ['NUL byte', () => send({ events: [event({ event: 'a\u0000b' })] })], ['NUL in attribute', () => send({ events: [event({ attributes: { category: 'web', note: 'x\u0000y' } })] })],
        ['broken character', () => send(null, {}, `{"events":[${JSON.stringify(event()).replace('web-01', '\\ud800')}]}`)], ['prototype', () => send(null, {}, `{"events":[${JSON.stringify(event()).replace('"category"', '"__proto__":{"admin":true},"category"')}]}`)],
        ['constructor', () => send({ events: [event({ attributes: { category: 'constructor', constructor: 'x', toString: 'y', hasOwnProperty: 'z' } })] })], ['deep nesting', () => send(null, {}, deep)], ['big', () => send(null, {}, 'x'.repeat(5_000_000))],
        ['compressed bomb', () => send(null, { 'content-encoding': 'gzip' }, gzipSync(Buffer.alloc(20_000_000, 32)))],
        ['SQL', () => send({ events: [event({ host: "x'; DROP TABLE events;--", event: "' OR 1=1 --" })] })],
      ]
      for (const [name, attack] of bodies) {
        await fresh()
        const response = await attack(), text = await response.text()
        assert.ok(response.status < 500 && response.status !== 429, `${name}: ${response.status} ${text.slice(0, 120)}`)
        assert.doesNotMatch(text, /node_modules|at \w+ \(|postgres|syntax error|relation "/i, name)
      }
      assert.equal(({} as Record<string, unknown>).admin, undefined)
      assert.equal((await call(thief.cookies, '/api/workspace/v1/events')).status, 200)
    })

    await t.test('searches and odd parameters cannot reach other rows or stall the database', async () => {
      // "\0" matters: the database refuses it, which must be the caller's mistake and not an outage.
      const queries = ["q=' OR '1'='1", 'q=%25', 'q=%5C', 'q=%00', `q=${'%25'.repeat(100)}a`, 'q=(a%2B)%2B$', 'limit=-1', 'limit=1e9', 'limit=NaN', 'offset=-5', 'cursor=abc', `cursor=${Buffer.from('{"id":"x"}').toString('base64url')}`, 'sort=id;DROP', 'severity[]=high', 'severity=__proto__', 'from=0&to=99999999999999', 'q=a&q=b', `workspaceId=${victim.workspace}`]
      for (const route of ['events', 'findings', 'cases', 'analytics', 'audit']) for (const query of queries) {
        await fresh()
        const started = performance.now(), response = await call(thief.cookies, `/api/workspace/v1/${route}?${query}`), text = await response.text()
        assert.ok(response.status < 500, `${route}?${query}: ${response.status} ${text.slice(0, 100)}`)
        assert.ok(performance.now() - started < 3000, `${route}?${query} was slow`)
        assert.ok(!text.includes(victim.workspace) || response.status >= 400)
      }
    })

    await t.test('replies are never kept by a shared cache, and refusals do not explain themselves', async () => {
      await fresh()
      for (const path of ['events', 'team', 'audit', 'sources', 'nope']) {
        const response = await call(thief.cookies, `/api/workspace/v1/${path}`)
        assert.match(response.headers.get('cache-control') ?? '', /no-store/, path)
      }
      await fresh()
      const wrong = async (email: string) => { const response = await call(jar(), '/api/auth/sign-in/email', { body: { email, password: 'wrong-password-12345' } }); return `${response.status} ${await response.text()}` }
      assert.equal(await wrong(victim.email), await wrong('nobody@targets.example.test'))
    })

    await t.test('taking over the database login of the app does not reach accounts or the machine', async () => {
      const app = new Pool({ connectionString: env.DATABASE_URL, ssl: false, max: 1 })
      try {
        const refused = ['SELECT * FROM sentinel_identity."user"', 'SELECT * FROM sentinel_identity.account', 'SELECT * FROM sentinel_identity.session', 'SELECT * FROM sentinel_identity."twoFactor"', "COPY (SELECT 1) TO PROGRAM 'id'", "SELECT pg_read_file('/etc/passwd')", 'CREATE ROLE evil SUPERUSER', 'SET ROLE postgres', 'ALTER TABLE public.events DISABLE ROW LEVEL SECURITY', 'DROP TABLE public.events', 'CREATE TABLE public.planted(x int)', 'CREATE FUNCTION public.planted() RETURNS int LANGUAGE sql AS \'SELECT 1\'', 'DELETE FROM public.audit_entries', 'UPDATE public.audit_entries SET action=\'x\'', 'SELECT rolpassword FROM pg_authid', "SELECT lo_import('/etc/passwd')", 'CREATE EXTENSION dblink']
        for (const statement of refused) await assert.rejects(app.query(statement), Error, statement)
        const seen = await app.query('SELECT count(*) FROM public.events').then(result => result.rows[0].count, () => 'refused')
        assert.ok(['0', 'refused'].includes(String(seen)), 'without a workspace no rows are visible')
      } finally { await app.end() }
    })
  } finally {
    globalThis.fetch = realFetch
    await gateway.close()
    await fixture.close()
  }
})
