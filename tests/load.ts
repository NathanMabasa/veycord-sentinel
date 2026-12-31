/**
 * Load check on this computer only: a disposable database, invented accounts and events, and the real server process.
 * It never contacts another machine. Run it with `npm run test:load`; it takes about five minutes.
 * `LOAD_ONLY=busy` runs only the part where apps send events while people read, in about a minute.
 */
import { spawn, execFileSync } from 'node:child_process'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { collectorTokenHash, newCollectorToken } from '../server/collector-contract.js'
import { freePort, identityFixture } from './helpers/identity-fixture.js'

const PEOPLE = Number(process.env.LOAD_PEOPLE ?? 200), PER_WORKSPACE = 4, EVENTS = Number(process.env.LOAD_EVENTS ?? 2000)
const APPS = 3, SEND_EVERY = 10, SEND_FOR = 40, QUIET_APPS = 10_000, busyOnly = process.env.LOAD_ONLY === 'busy'
const PAGE = ['/summary', '/analytics', '/findings', '/events?limit=50', '/cases', '/source-health', '/attack-origins', '/uptime', '/endpoints']

function totp(secret: string) {
  let bits = ''
  for (const char of secret.replace(/=+$/, '')) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)))
  const digest = createHmac('sha1', Buffer.from(bits.match(/.{8}/g)!.map(byte => parseInt(byte, 2)))).update(counter).digest()
  return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

type Sample = { path: string; ms: number; status: number }
let samples: Sample[] = [], base = ''
class Person {
  cookies = new Map<string, string>()
  constructor(readonly email: string, readonly address: string, public workspaceId = '') {}
  async call(path: string, body?: unknown) {
    const started = performance.now()
    let status = 0, text = ''
    try {
      const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000),
        headers: { cookie: [...this.cookies].map(pair => pair.join('=')).join('; '), 'cf-connecting-ip': this.address, ...(this.workspaceId && path.startsWith('/api/workspace') ? { 'x-veycord-workspace-id': this.workspaceId } : {}), ...(body === undefined ? {} : { origin: base, 'content-type': 'application/json' }) },
      })
      status = response.status; text = await response.text()
      for (const cookie of response.headers.getSetCookie()) { const [name, value] = cookie.split(';')[0].split(/=(.*)/s); if (value) this.cookies.set(name, value); else this.cookies.delete(name) }
    } catch { /* status 0: no answer */ }
    samples.push({ path: path.replace(/^\/api\/(workspace\/v1)?/, '').split('?')[0], ms: performance.now() - started, status })
    return { status, text }
  }
  async signIn(password: string, secret: string) {
    await this.call('/api/auth/sign-in/email', { email: this.email, password })
    await this.call('/api/auth/two-factor/verify-totp', { code: totp(secret) })
  }
  async openPage() { await this.call('/api/session/v1'); await Promise.all(PAGE.map(path => this.call('/api/workspace/v1' + path))) }
}

/** One app that delivers ten events at a time, among them failed sign-ins that a rule looks at. */
async function deliver(token: string, address: string) {
  const started = performance.now()
  let status = 0
  try {
    const events = Array.from({ length: 10 }, (_, index) => ({ eventId: randomUUID(), timestamp: new Date().toISOString(), event: index % 2 ? 'Page opened' : 'Sign-in failed', severity: 'low', outcome: index % 2 ? 'success' : 'failure', attributes: { category: index % 2 ? 'web' : 'authentication' } }))
    const response = await fetch(`${base}/api/collector/v1/events`, { method: 'POST', signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'cf-connecting-ip': address }, body: JSON.stringify({ events }) })
    status = response.status; await response.text()
  } catch { /* status 0: no answer */ }
  samples.push({ path: 'delivery', ms: performance.now() - started, status })
}

const at = (sorted: number[], share: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0)
let failed = false
function cpuSeconds(pid: number) {
  return execFileSync('ps', ['-o', 'time=', '-p', String(pid)]).toString().trim().split(':').map(Number).reduce((total, part) => total * 60 + part, 0)
}
async function phase(name: string, pid: number, limitMs: number, work: () => Promise<unknown>) {
  samples = []
  const cpu = cpuSeconds(pid), started = performance.now()
  await work()
  const seconds = (performance.now() - started) / 1000, times = samples.map(sample => sample.ms).sort((a, b) => a - b)
  const bad = samples.filter(sample => sample.status !== 200 && !(sample.path === 'delivery' && sample.status === 202)), memory = Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)])) / 1024)
  const passed = !bad.length && at(times, .95) <= limitMs
  failed ||= !passed
  console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}: ${samples.length} requests in ${seconds.toFixed(0)}s, half under ${at(times, .5)} ms, 95% under ${at(times, .95)} ms (limit ${limitMs}), slowest ${at(times, 1)} ms, failed ${bad.length}, app ${memory} MB, app CPU ${(cpuSeconds(pid) - cpu).toFixed(1)}s`)
  const deliveries = samples.filter(sample => sample.path === 'delivery').map(sample => sample.ms).sort((a, b) => a - b)
  if (deliveries.length) console.log(`     deliveries: ${deliveries.length}, half under ${at(deliveries, .5)} ms, 95% under ${at(deliveries, .95)} ms, slowest ${at(deliveries, 1)} ms`)
  const kinds = bad.map(sample => `${sample.path} ${sample.status}`)
  for (const kind of new Set(kinds)) console.log(`     ${kind}: ${kinds.filter(item => item === kind).length}`)
}

const fixture = await identityFixture()
let child: ReturnType<typeof spawn> | undefined
try {
  const { env } = fixture, admin = await fixture.admin.connect(), password = randomBytes(24).toString('base64url')
  const port = await freePort(); base = `http://127.0.0.1:${port}`
  const runtime: Record<string, string | undefined> = { ...env, SENTINEL_PORT: String(port), SENTINEL_AUTH_ORIGIN: base, SENTINEL_TRUSTED_IP_HEADER: 'cf-connecting-ip', SENTINEL_COLLECTOR_ENABLED: 'true' }
  for (const key of ['DATABASE_ADMIN_URL', 'DATABASE_ADMIN_ALLOW_LOCAL_INSECURE', 'SENTINEL_APP_PASSWORD', 'SENTINEL_AUTH_RUNTIME_PASSWORD']) delete runtime[key]
  child = spawn(process.execPath, ['build/server/node.js'], { env: runtime as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'inherit'] })
  for (let attempt = 0; attempt < 100; attempt++) { if (await fetch(base + '/api/v1/health').then(response => response.ok, () => false)) break; await sleep(100) }

  // One account goes through the real enrolment. The others are copies with their own address, workspace and sessions.
  await fixture.operator('provision', { email: 'person0@example.test', password, name: 'Synthetic person', role: 'admin' })
  const first = new Person('person0@example.test', '198.51.100.1')
  await first.call('/api/auth/sign-in/email', { email: first.email, password })
  const enrol = JSON.parse((await first.call('/api/auth/two-factor/enable', { password, method: 'otp' })).text)
  const secret = new URL(enrol.totpURI).searchParams.get('secret')!
  if ((await first.call('/api/auth/two-factor/verify-totp', { code: totp(secret) })).status !== 200) throw new Error('Enrolment failed')
  await admin.query(`CREATE TEMP TABLE people AS SELECT n, 'load-'||n AS id, 'person'||n||'@example.test' AS email FROM generate_series(1,${PEOPLE}) n`)
  for (const [table, key, changes] of [['"user"', 'id', `jsonb_build_object('id',p.id,'email',p.email)`], ['account', '"userId"', `jsonb_build_object('id',p.id,'userId',p.id,'accountId',p.id)`], ['"twoFactor"', '"userId"', `jsonb_build_object('id',p.id,'userId',p.id)`]]) {
    await admin.query(`INSERT INTO sentinel_identity.${table} SELECT r.* FROM people p, sentinel_identity.${table} t, jsonb_populate_record(t, ${changes}) r WHERE t.${key}=(SELECT id FROM sentinel_identity."user" WHERE email='person0@example.test')`)
  }
  await admin.query(`CREATE TEMP TABLE spaces AS SELECT n, gen_random_uuid() AS id FROM generate_series(0,${Math.ceil(PEOPLE / PER_WORKSPACE) - 1}) n`)
  await admin.query(`INSERT INTO public.workspaces(id,name) SELECT id,'Load workspace '||n FROM spaces`)
  await admin.query(`INSERT INTO sentinel_identity.workspace_directory(workspace_id,name) SELECT id,'Load workspace '||n FROM spaces ON CONFLICT DO NOTHING`)
  await admin.query(`INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) SELECT p.id,s.id,'admin' FROM people p JOIN spaces s ON s.n=(p.n-1)/${PER_WORKSPACE}`)
  await admin.query(`INSERT INTO public.events(id,workspace_id,event_id,timestamp,event,source,host,event_user,src_ip,severity,outcome,raw,quota_bytes)
    SELECT gen_random_uuid(),s.id,'load-'||e,now()-(e||' minutes')::interval,'Synthetic sign-in refused','synthetic-'||e%6,'host-'||e%40||'.example.test','person-'||e%90,'203.0.113.'||e%250,(ARRAY['low','medium','high'])[1+e%3],'failure',repeat('synthetic ',30),700 FROM spaces s, generate_series(1,${EVENTS}) e`)
  // One workspace is close to its limit of 100,000 events, because that is where storing and reading are slowest.
  await admin.query(`INSERT INTO public.events(id,workspace_id,event_id,timestamp,received_at,event,source,host,severity,outcome,attributes,quota_bytes)
    SELECT gen_random_uuid(),s.id,'large-'||e,now()-e*interval '20 seconds',now()-e*interval '20 seconds','Synthetic page','app-'||e%3,'host-'||e%40,'low','success','{"category":"web"}',300 FROM spaces s, generate_series(1,85000) e WHERE s.n=0`)
  const spaces = (await admin.query<{ id: string }>('SELECT id FROM spaces ORDER BY n')).rows
  const tokens: string[] = []
  for (const space of spaces) for (let app = 0; app < APPS; app++) {
    const token = newCollectorToken(); tokens.push(token)
    await admin.query("INSERT INTO public.collector_credentials(id,workspace_id,source,token_hash,expires_at) VALUES ($1,$2,$3,$4,now()+interval '1 day')", [randomUUID(), space.id, `app-${app}`, collectorTokenHash(token)])
  }
  await admin.query('ANALYZE')
  const members = (await admin.query<{ email: string; workspace: string; n: number }>(`SELECT p.email,s.id AS workspace,p.n::int FROM people p JOIN spaces s ON s.n=(p.n-1)/${PER_WORKSPACE} ORDER BY p.n`)).rows
  admin.release()
  const people = members.map(row => new Person(row.email, `198.18.${row.n >> 8}.${row.n & 255}`, row.workspace))
  console.log(`${PEOPLE} people in ${Math.ceil(PEOPLE / PER_WORKSPACE)} workspaces, ${PEOPLE / PER_WORKSPACE * EVENTS} events`)

  const spread = (seconds: number, work: (person: Person) => Promise<unknown>) => Promise.all(people.map(async (person, index) => { await sleep(index / people.length * seconds * 1000); await work(person) }))
  const pid = child.pid!
  await phase('everyone signs in within a minute', pid, 1500, () => spread(60, person => person.signIn(password, secret)))
  if (!busyOnly) {
  await sleep(61_000)
  await phase('everyone opens a page and refreshes it for a minute', pid, 500, () => spread(20, async person => { for (let round = 0; round < 3; round++) { await person.openPage(); await sleep(15_000) } }))
  await sleep(61_000)
  await phase('everyone opens the app in the same two seconds', pid, 3000, () => spread(2, person => person.openPage()))
  await sleep(61_000)
  }
  await phase(`${tokens.length} apps send ${tokens.length * 10 / SEND_EVERY} events a second while everyone reads`, pid, 500, () => Promise.all([
    spread(20, async person => { await person.openPage(); await sleep(15_000); await person.openPage() }),
    ...tokens.map(async (token, index) => { await sleep(index / tokens.length * SEND_EVERY * 1000); for (let round = 0; round < SEND_FOR / SEND_EVERY; round++) { await Promise.all([deliver(token, `198.19.${index >> 8}.${index & 255}`), sleep(SEND_EVERY * 1000)]) } }),
  ]))
  await fixture.admin.query(`WITH w AS (INSERT INTO public.workspaces(id,name) SELECT gen_random_uuid(),'Quiet '||n FROM generate_series(1,$1::int/5) n RETURNING id)
    INSERT INTO public.collector_credentials(id,workspace_id,source,token_hash,created_at,expires_at,window_start)
    SELECT gen_random_uuid(),w.id,'app-'||n,md5(w.id::text||n)||md5(n||w.id::text),now()-interval '30 days',now()+interval '50 days',now()-interval '8 days' FROM w, generate_series(1,5) n`, [QUIET_APPS])
  for (const [name, limitMs] of [['every one of them just went quiet', 4000], ['nothing is new', 1500]] as const) {
    const started = performance.now()
    await fixture.admin.query('SELECT * FROM public.raise_connection_alerts()')
    const ms = Math.round(performance.now() - started)
    failed ||= ms > limitMs
    console.log(`${ms > limitMs ? 'FAIL' : 'ok  '} looking for quiet apps among ${QUIET_APPS.toLocaleString('en')} when ${name}: ${ms} ms (limit ${limitMs})`)
  }
} finally {
  if (child && child.exitCode === null) { const stopped = new Promise(resolve => child!.once('exit', resolve)); child.kill('SIGTERM'); await stopped }
  await fixture.close()
}
console.log(failed ? 'LOAD-FAILED' : 'LOAD-PASSED')
process.exitCode = failed ? 1 : 0
