import assert from 'node:assert/strict'
import { createServer, type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { isPublicAddress, monitorUrl, ownAddresses } from '../server/uptime/address.js'
import { createChecker, MAX_TRIAL_VISITS_PER_ADDRESS, MAX_VISITS_PER_ADDRESS, MAX_WORKSPACE_VISITS_PER_ADDRESS, visit, type CheckerParts, type CheckResult } from '../server/uptime/checker.js'
import { assertCheckerEnvironment, createCheckerApp, MAX_PARALLEL_CHECKS } from '../server/uptime/service.js'

const none = ownAddresses('none')
const PUBLIC = '93.184.215.14'
const answer = (status: number, location: string | null = null) => ({ status, location, certificateExpiresAt: null })
const checker = (parts: Partial<CheckerParts>) => createChecker(none, { resolve: async () => [PUBLIC], visit: async () => answer(200), online: async () => true, ...parts })
const failure = (code: string) => Object.assign(new Error('synthetic'), { code })

test('only plain public website addresses can be monitored', () => {
  assert.equal(monitorUrl('https://Shop.Example.com/health?a=1#top')?.href, 'https://shop.example.com/health?a=1')
  for (const bad of ['ftp://example.com', 'javascript:alert(1)', 'https://user:pw@example.com', 'https://example.com:8080', 'http://127.0.0.1', 'http://2130706433', 'http://0x7f.1', 'http://[::1]', 'http://localhost', 'http://postgres', 'http://db.internal', 'http://printer.local', 'https://example.com\\@evil.com', 'https://exa mple.com', ' https://example.com', `https://example.com/${'a'.repeat(500)}`, 42, null]) assert.equal(monitorUrl(bad), null, String(bad))
})

test('private, reserved and own addresses are never public', () => {
  const own = ownAddresses('8.8.4.4, 2a00:1450::1')
  for (const bad of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.17.0.1', '172.31.255.255', '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', 'fc00::1', 'fe80::1', '2001::1', '2002:7f00:1::', '2001:db8::1', '8.8.4.4', '2a00:1450::99', 'example.com', '']) assert.equal(isPublicAddress(bad, own), false, bad)
  for (const good of ['8.8.8.8', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(good, own), true, good)
  for (const missing of [undefined, '', '8.8.4.4,', 'example.com']) assert.throws(() => ownAddresses(missing), /SENTINEL_UPTIME_BLOCKED_ADDRESSES/)
})

test('the address that was checked is the address that is visited', async () => {
  const visited: string[] = []
  const lookups = [[PUBLIC], ['127.0.0.1']]
  const check = checker({ resolve: async () => lookups.shift()!, visit: async (_url, address) => { visited.push(address); return answer(200) } })
  assert.equal((await check('https://example.com')).outcome, 'up')
  assert.deepEqual(visited, [PUBLIC], 'the name is looked up once and the result is pinned')
  assert.deepEqual(await check('https://example.com'), { outcome: 'blocked', reason: 'private_address' })
  assert.equal(visited.length, 1, 'a private address is never contacted')
  assert.deepEqual(await checker({ resolve: async () => [PUBLIC, '10.0.0.1'] })('https://example.com'), { outcome: 'blocked', reason: 'private_address' })
})

test('every redirect is checked again', async () => {
  const visited: string[] = []
  const via = (location: string, addresses: Record<string, string[]> = {}) => checker({
    resolve: async host => addresses[host] ?? [PUBLIC],
    visit: async url => { visited.push(url.href); return url.hostname === 'example.com' ? answer(302, location) : answer(200) },
  })('https://example.com/start')
  assert.equal((await via('https://www.example.org/next')).outcome, 'up')
  assert.deepEqual(await via('http://inside.example.org/', { 'inside.example.org': ['169.254.169.254'] }), { outcome: 'blocked', reason: 'private_address' })
  for (const target of ['http://127.0.0.1/', 'http://[::1]/', 'https://www.example.org:5432/', 'file:///etc/passwd', 'http://localhost/', '//postgres/']) assert.deepEqual(await via(target), { outcome: 'blocked', reason: 'unsupported' }, target)
  assert.ok(visited.every(href => ['https://example.com/start', 'https://www.example.org/next'].includes(href)), visited.join())
  assert.deepEqual(await via('/start'), { outcome: 'down', reason: 'redirects', status: null, certificateExpiresAt: null })
})

test('answers and failures are told apart', async () => {
  for (const status of [200, 204, 304, 401, 403, 429]) assert.equal((await checker({ visit: async () => answer(status) })('https://example.com')).outcome, 'up', String(status))
  for (const status of [400, 404, 500, 503]) assert.deepEqual(await checker({ visit: async () => answer(status) })('https://example.com'), { outcome: 'down', reason: 'http_error', status, certificateExpiresAt: null })
  for (const [code, reason] of [['ECONNREFUSED', 'refused'], ['CERT_HAS_EXPIRED', 'certificate'], ['ERR_TLS_CERT_ALTNAME_INVALID', 'certificate'], ['DEPTH_ZERO_SELF_SIGNED_CERT', 'certificate'], ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'certificate'], ['ECONNRESET', 'connection']]) {
    const result = await checker({ visit: async () => { throw failure(code) } })('https://example.com')
    assert.equal(result.outcome === 'down' && result.reason, reason, code)
  }
  const slow = await checker({ timeoutMs: 20, visit: (_url, _address, signal) => new Promise((_done, fail) => { const wait = setTimeout(() => {}, 1000); signal.addEventListener('abort', () => { clearTimeout(wait); fail(signal.reason) }) }) })('https://example.com')
  assert.equal(slow.outcome === 'down' && slow.reason, 'timeout')
  let tries = 0
  assert.equal((await checker({ resolve: async () => [PUBLIC, '93.184.215.15'], visit: async () => { if (!tries++) throw failure('ECONNREFUSED'); return answer(200) } })('https://example.com')).outcome, 'up', 'a second address is tried')
  assert.deepEqual(await checker({ resolve: async () => ['2606:4700:4700::1111'], visit: async () => { throw failure('ENETUNREACH') } })('https://example.com'), { outcome: 'blocked', reason: 'ipv6_only' })
})

test('a connection that never reports back still ends', { timeout: 5000 }, async () => {
  const keepAlive = setTimeout(() => {}, 4000)
  const result = await checker({ timeoutMs: 20, visit: () => new Promise(() => {}) })('https://example.com')
  clearTimeout(keepAlive)
  assert.equal(result.outcome === 'down' && result.reason, 'timeout')
})

test('one address is visited a limited number of times a minute, whatever name leads there', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  let visits = 0
  const check = checker({ visit: async () => { visits++; return answer(200) } })
  for (let count = 0; count < MAX_VISITS_PER_ADDRESS; count++) assert.equal((await check(`https://n${count}.example.com`)).outcome, 'up')
  assert.deepEqual(await check('https://another.example.com'), { outcome: 'unknown' }, 'too many visits is not an outage')
  assert.equal(visits, MAX_VISITS_PER_ADDRESS)
  t.mock.timers.setTime(1_800_000_060_000)
  assert.equal((await check('https://another.example.com')).outcome, 'up')
})

test('trying out websites cannot use up the visits that saved websites need', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const check = checker({})
  for (let count = 0; count < MAX_TRIAL_VISITS_PER_ADDRESS; count++) assert.equal((await check('https://example.com', true)).outcome, 'up')
  assert.equal((await check('https://example.com', true)).outcome, 'unknown')
  assert.equal((await check('https://example.com')).outcome, 'up')
})

test('the first certificate to end counts, even before a redirect', async () => {
  const result = await checker({ visit: async url => url.hostname === 'example.com' ? { ...answer(301, 'https://www.example.com/'), certificateExpiresAt: '2027-01-01T00:00:00.000Z' } : { ...answer(200), certificateExpiresAt: '2027-06-01T00:00:00.000Z' } })('https://example.com')
  assert.equal(result.outcome === 'up' && result.certificateExpiresAt, '2027-01-01T00:00:00.000Z')
})

test('a server that switches protocols or hangs up does not hold a place', { timeout: 8000 }, async t => {
  for (const reply of ['HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n', '']) {
    const server = createServer(socket => { socket.on('error', () => {}); socket.once('data', () => socket.end(reply)) })
    const listening = await new Promise<boolean>(done => { server.once('error', () => done(false)); server.listen(0, '127.0.0.1', () => done(true)) })
    if (!listening && !process.env.CI) { t.skip('this sandbox cannot open a port'); return }
    const { port } = server.address() as AddressInfo
    await assert.rejects(visit(new URL('http://example.com/'), '127.0.0.1', AbortSignal.timeout(3000), port), (error: Error) => error.name !== 'TimeoutError' && error.name !== 'AbortError')
    server.close()
  }
})

test('a checker without a working connection blames nobody', async () => {
  assert.deepEqual(await checker({ online: async () => false, visit: async () => { throw failure('ECONNREFUSED') } })('https://example.com'), { outcome: 'unknown' })
})

test('the checker answers one narrow question', async () => {
  const waiting: ((result: CheckResult) => void)[] = []
  const app = createCheckerApp(url => url === 'wait' ? new Promise(done => { waiting.push(done) }) : Promise.resolve({ outcome: 'unknown' }))
  const ask = (body: string, type = 'application/json') => app.request('/check', { method: 'POST', headers: { 'content-type': type }, body })
  assert.equal((await ask('{"url":"https://example.com"}')).status, 200)
  assert.equal((await ask('{"url":"https://example.com"}', 'text/plain')).status, 415)
  assert.equal((await ask('{}')).status, 400)
  assert.equal((await ask(JSON.stringify({ url: 'a'.repeat(3000) }))).status, 413)
  assert.equal((await app.request('/')).status, 404)
  const held = Array.from({ length: MAX_PARALLEL_CHECKS }, () => ask('{"url":"wait"}'))
  while (waiting.length < MAX_PARALLEL_CHECKS) await new Promise(done => setImmediate(done))
  assert.equal((await ask('{"url":"wait"}')).status, 503)
  for (const done of waiting) done({ outcome: 'unknown' })
  assert.ok((await Promise.all(held)).every(response => response.status === 200))
  assert.equal((await ask('{"url":"https://example.com"}')).status, 200, 'finished checks free their place')
})

test('the checker refuses to start next to secrets', () => {
  assert.doesNotThrow(() => assertCheckerEnvironment({ PATH: '/bin', NODE_ENV: 'production', SENTINEL_HOST: '127.0.0.1', SENTINEL_PORT: '8787', SENTINEL_UPTIME_BLOCKED_ADDRESSES: '8.8.4.4' }))
  for (const name of ['DATABASE_URL', 'POSTGRES_PASSWORD', 'SENTINEL_AUTH_SECRET', 'SENTINEL_UPTIME_SECRET', 'PGPASSWORD']) assert.throws(() => assertCheckerEnvironment({ [name]: 'x' }), /must not receive/, name)
})

test('one workspace cannot use up the visits its neighbours at the same address need', async () => {
  const check = checker({})
  for (let count = 0; count < MAX_WORKSPACE_VISITS_PER_ADDRESS; count++) assert.equal((await check(`https://n${count}.example.com`, false, 'one')).outcome, 'up')
  assert.equal((await check('https://more.example.com', false, 'one')).outcome, 'unknown')
  assert.equal((await check('https://neighbour.example.com', false, 'two')).outcome, 'up')
  for (const group of ['three', 'four', 'five']) for (let count = 0; count < MAX_WORKSPACE_VISITS_PER_ADDRESS; count++) await check(`https://${group}${count}.example.com`, false, group)
  for (const outcome of [...Array<string>(6).fill('up'), 'unknown']) assert.equal((await check('https://late.example.com', false, 'late')).outcome, outcome, 'one complete check, with every redirect, is always kept for everyone')
})
