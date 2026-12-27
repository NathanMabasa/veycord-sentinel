import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { execFile as execCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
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
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex').toUpperCase()

/** Runs against a disposable local database with invented people. No request leaves this computer: every outside service is replaced below. */
test('people can replace an authenticator and recovery codes, and hear about changes to their sign-in', { timeout: 120_000 }, async t => {
  try { await execFile('initdb', ['--version']); await execFile('pg_ctl', ['--version']) } catch {
    if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error('PostgreSQL binaries required in CI')
    t.skip('PostgreSQL binaries unavailable'); return
  }
  const fixture = await identityFixture()
  const { admin, env } = fixture
  const origin = env.SENTINEL_AUTH_ORIGIN!
  const gateway = createGateway({ ...env, SENTINEL_OPEN_SIGNUP: 'true', SENTINEL_OPEN_SIGNUP_DAILY_LIMIT: '5',
    SENTINEL_TURNSTILE_SITE_KEY: 'synthetic_site_key_000000', SENTINEL_TURNSTILE_SECRET: 'synthetic_turnstile_secret_000',
    SENTINEL_CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', SENTINEL_CLOUDFLARE_EMAIL_TOKEN: 'synthetic-email-token-0000000', SENTINEL_EMAIL_FROM: 'accounts@veycordsentinel.com' })
  const LEAKED = 'correct horse battery staple', PADDED = 'an unused padding password'
  const asked: string[] = []
  let leakListDown = false
  const mail: { to: string; subject: string; text: string }[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const target = input instanceof Request ? input.url : String(input)
    if (target.startsWith('https://challenges.cloudflare.com/')) return Response.json({ success: true, hostname: new URL(origin).hostname, action: String(init?.body).includes('reset-challenge') ? 'password-reset' : 'signup' })
    if (target.startsWith('https://api.pwnedpasswords.com/range/')) {
      asked.push(target)
      if (leakListDown) throw new Error('down')
      // The padding line has the count 0, as the real list sends it.
      return new Response(`${'0'.repeat(35)}:3\r\n${[LEAKED].filter(item => target.endsWith(sha1(item).slice(0, 5))).map(item => `${sha1(item).slice(5)}:4021\r\n`).join('')}${sha1(PADDED).slice(5)}:0`)
    }
    throw new Error('No outbound request is expected here')
  }
  const sendMail = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    if (!String(input instanceof Request ? input.url : input).startsWith('https://api.cloudflare.com/')) return sendMail(input, init)
    const message = JSON.parse(String(init?.body)); mail.push(message)
    return Response.json({ success: true, result: { delivered: [message.to] } })
  }
  /** Clears the per-minute limits, which other tests cover, so that this one does not have to wait for them. */
  const fresh = () => admin.query('TRUNCATE sentinel_identity."rateLimit",sentinel_identity.request_budget,sentinel_identity.workspace_budget,sentinel_identity.totp_codes_used')

  type Jar = Map<string, string>
  type Answer = { status: number; body: { data: { codes: string[]; uri: string; change: string }; error: { code: string } } }
  const jar = (): Jar => new Map()
  async function call(cookies: Jar, path: string, body?: unknown) {
    const response = await gateway.fetch(new Request(origin + path, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: [...cookies].map(pair => pair.join('=')).join('; '), ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }))
    for (const cookie of response.headers.getSetCookie()) { const [name, ...value] = cookie.split(';')[0].split('='); cookies.set(name, value.join('=')) }
    return response
  }
  const post = async (cookies: Jar, path: string, body: unknown): Promise<Answer> => { const response = await call(cookies, `/api/auth${path}`, body); return { status: response.status, body: await response.json() } }
  const signedIn = async (cookies: Jar) => (await (await call(cookies, '/api/session/v1')).json()).data
  const count = (to: string, subject: string) => mail.filter(item => item.to === to && item.subject === subject).length
  const letters = async (to: string, subject: string, least = 1) => { for (let i = 0; i < 150 && count(to, subject) < least; i++) await new Promise(resolve => setTimeout(resolve, 20)); return count(to, subject) }
  const joining = async () => ((await (await call(jar(), '/api/auth/config')).json()).data.termsVersion as string)

  async function join(name: string) {
    await fresh()
    const email = `${name}@people.example.test`, password = `synthetic-password-${name}`, cookies = jar()
    assert.equal((await post(cookies, '/sign-up/email', { email, name, password, workspaceName: `${name} workspace`, acceptedTerms: await joining(), turnstileToken: 'synthetic' })).status, 200)
    const code = () => mail.filter(item => item.to === email).at(-1)?.text.match(/code is (\d{8})/)?.[1]
    for (let i = 0; i < 150 && !code(); i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal((await post(cookies, '/confirm-email', { email, code: code() })).status, 200)
    assert.equal((await post(cookies, '/sign-in/email', { email, password })).status, 200)
    const setup = await (await call(cookies, '/api/auth/two-factor/enable', { password })).json()
    const secret = new URL(setup.totpURI).searchParams.get('secret')!
    assert.equal((await post(cookies, '/two-factor/verify-totp', { code: totp(secret) })).status, 200)
    return { email, password, secret, cookies }
  }
  async function signIn(person: { email: string; password: string }, proof: { totp?: string; recovery?: string }, cookies = jar()) {
    await fresh()
    assert.equal((await post(cookies, '/sign-in/email', { email: person.email, password: person.password })).status, 200)
    const { status } = proof.recovery ? await post(cookies, '/two-factor/verify-backup-code', { code: proof.recovery }) : await post(cookies, '/two-factor/verify-totp', { code: proof.totp })
    return { cookies, status }
  }

  try {
    await admin.query('TRUNCATE sentinel_identity.open_signup_daily,sentinel_identity.verification_sends')
    const owner = await join('owner'), other = await join('other')
    const stored = async () => (await admin.query('SELECT f.secret,f."backupCodes" FROM sentinel_identity."twoFactor" f JOIN sentinel_identity."user" u ON u.id=f."userId" WHERE u.email=$1', [owner.email])).rows
    const verifiedAgo = (minutes: number) => admin.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now()-make_interval(mins=>$1)', [minutes])
    let codes: string[] = []
    const freshCode = async () => codes.shift()!

    await t.test('new recovery codes need a fresh check and the password, and end the old ones', async () => {
      assert.equal((await post(jar(), '/recovery-codes', { password: owner.password })).status, 403, 'nobody is signed in')
      await verifiedAgo(6)
      for (const path of ['/recovery-codes', '/authenticator/start']) assert.equal((await post(owner.cookies, path, { password: owner.password })).body.error.code, 'FRESH_MFA_REQUIRED')
      await fresh(); assert.equal((await post(owner.cookies, '/two-factor/verify-totp', { code: totp(owner.secret) })).status, 200)
      for (const path of ['/recovery-codes', '/authenticator/start']) assert.equal((await post(owner.cookies, path, { password: 'not-the-password' })).body.error.code, 'PASSWORD_REJECTED')
      const first = (await post(owner.cookies, '/recovery-codes', { password: owner.password })).body.data.codes
      codes = (await post(owner.cookies, '/recovery-codes', { password: owner.password })).body.data.codes
      assert.equal(new Set([...first, ...codes]).size, 20)
      assert.ok(!JSON.stringify(await stored()).includes(codes[0]), 'stored encrypted')
      assert.equal((await signIn(owner, { recovery: first[0] })).status, 401, 'an old code no longer works')
      assert.equal((await signIn(owner, { recovery: codes[0] })).status, 200)
      assert.equal((await signIn(owner, { recovery: codes[0] })).status, 401, 'each works once')
      assert.equal(await letters(owner.email, 'Your recovery codes were replaced', 2), 2)
      assert.equal(await letters(owner.email, 'A recovery code was used on your account'), 1)
      assert.ok(!mail.some(item => codes.some(code => item.text.includes(code))), 'codes are never emailed')
    })

    await t.test('wrong passwords are limited here too', async () => {
      await verifiedAgo(0)
      let last = ''
      for (let index = 0; index < 21; index++) { await fresh(); last = (await post(owner.cookies, '/authenticator/start', { password: 'not-the-password' })).body.error.code }
      assert.equal(last, 'PASSWORD_ATTEMPTS')
      assert.equal((await post(owner.cookies, '/recovery-codes', { password: owner.password })).body.error.code, 'PASSWORD_ATTEMPTS')
      await admin.query('TRUNCATE sentinel_identity.password_failures')
    })

    await t.test('after losing a phone, a recovery code is enough to set up a new one', async () => {
      const { cookies, status } = await signIn(owner, { recovery: codes[1] }); assert.equal(status, 200)
      const before = await stored()
      const start = await post(cookies, '/authenticator/start', { password: owner.password }); assert.equal(start.status, 200)
      const { uri, change } = start.body.data, secret = new URL(uri).searchParams.get('secret')!
      assert.notEqual(secret, owner.secret); assert.ok(!('codes' in start.body.data), 'recovery codes come once the new one works')
      const confirm = async (who: Jar, code: string, sealed: unknown = change) => { await fresh(); return post(who, '/authenticator/confirm', { change: sealed, code }) }
      assert.equal((await confirm(cookies, totp(secret) === '000000' ? '000001' : '000000')).status, 400)
      assert.equal((await confirm(cookies, totp(owner.secret))).status, 400, 'a code from the old one proves nothing')
      assert.equal((await confirm(other.cookies, totp(secret))).status, 400, 'someone else cannot finish it')
      assert.equal((await confirm(owner.cookies, totp(secret))).status, 400, 'nor can another browser of the same person')
      assert.equal((await confirm(jar(), totp(secret))).status, 403, 'nor can someone who is not signed in')
      for (const altered of [`${change.slice(0, -4)}0000`, '', null, 5, 'x'.repeat(5000)]) assert.equal((await confirm(cookies, totp(secret), altered)).status, 400)
      assert.deepEqual(await stored(), before, 'nothing changes until the new one is proven')
      const second = (await post(cookies, '/authenticator/start', { password: owner.password })).body.data
      const done = await confirm(cookies, totp(secret)); assert.equal(done.status, 200)
      assert.equal(done.body.data.codes.length, 10)
      assert.equal((await confirm(cookies, totp(secret, 1))).status, 400, 'a finished change cannot be used again')
      assert.equal((await confirm(cookies, totp(new URL(second.uri).searchParams.get('secret')!), second.change)).status, 400, 'nor can one that was started earlier')
      assert.equal(await signedIn(owner.cookies), null, 'other browsers are signed out')
      assert.equal((await signedIn(cookies)).mfa, true)
      assert.equal((await signedIn(other.cookies)).email, other.email, 'other people are not')
      assert.equal((await signIn(owner, { totp: totp(owner.secret) })).status, 401, 'the lost phone no longer works')
      assert.equal((await signIn(owner, { recovery: codes[2] })).status, 401, 'nor do its recovery codes')
      assert.equal((await signIn(owner, { recovery: done.body.data.codes[0] })).status, 200)
      codes = done.body.data.codes.slice(1)
      assert.equal((await signIn(owner, { totp: totp(secret) })).status, 200)
      assert.equal(await letters(owner.email, 'Your authenticator was replaced'), 1)
      assert.match(mail.find(item => item.subject === 'Your authenticator was replaced')!.text, /ask the administrator of this installation to reset your authenticator/, 'the owner cannot do it with an authenticator that no longer works')
    })

    await t.test('a change that was started ends after ten minutes', async () => {
      const { cookies } = await signIn(other, { totp: totp(other.secret) }); await fresh()
      const { uri, change } = (await post(cookies, '/authenticator/start', { password: other.password })).body.data
      const realNow = Date.now, later = realNow() + 11 * 60_000
      Date.now = () => later
      try { assert.equal((await post(cookies, '/authenticator/confirm', { change, code: totp(new URL(uri).searchParams.get('secret')!) })).body.error.code, 'CODE_REJECTED') } finally { Date.now = realNow }
      await fresh(); assert.equal((await post(cookies, '/authenticator/confirm', { change, code: '1' })).status, 400)
    })

    await t.test('a request already on its way does nothing once its session has ended', async () => {
      const { cookies } = await signIn(other, { totp: totp(other.secret) }); await fresh()
      const row = async () => (await admin.query('SELECT f."backupCodes",f."userId" FROM sentinel_identity."twoFactor" f JOIN sentinel_identity."user" u ON u.id=f."userId" WHERE u.email=$1', [other.email])).rows[0]
      const before = await row(), blocker = await admin.connect()
      let late: Promise<Answer>
      try {
        await blocker.query('BEGIN'); await blocker.query('SELECT 1 FROM sentinel_identity."twoFactor" WHERE "userId"=$1 FOR UPDATE', [before.userId])
        late = post(cookies, '/recovery-codes', { password: other.password })
        let waiting = false
        for (let i = 0; i < 200 && !waiting; i++) { waiting = (await admin.query('SELECT 1 FROM pg_locks WHERE NOT granted')).rowCount! > 0; await new Promise(resolve => setTimeout(resolve, 10)) }
        assert.ok(waiting, 'the request waits for the lock')
        await blocker.query('DELETE FROM sentinel_identity.session WHERE "userId"=$1', [before.userId]); await blocker.query('COMMIT')
      } finally { blocker.release() }
      assert.equal((await late).status, 409)
      assert.deepEqual(await row(), before)
      other.cookies = (await signIn(other, { totp: totp(other.secret) }, other.cookies)).cookies
    })

    await t.test('one account cannot send emails without end', async () => {
      const { cookies } = await signIn(owner, { recovery: await freshCode() })
      let refused = 0
      for (let index = 0; index < 11; index++) { await fresh(); if ((await post(cookies, '/recovery-codes', { password: owner.password })).body.error?.code === 'CHANGE_LIMIT') refused++ }
      assert.ok(refused > 0 && count(owner.email, 'Your recovery codes were replaced') <= 10)
      // Someone who got in could use the count up, so the reset that throws them out also gives it back to the owner.
      const { clearPasswordFailures } = await import('../server/identity/password-limit.js')
      await clearPasswordFailures(admin as never, fixture.env.SENTINEL_AUTH_SECRET!, owner.email)
      await fresh(); assert.equal((await post(cookies, '/recovery-codes', { password: owner.password })).status, 200)
    })

    await t.test('a new browser is announced once, a known one is not', async () => {
      const subject = 'New sign-in to your account'
      assert.equal(count(owner.email, subject) > 0, true)
      const third = await join('third')
      assert.equal(count(third.email, subject), 0, 'setting up the account is not a new sign-in')
      const { cookies, status } = await signIn(third, { totp: totp(third.secret) }); assert.equal(status, 200)
      assert.equal(await letters(third.email, subject), 1)
      assert.equal((await signIn(third, { totp: totp(third.secret) }, cookies)).status, 200)
      await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(count(third.email, subject), 1)
    })

    await t.test('passwords known from leaks are refused, without sending them anywhere', async () => {
      await verifiedAgo(0); await fresh(); asked.length = 0
      const change = (newPassword: string, currentPassword = other.password) => post(other.cookies, '/change-password', { currentPassword, newPassword })
      assert.equal((await change(LEAKED)).body.error.code, 'PASSWORD_LEAKED')
      assert.equal((await post(jar(), '/sign-up/email', { email: 'new@people.example.test', name: 'New', password: LEAKED, workspaceName: 'New', acceptedTerms: await joining(), turnstileToken: 'synthetic' })).body.error.code, 'PASSWORD_LEAKED')
      assert.equal((await admin.query('SELECT 1 FROM sentinel_identity."user" WHERE email=$1', ['new@people.example.test'])).rowCount, 0)
      assert.deepEqual(asked, Array(2).fill(`https://api.pwnedpasswords.com/range/${sha1(LEAKED).slice(0, 5)}`), 'only the first five characters of a hash leave')
      for (const extra of [{ code: 'x' }, { decline: true }]) assert.equal((await post(other.cookies, '/change-password', { currentPassword: other.password, newPassword: LEAKED, ...extra })).body.error.code, 'PASSWORD_LEAKED', 'extra fields do not switch the check off')
      assert.equal((await change(PADDED)).status, 200, 'a padding line is not a leak')
      // A refused password must not use up the one link someone has.
      await fresh(); assert.equal((await post(jar(), '/request-password-reset', { email: other.email, turnstileToken: 'reset-challenge' })).status, 200)
      const link = () => mail.filter(item => item.to === other.email).map(item => item.text.match(/reset-password=([A-Za-z0-9]{24})/)?.[1]).find(Boolean)
      for (let i = 0; i < 150 && !link(); i++) await new Promise(resolve => setTimeout(resolve, 20))
      assert.equal((await post(jar(), '/reset-password', { token: link(), newPassword: LEAKED, code: 'x', decline: true })).body.error.code, 'PASSWORD_LEAKED')
      assert.equal((await post(jar(), '/reset-password', { token: link(), newPassword: `${PADDED} two` })).status, 200)
      other.cookies = (await signIn({ email: other.email, password: `${PADDED} two` }, { totp: totp(other.secret) })).cookies; await fresh()
      await verifiedAgo(0); leakListDown = true
      assert.equal((await change(LEAKED, `${PADDED} two`)).status, 200, 'an unreachable list never stops anyone')
    })
  } finally { globalThis.fetch = realFetch; await gateway.close(); await fixture.close() }
})
