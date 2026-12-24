import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { spawn, execFile as execFileCallback } from 'node:child_process'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { Pool } from 'pg'
import type { EventInput } from '../server/data-model.js'
import { buildCountryLookup } from '../server/geo/country-lookup.js'
import { CaseConflictError, PostgresStore, StoreNotFoundError, StoreQuotaError, StoreInputError, StorageOperationError } from '../server/storage/postgres-store.js'
import { exerciseCollectorIntegration } from './collector-integration.js'

const execFile = promisify(execFileCallback)

type RetentionRun = { mode: string; failedWorkspaces: number; workspaces: ({ workspaceId: string; eligibleEvents: number; heldEvents: number; deletedEvents: number } | { workspaceId: string; error: string })[] }
function retentionFor(run: RetentionRun, workspaceId: string) {
  const entry = run.workspaces.find((workspace) => workspace.workspaceId === workspaceId)
  assert.ok(entry && !('error' in entry), `retention result missing for ${workspaceId}`)
  return entry as { workspaceId: string; eligibleEvents: number; heldEvents: number; deletedEvents: number }
}

function runningInCi(): boolean {
  return /^(1|true)$/i.test(process.env.CI ?? '') || process.env.GITHUB_ACTIONS === 'true'
}

async function startPostgres(dataDir: string, logFile: string, port: number): Promise<void> {
  try {
    await execFile('pg_ctl', [
      '-D', dataDir, '-l', logFile,
      '-o', `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`,
      '-w', 'start',
    ])
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    let serverLog = '(PostgreSQL log unavailable)'
    try {
      serverLog = (await readFile(logFile, 'utf8')).slice(-12_000)
    } catch {
      // Preserve the startup failure if the log could not be read.
    }
    throw new Error(`Disposable PostgreSQL startup failed (${code ?? 'unknown error'}). Last server log output, capped at 12000 characters:\n${serverLog}`)
  }
}

test('database connections require verified TLS remotely or an explicit loopback-only override', async () => {
  const workspaceId = randomUUID()
  assert.throws(
    () => new PostgresStore({ connectionString: 'postgresql://sentinel_app:secret@db.example.test/veycord?sslmode=require', workspaceId }),
    /Database connection configuration is invalid/,
  )
  assert.throws(
    () => new PostgresStore({ connectionString: 'postgresql://sentinel_app:secret@localhost/veycord', workspaceId }),
    /Database connection configuration is invalid/,
  )
  const insecureLocal = new PostgresStore({ connectionString: 'postgresql://sentinel_app:secret@localhost/veycord', workspaceId, allowLocalInsecure: true })
  await insecureLocal.close()
  const verifiedRemote = new PostgresStore({ connectionString: 'postgresql://sentinel_app:secret@db.example.test/veycord?sslmode=verify-full', workspaceId })
  await verifiedRemote.close()
  assert.throws(
    () => new PostgresStore({ connectionString: 'postgresql://sentinel_app:secret@db.example.test/veycord?sslmode=disable', workspaceId, allowLocalInsecure: true }),
    /Database connection configuration is invalid/,
  )
})

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not allocate local test port')
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  return address.port
}

function connectionString(user: string, password: string, port: number): string {
  const url = new URL(`postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:${port}/postgres`)
  url.searchParams.set('sslmode', 'disable')
  return url.toString()
}

test('PostgresStore isolates workspaces and persists bounded event, finding, and case operations', async (context) => {
  const missingBinaries: string[] = []
  for (const binary of ['initdb', 'pg_ctl']) {
    try {
      await execFile(binary, ['--version'])
    } catch {
      missingBinaries.push(binary)
    }
  }
  if (missingBinaries.length > 0) {
    const message = `PostgreSQL test binaries are unavailable: ${missingBinaries.join(', ')}`
    if (runningInCi()) throw new Error(message)
    context.skip(`${message}; local PostgreSQL integration was not exercised`)
    return
  }

  const temp = await mkdtemp(join(tmpdir(), 'veycord-pg-test-'))
  const dataDir = join(temp, 'data')
  const logFile = join(temp, 'postgres.log')
  const passwordFile = join(temp, 'initdb-password')
  const adminPassword = randomBytes(36).toString('base64url')
  const runtimePassword = randomBytes(36).toString('base64url')
  const port = await freePort()
  let started = false
  let store: PostgresStore | undefined
  let runtimePool: Pool | undefined

  try {
    await writeFile(passwordFile, `${adminPassword}\n`, { mode: 0o600 })
    await execFile('initdb', ['--username=postgres', '--auth-host=scram-sha-256', '--auth-local=scram-sha-256', `--pwfile=${passwordFile}`, dataDir])
    await startPostgres(dataDir, logFile, port)
    started = true
    const adminUrl = connectionString('postgres', adminPassword, port)
    const admin = new Pool({ connectionString: adminUrl, ssl: false, max: 1, connectionTimeoutMillis: 3000 })
    const runtimeUrl = connectionString('sentinel_app', runtimePassword, port)
    const workspaceId = randomUUID()
    const secondWorkspaceId = randomUUID()
    const raceWorkspaceId = randomUUID()
    const byteWorkspaceId = randomUUID()
    const retentionRaceWorkspaceId = randomUUID()
    const analyticsWorkspaceId = randomUUID()
    try {
      const cliEnv = {
        ...process.env,
        DATABASE_ADMIN_URL: adminUrl,
        DATABASE_ADMIN_ALLOW_LOCAL_INSECURE: 'true',
        SENTINEL_APP_PASSWORD: runtimePassword,
        DATABASE_URL: runtimeUrl,
        SENTINEL_ALLOW_LOCAL_DATABASE: 'true',
        SENTINEL_WORKSPACE_ID: workspaceId,
      }
      const bootstrap = await execFile(process.execPath, ['--import', 'tsx', 'db/bootstrap-runtime-role.ts'], { cwd: process.cwd(), env: cliEnv })
      assert.ok(!bootstrap.stdout.includes(runtimePassword))
      await execFile(process.execPath, ['--import', 'tsx', 'db/migrate.ts'], { cwd: process.cwd(), env: cliEnv })
      await admin.query('INSERT INTO workspaces (id, name) VALUES ($1, $2), ($3, $4), ($5, $6), ($7, $8), ($9, $10), ($11, $12)',
        [workspaceId, 'Workspace A', secondWorkspaceId, 'Workspace B', raceWorkspaceId, 'Race workspace', byteWorkspaceId, 'Byte workspace', retentionRaceWorkspaceId, 'Retention race workspace', analyticsWorkspaceId, 'Analytics workspace'])
      await admin.query('UPDATE workspaces SET max_events = 2, max_event_bytes = 100000, max_cases = 1 WHERE id = $1', [workspaceId])
      await admin.query('UPDATE workspaces SET max_events = 1 WHERE id = $1', [raceWorkspaceId])
      await admin.query('UPDATE workspaces SET max_event_bytes = 1 WHERE id = $1', [byteWorkspaceId])
      await exerciseCollectorIntegration(admin, runtimeUrl, cliEnv, temp)

      const geoWorkspaceId = randomUUID()
      await admin.query('INSERT INTO workspaces (id, name) VALUES ($1, $2)', [geoWorkspaceId, 'Geo workspace'])
      const countryOf = buildCountryLookup(['192.0.2.0,192.0.2.255,ZA', '198.51.100.0,198.51.100.255,NL'])
      const geoStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: geoWorkspaceId, allowLocalInsecure: true, countryOf })
      const otherGeoStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: analyticsWorkspaceId, allowLocalInsecure: true, countryOf })
      try {
        const now = new Date().toISOString()
        const base = { timestamp: now, event: 'Synthetic refused sign-in', source: 'synthetic-auth', host: 'geo.example.test', severity: 'low' as const }
        await geoStore.ingest([
          { ...base, eventId: 'geo-1', srcIp: '192.0.2.1', outcome: 'denied' },
          { ...base, eventId: 'geo-2', srcIp: '192.0.2.2', severity: 'high' as const },
          { ...base, eventId: 'geo-3', srcIp: '198.51.100.3', outcome: 'success' },
          { ...base, eventId: 'geo-4', srcIp: '203.0.113.4', outcome: 'denied' },
          { ...base, eventId: 'geo-5' },
        ], [[], [], [], [], []])
        assert.deepEqual(await geoStore.attackOrigins(), [{ country: 'ZA', count: 2 }], 'only attack-like events with a resolved country count')
        assert.deepEqual((await admin.query('SELECT event_id, src_country FROM events WHERE workspace_id = $1 ORDER BY event_id', [geoWorkspaceId])).rows.map(row => [row.event_id, row.src_country]),
          [['geo-1', 'ZA'], ['geo-2', 'ZA'], ['geo-3', 'NL'], ['geo-4', null], ['geo-5', null]])
        assert.deepEqual(await otherGeoStore.attackOrigins(), [], 'another workspace never sees these countries')
        await assert.rejects(admin.query("UPDATE events SET src_country = 'za' WHERE workspace_id = $1 AND event_id = 'geo-1'", [geoWorkspaceId]))
      } finally {
        await geoStore.close()
        await otherGeoStore.close()
      }

      const analyticsStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: analyticsWorkspaceId, allowLocalInsecure: true })
      try {
        const emptyAnalytics = await analyticsStore.analytics()
        assert.equal(emptyAnalytics.buckets.length, 24)
        assert.ok(emptyAnalytics.buckets.every((bucket) => bucket.count === 0))
        assert.deepEqual(emptyAnalytics.sources, [])
        assert.deepEqual(emptyAnalytics.severities, [
          { severity: 'high', count: 0 },
          { severity: 'medium', count: 0 },
          { severity: 'low', count: 0 },
        ])

        assert.deepEqual(emptyAnalytics.findingTimes, [])

        const now = Date.now()
        const analyticsBase = { event: 'Synthetic analytics event', host: 'analytics.example.test' }
        const analyticsEvents = [
          { ...analyticsBase, eventId: 'analytics-current-a', timestamp: new Date(now - 10 * 60_000).toISOString(), source: 'synthetic-primary', severity: 'high' as const },
          { ...analyticsBase, eventId: 'analytics-current-b', timestamp: new Date(now - 8 * 60_000).toISOString(), source: 'synthetic-primary', severity: 'medium' as const },
          { ...analyticsBase, eventId: 'analytics-previous-hour', timestamp: new Date(now - 90 * 60_000).toISOString(), source: 'synthetic-secondary', severity: 'low' as const },
          { ...analyticsBase, eventId: 'analytics-outside-old', timestamp: new Date(now - 25 * 60 * 60_000).toISOString(), source: 'outside-old', severity: 'high' as const },
          { ...analyticsBase, eventId: 'analytics-outside-future', timestamp: new Date(now + 60_000).toISOString(), source: 'outside-future', severity: 'high' as const },
        ]
        const found = (severity: 'high' | 'medium' | 'low') => ({ ruleId: 'TEST-002', ruleVersion: '1.0.0', name: `A ${severity} finding`, severity, techniqueId: 'T1110', reason: 'Synthetic.', evidence: [] })
        const days = (count: number) => new Date(now - count * 86_400_000).toISOString()
        await analyticsStore.ingest(analyticsEvents, [[found('low')], [], [], [found('high')], []])
        // Delivered last, although they happened first.
        await analyticsStore.ingest([{ ...analyticsBase, eventId: 'late-delivery', timestamp: days(10), source: 'late', severity: 'low' as const }, { ...analyticsBase, eventId: 'late-medium', timestamp: days(6), source: 'late', severity: 'low' as const }], [[found('low')], [found('medium')]])
        const listed = await analyticsStore.listFindings(10)
        assert.deepEqual(listed.map(item => item.severity), ['high', 'medium', 'low', 'low'], 'the limit can never hide a more serious open finding')
        await analyticsStore.updateFindingStatus(listed[0].id, 'resolved')
        assert.deepEqual((await analyticsStore.listFindings(10)).map(item => item.status), ['new', 'new', 'new', 'resolved'])
        const analytics = await analyticsStore.analytics()
        assert.equal(Date.parse(analytics.to) - Date.parse(analytics.from), 24 * 60 * 60_000)
        assert.equal(analytics.buckets.length, 24)
        assert.ok(analytics.buckets.every((bucket, index) => index === 0 || Date.parse(bucket.timestamp) - Date.parse(analytics.buckets[index - 1].timestamp) === 60 * 60_000))
        assert.equal(analytics.buckets.reduce((sum, bucket) => sum + bucket.count, 0), 3)
        assert.deepEqual(analytics.sources, [
          { source: 'synthetic-primary', count: 2 },
          { source: 'synthetic-secondary', count: 1 },
        ])
        assert.deepEqual(analytics.severities, [
          { severity: 'high', count: 1 },
          { severity: 'medium', count: 1 },
          { severity: 'low', count: 1 },
        ])
        const quarter = (at: string) => new Date(Math.floor(Date.parse(at) / 900_000) * 900_000).toISOString()
        assert.deepEqual(analytics.findingTimes, [{ timestamp: quarter(days(6)), severity: 'medium', count: 1 }, { timestamp: quarter(analyticsEvents[3].timestamp), severity: 'high', count: 1 }, { timestamp: quarter(analyticsEvents[0].timestamp), severity: 'low', count: 1 }], 'counted when the event happened, resolved or not')
        assert.equal(analytics.buckets[22].count, 1)
        assert.equal(analytics.buckets[23].count, 2)
      } finally {
        await analyticsStore.close()
      }

      const signInWorkspaceId = randomUUID()
      await admin.query('INSERT INTO workspaces (id, name) VALUES ($1, $2)', [signInWorkspaceId, 'Failed sign-in workspace'])
      const signIns = new PostgresStore({ connectionString: runtimeUrl, workspaceId: signInWorkspaceId, allowLocalInsecure: true })
      try {
        const start = Date.now() - 6 * 3_600_000
        let next = 0
        const failed = (minutes: number, more: Partial<EventInput> = {}): EventInput => ({ eventId: `sign-in-${next++}`, timestamp: new Date(start + minutes * 60_000).toISOString(), event: 'A sign-in attempt failed',
          source: 'shop', host: 'shop', severity: 'medium', outcome: 'failure', attributes: { category: 'authentication', action: 'login_failed' }, ...more })
        const send = async (...events: EventInput[]) => (await signIns.ingest(events, events.map(() => []))).findings
        for (const minute of [0, 1, 2, 3]) assert.equal(await send(failed(minute)), 0, 'four are not enough')
        assert.equal(await send(failed(4, { source: 'other-app' })), 0, 'sources are counted apart')
        assert.equal(await send(failed(4, { outcome: 'success', attributes: { category: 'authentication', action: 'login' } })), 0, 'a successful sign-in does not count')
        assert.equal(await send(failed(4, { attributes: { category: 'authentication', failureCount: 2 } })), 0, 'an already counted total does not count again')
        const fifth = failed(4)
        assert.equal(await send(fifth), 1, 'the fifth within five minutes raises one finding')
        assert.equal((await signIns.ingest([fifth], [[]])).findings, 0, 'a repeated delivery raises nothing')
        assert.equal(await send(...Array.from({ length: 50 }, (_, index) => failed(5 + index / 10))), 0, 'a continuing attack stays one finding')
        const [finding] = await signIns.listFindings(10)
        assert.deepEqual([finding.ruleId, finding.source, finding.eventId, finding.evidence], ['VC-008', 'shop', fifth.eventId, ['Source: shop', 'Failed sign-ins: at least 5', 'Time window: 5 minutes']])
        await signIns.updateFindingStatus(finding.id, 'resolved')
        assert.equal(await send(...[8, 8.1, 8.2, 8.3, 8.4].map(minute => failed(minute))), 0, 'the resolved test does not come straight back')
        assert.equal(await send(...[30, 30.1, 30.2, 30.3, 30.4].map(minute => failed(minute))), 1, 'resolving a test does not hide a later attack')
        assert.equal(await send(...[120, 126, 132, 138, 144, 150].map(minute => failed(minute))), 0, 'failures spread over time are ordinary mistakes')
        const loginWord = Array.from({ length: 5 }, (_, index) => failed(200 + index / 10, { source: 'wordpress', outcome: undefined }))
        assert.equal(await send(...loginWord), 1, 'one batch can reach the limit by itself')
        await admin.query('UPDATE workspaces SET failed_sign_in_threshold = 10 WHERE id = $1', [signInWorkspaceId])
        assert.equal(await send(...Array.from({ length: 9 }, (_, index) => failed(300 + index / 10))), 0)
        assert.equal(await send(failed(301)), 1, 'the workspace limit is respected')
        await assert.rejects(admin.query('UPDATE workspaces SET failed_sign_in_threshold = 1000 WHERE id = $1', [signInWorkspaceId]), 'the limit cannot be raised until nothing is reported')
        await assert.rejects(signIns.setFailedSignInThreshold(26), StoreInputError)

        const before = await signIns.summary()
        const practice = await signIns.practiceAttack()
        assert.deepEqual([practice.ruleId, practice.source], ['VC-008', 'Practice app'])
        assert.deepEqual(await signIns.summary(), before, 'a practice attack is undone')
        assert.equal((await signIns.listAudit(100)).length, Number((await admin.query('SELECT count(*) FROM audit_entries WHERE workspace_id = $1', [signInWorkspaceId])).rows[0].count))

        const condition = (text: string) => text.replaceAll('${alias}.', '').replace(/\s+/g, ' ').trim()
        const inCode = (await readFile('server/storage/postgres-store.ts', 'utf8')).match(/const failedSignIn = [^`]*`([^`]+)`/)![1]
        const inIndex = (await readFile('db/migrations/015_failed_sign_ins.sql', 'utf8')).match(/ {2}WHERE ([^;]+);/)![1]
        assert.equal(condition(inCode), condition(inIndex), 'the index is only used when both conditions match')
      } finally { await signIns.close() }

      store = new PostgresStore({ connectionString: runtimeUrl, workspaceId, allowLocalInsecure: true })
      await store.ping()
      const first = {
        eventId: 'test-event-1', timestamp: '2026-10-24T08:00:00.000Z', event: 'Synthetic login failure', source: 'test-source',
        host: 'fixture.example.test', user: 'test-user', srcIp: '192.0.2.25', severity: 'medium' as const,
        outcome: 'denied', attributes: { attempt: 1, synthetic: true }, raw: '{"synthetic":true}',
      }
      const second = { ...first, eventId: 'test-event-2', timestamp: '2026-10-24T09:00:00.000Z', event: 'Second synthetic event' }
      const match = { ruleId: 'TEST-001', ruleVersion: '1.0.0', name: 'Synthetic test finding', severity: 'medium' as const, techniqueId: 'T1110', reason: 'Synthetic test match.', evidence: ['One synthetic evidence item.'] }
      assert.deepEqual(await store.ingest([first, second], [[match], []]), { accepted: 2, duplicates: 0, findings: 1 })
      assert.deepEqual(await store.ingest([first], [[{ ...match, ruleVersion: '2.0.0' }]]), { accepted: 0, duplicates: 1, findings: 0 })
      const sourceHealth = await store.listSourceHealth()
      assert.equal(sourceHealth.length, 1)
      assert.deepEqual({ source: sourceHealth[0].source, eventsLast24Hours: sourceHealth[0].eventsLast24Hours, credentialStatus: sourceHealth[0].credentialStatus }, { source: 'test-source', eventsLast24Hours: 2, credentialStatus: 'unmanaged' })
      assert.ok(sourceHealth[0]?.lastReceivedAt)
      assert.deepEqual(await store.summary(), { eventCount: 2, findingCount: 1, openCaseCount: 0, latestEventAt: '2026-10-24T09:00:00.000Z' })
      const firstOperations = await store.operations()
      assert.deepEqual(firstOperations.limits, { maxEvents: 2, maxEventBytes: 100000, maxCases: 1, maxAuditEntries: 200000, retentionDays: 30 })
      assert.equal(firstOperations.usage.eventCount, 2)
      assert.ok(firstOperations.usage.eventBytes > 0)
      await assert.rejects(store.ingest([
        { ...first, eventId: 'over-quota-1' },
        { ...first, eventId: 'over-quota-2' },
      ], [[match], [match]]), StoreQuotaError)
      assert.equal((await store.summary()).eventCount, 2)
      assert.equal((await store.listFindings(10)).length, 1)

      const page = await store.listEvents({ from: '2026-10-24T00:00:00Z', to: '2026-10-25T00:00:00Z', limit: 1 })
      assert.equal(page.data.length, 1)
      assert.ok(page.nextCursor)
      const nextPage = await store.listEvents({ from: '2026-10-24T00:00:00Z', to: '2026-10-25T00:00:00Z', limit: 1, cursor: page.nextCursor! })
      assert.equal(nextPage.data.length, 1)
      assert.notEqual(page.data[0].id, nextPage.data[0].id)
      await assert.rejects(
        store.listEvents({ from: '2026-10-24T00:00:00Z', to: '2026-10-25T00:00:00Z', limit: 1, q: 'other', cursor: page.nextCursor! }),
      )

      // Counts agree with the list for the same question, and the last moment of the range is included.
      const newest: string = page.data[0].timestamp, asked = { from: '2026-10-24T00:00:00.000Z', to: '2026-10-25T00:00:00.000Z', limit: 50 }
      for (const filter of [{}, { q: 'synthetic' }, { severity: 'high' as const }, { source: page.data[0].source }, { q: 'nothing matches this' }]) {
        const counts = await store.countEvents({ ...asked, ...filter })
        const listed: { timestamp: string }[] = (await store.listEvents({ ...asked, ...filter })).data
        assert.equal(counts.total, listed.length)
        assert.equal(counts.buckets.length, 24)
        assert.equal(counts.buckets.reduce((sum, bucket) => sum + bucket.count, 0), listed.length)
        for (const event of listed) assert.ok(counts.buckets[Math.min(23, Math.floor((Date.parse(event.timestamp) - Date.parse(asked.from)) / 3_600_000))].count > 0, 'each event is in its own hour')
      }
      const edge = await store.countEvents({ from: new Date(Date.parse(newest) - 86_400_000).toISOString(), to: newest, limit: 50 })
      assert.ok(edge.buckets.at(-1)!.count >= 1)
      assert.ok((await store.countEvents({ from: newest, to: newest, limit: 50 })).total >= 1)
      assert.equal((await store.countEvents({ from: '2026-10-01T00:00:00.000Z', to: '2026-10-31T00:00:00.000Z', limit: 50 })).buckets.length, 30)
      await assert.rejects(store.countEvents({ from: '2026-09-01T00:00:00.000Z', to: '2026-10-31T00:00:00.000Z', limit: 50 }), StoreInputError)

      const findings = await store.listFindings(10)
      assert.equal(findings.length, 1)
      assert.equal(findings[0].eventId, 'test-event-1')
      assert.equal(findings[0].ruleVersion, '1.0.0')
      for (const ruleVersion of ['not-a-version', '01.0.0', '1.01.0', '1.0.01', '1.0.0-beta', '1000000.0.0']) {
        await assert.rejects(store.ingest([{ ...first, eventId: 'invalid-version' }], [[{ ...match, ruleVersion }]]), StoreInputError)
        await assert.rejects(admin.query('UPDATE findings SET rule_version=$1 WHERE id=$2', [ruleVersion, findings[0].id]), { code: '23514' })
      }
      const caseRecord = await store.createCase({ title: 'Synthetic investigation', note: 'Fixture-only note.', findingId: findings[0].id })
      assert.equal(caseRecord.findingId, findings[0].id)
      assert.equal((await store.updateCase(caseRecord.id, { status: 'closed', version: caseRecord.version }))?.status, 'closed')
      await assert.rejects(store.updateCase(caseRecord.id, { note: 'From an old page', version: caseRecord.version }), CaseConflictError, 'a stale save is a conflict, not an outage')
      assert.equal((await store.listCases(10)).length, 1)
      const triageAuditBefore = (await store.listAudit(100)).filter(entry => entry.action === 'finding.triaged').length
      assert.equal((await store.updateFindingStatus(findings[0].id, 'investigating'))?.status, 'investigating')
      assert.equal((await store.updateFindingStatus(findings[0].id, 'investigating'))?.status, 'investigating')
      assert.equal((await store.listFindings(10))[0].status, 'investigating')
      const triageAudit = (await store.listAudit(100)).filter(entry => entry.action === 'finding.triaged')
      assert.equal(triageAudit.length, triageAuditBefore + 1, 'an unchanged status writes no audit entry')
      assert.deepEqual({ from: triageAudit[0].details.from, to: triageAudit[0].details.to, resourceId: triageAudit[0].resourceId }, { from: 'new', to: 'investigating', resourceId: findings[0].id })
      assert.equal(await store.updateFindingStatus(randomUUID(), 'resolved'), null)
      await assert.rejects(store.updateFindingStatus('not-a-uuid', 'resolved'), StoreInputError)
      await assert.rejects(store.updateFindingStatus(findings[0].id, 'closed' as never), StoreInputError)
      assert.deepEqual(await store.listMembers(), [])
      const report = await store.caseReport(caseRecord.id)
      assert.equal(report?.case.assigneeName, null)
      assert.ok(report?.activity.some(activity => activity.kind === 'created'))
      assert.ok(report?.activity.some(activity => activity.kind === 'evidence' && activity.findingId === findings[0].id))
      await assert.rejects(store.createCase({ title: 'Second case', note: 'Over quota.' }), StoreQuotaError)
      const auditSize = (await store.listAudit(100)).length
      await admin.query('UPDATE workspaces SET max_audit_entries=$2 WHERE id=$1',[workspaceId,auditSize])
      await assert.rejects(store.updateCase(caseRecord.id,{note:'Must roll back at audit cap',version:caseRecord.version+1}),StoreQuotaError)
      assert.equal((await store.listCases(10))[0].note,'Fixture-only note.')
      assert.equal((await store.listAudit(100)).length,auditSize)
      await admin.query('UPDATE workspaces SET max_audit_entries=200000 WHERE id=$1',[workspaceId])
      const mutationAudit = await store.listAudit(100)
      assert.deepEqual(new Set(mutationAudit.map((entry) => entry.action)), new Set(['events.ingested', 'case.created', 'case.updated', 'case.reported', 'finding.triaged']))
      assert.ok(mutationAudit.every((entry) => !JSON.stringify(entry.details).includes('Fixture-only note.')))
      assert.ok(mutationAudit.every((entry) => !JSON.stringify(entry.details).includes('synthetic":true')))

      const locker = new Pool({ connectionString: adminUrl, ssl: false, max: 1, connectionTimeoutMillis: 3000 })
      const lockClient = await locker.connect()
      try {
        await lockClient.query('BEGIN')
        await lockClient.query('LOCK TABLE events IN ACCESS EXCLUSIVE MODE')
        for (const heavyRead of [() => store!.listEvents({ q: 'synthetic', from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z', limit: 10 }), () => store!.countEvents({ from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z', limit: 10 }), () => store!.operations()]) {
          const started = Date.now()
          await assert.rejects(heavyRead(), StorageOperationError)
          const elapsed = Date.now() - started
          assert.ok(elapsed >= 1000 && elapsed < 4000, `heavy read must stop near 1.5 s, took ${elapsed} ms`)
        }
      } finally {
        await lockClient.query('ROLLBACK').catch(() => {})
        lockClient.release()
        await locker.end()
      }
      assert.equal((await store.summary()).eventCount, 2)

      const raceStoreA = new PostgresStore({ connectionString: runtimeUrl, workspaceId: raceWorkspaceId, allowLocalInsecure: true })
      const raceStoreB = new PostgresStore({ connectionString: runtimeUrl, workspaceId: raceWorkspaceId, allowLocalInsecure: true })
      try {
        const raceEvents = [
          { ...first, eventId: 'concurrent-a' },
          { ...first, eventId: 'concurrent-b' },
        ]
        const outcomes = await Promise.allSettled([
          raceStoreA.ingest([raceEvents[0]], [[]]),
          raceStoreB.ingest([raceEvents[1]], [[]]),
        ])
        assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1)
        assert.equal(outcomes.filter((outcome) => outcome.status === 'rejected' && outcome.reason instanceof StoreQuotaError).length, 1)
        assert.equal((await raceStoreA.summary()).eventCount, 1)
      } finally {
        await raceStoreA.close()
        await raceStoreB.close()
      }

      const byteStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: byteWorkspaceId, allowLocalInsecure: true })
      try {
        await assert.rejects(byteStore.ingest([{ ...first, eventId: 'too-many-bytes' }], [[]]), StoreQuotaError)
        assert.equal((await byteStore.summary()).eventCount, 0)
        assert.equal((await byteStore.listAudit(10)).length, 0)
      } finally {
        await byteStore.close()
      }

      const secondTenantStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: secondWorkspaceId, allowLocalInsecure: true })
      try {
        const privateEvent = {
          eventId: 'private-event', timestamp: '2026-10-24T10:00:00.000Z', event: 'Private synthetic workspace event', source: 'private-source',
          host: 'other.example.test', severity: 'low' as const,
        }
        await secondTenantStore.ingest([privateEvent, privateEvent], [[], []])
        const privateEvents = await secondTenantStore.listEvents({ from: '2026-10-01T00:00:00Z', to: '2026-11-01T00:00:00Z', limit: 10 })
        assert.equal(privateEvents.data.length, 1)
        assert.equal((await secondTenantStore.countEvents({ from: '2026-10-01T00:00:00Z', to: '2026-10-31T00:00:00Z', limit: 10 })).total, 1, 'counts never include another workspace')
        assert.equal((await store.countEvents({ from: '2026-10-01T00:00:00Z', to: '2026-10-31T00:00:00Z', limit: 10 })).total, 2)
        assert.equal(await secondTenantStore.updateFindingStatus(findings[0].id, 'resolved'), null, 'another workspace cannot triage this finding')
        assert.equal((await store.listFindings(10))[0].status, 'investigating')
        assert.equal((await store.listEvents({ from: '2026-10-01T00:00:00Z', to: '2026-11-01T00:00:00Z', limit: 10 })).data.length, 2)
        const secondTenantAudit = await secondTenantStore.listAudit(10)
        assert.equal(secondTenantAudit.length, 1)
        assert.equal(secondTenantAudit[0].action, 'events.ingested')
        assert.equal(secondTenantAudit[0].details.duplicates, 1)
        assert.ok((await store.listAudit(100)).every((entry) => entry.details.duplicates !== 1))
        await assert.rejects(secondTenantStore.createCase({ title: 'Cross-workspace reference', note: '', findingId: findings[0].id }), StoreNotFoundError)
      } finally {
        await secondTenantStore.close()
      }

      runtimePool = new Pool({ connectionString: runtimeUrl, ssl: false, max: 1 })
      const deniedWithoutWorkspace = await runtimePool.query('SELECT count(*)::int AS count FROM events')
      assert.equal(deniedWithoutWorkspace.rows[0].count, 0)
      const auditDeniedWithoutWorkspace = await runtimePool.query('SELECT count(*)::int AS count FROM audit_entries')
      assert.equal(auditDeniedWithoutWorkspace.rows[0].count, 0)
      await assert.rejects(runtimePool.query('UPDATE audit_entries SET action = action'))
      await assert.rejects(runtimePool.query('UPDATE findings SET severity = severity'), { code: '42501' })
      await assert.rejects(runtimePool.query('UPDATE findings SET evidence = evidence'), { code: '42501' })
      await assert.rejects(runtimePool.query('DELETE FROM audit_entries'))

      if (process.env.SENTINEL_BROWSER_AUDIT === 'true') {
        const browserWorkspaceId = randomUUID()
        await admin.query('INSERT INTO workspaces (id,name) VALUES ($1,$2)',[browserWorkspaceId,'Synthetic browser audit'])
        const httpPort = await freePort()
        const serviceToken = randomBytes(36).toString('base64url')
        const base = `http://127.0.0.1:${httpPort}`
        const child = spawn(process.execPath,['build/server/node.js'],{
          cwd:process.cwd(), stdio:'ignore',
          env:{PATH:process.env.PATH,DATABASE_URL:runtimeUrl,SENTINEL_ALLOW_LOCAL_DATABASE:'true',SENTINEL_PRIVATE_ENABLED:'true',SENTINEL_OPERATOR_API_ENABLED:'true',SENTINEL_WORKSPACE_ID:browserWorkspaceId,SENTINEL_API_TOKEN:serviceToken,SENTINEL_PORT:String(httpPort)},
        })
        try {
          let ready = false
          for(let attempt=0;attempt<40;attempt++) {
            try { ready = (await fetch(`${base}/api/v1/health`)).ok } catch { /* Startup pending. */ }
            if(ready)break
            await new Promise(resolve=>setTimeout(resolve,100))
          }
          assert.ok(ready,'standalone server must start')
          await execFile('python3',['scripts/private_browser_audit.py'],{env:{...process.env,VEYCORD_AUDIT_URL:base,SENTINEL_AUDIT_TOKEN:serviceToken},timeout:180000})
        } finally {
          child.kill('SIGTERM')
          await new Promise<void>(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',()=>resolve())})
        }
      }

      const seedEnv = { ...cliEnv, SENTINEL_WORKSPACE_ID: secondWorkspaceId }
      await execFile(process.execPath, ['--import', 'tsx', 'db/seed-synthetic.ts'], { cwd: process.cwd(), env: seedEnv })
      const secondSeedStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: secondWorkspaceId, allowLocalInsecure: true })
      try {
        const secondSummary = await secondSeedStore.summary()
        assert.equal(secondSummary.eventCount, 4)
        assert.ok((await secondSeedStore.listAudit(10)).some((entry) => entry.action === 'events.ingested'))
      } finally {
        await secondSeedStore.close()
      }

      const limitsEnv = { ...cliEnv, SENTINEL_WORKSPACE_ID: workspaceId }
      const limitsDryRun = await execFile(process.execPath, ['--import', 'tsx', 'db/limits.ts', '--max-events', '3'], { cwd: process.cwd(), env: limitsEnv })
      assert.equal(JSON.parse(limitsDryRun.stdout).mode, 'dry-run')
      assert.equal((await store.operations()).limits.maxEvents, 2)
      await execFile(process.execPath, ['--import', 'tsx', 'db/limits.ts', '--max-events', '3', '--apply'], { cwd: process.cwd(), env: limitsEnv })
      assert.equal((await store.operations()).limits.maxEvents, 3)
      await assert.rejects(execFile(process.execPath, ['--import', 'tsx', 'db/limits.ts', '--max-events', '1', '--apply'], { cwd: process.cwd(), env: limitsEnv }))
      assert.equal((await store.operations()).limits.maxEvents, 3)
      assert.ok((await store.listAudit(100)).some(entry=>entry.action==='limits.updated' && entry.actor==='maintenance'))

      await admin.query("UPDATE events SET received_at = now() - interval '31 days' WHERE workspace_id = $1", [workspaceId])
      const beforeRetention = await store.operations()
      assert.equal(beforeRetention.retention.eligibleEvents, 1)
      assert.equal(beforeRetention.retention.heldEvents, 1)
      const retentionEnv = { ...cliEnv, SENTINEL_WORKSPACE_ID: workspaceId }
      const dryRun = await execFile(process.execPath, ['--import', 'tsx', 'db/retention.ts'], { cwd: process.cwd(), env: retentionEnv })
      const dryRunRun = JSON.parse(dryRun.stdout) as RetentionRun
      const dryRunResult = retentionFor(dryRunRun, workspaceId)
      assert.deepEqual({ mode: dryRunRun.mode, deletedEvents: dryRunResult.deletedEvents, eligibleEvents: dryRunResult.eligibleEvents, heldEvents: dryRunResult.heldEvents },
        { mode: 'dry-run', deletedEvents: 0, eligibleEvents: 1, heldEvents: 1 })
      assert.equal((await store.summary()).eventCount, 2)
      const applied = await execFile(process.execPath, ['--import', 'tsx', 'db/retention.ts', '--apply'], { cwd: process.cwd(), env: retentionEnv })
      const appliedRun = JSON.parse(applied.stdout) as RetentionRun
      const applyResult = retentionFor(appliedRun, workspaceId)
      assert.deepEqual({ mode: appliedRun.mode, deletedEvents: applyResult.deletedEvents, heldEvents: applyResult.heldEvents },
        { mode: 'applied', deletedEvents: 1, heldEvents: 1 })
      assert.equal((await store.summary()).eventCount, 1)
      assert.ok((await store.listAudit(100)).some((entry) => entry.action === 'retention.applied' && entry.actor === 'maintenance'))

      const selfServiceWorkspaceId = randomUUID(), fullAuditWorkspaceId = randomUUID()
      await admin.query("INSERT INTO workspaces (id, name, retention_days) VALUES ($1, 'Synthetic self-service workspace', 30), ($2, 'Synthetic full audit workspace', 30)", [selfServiceWorkspaceId, fullAuditWorkspaceId])
      for (const id of [selfServiceWorkspaceId, fullAuditWorkspaceId]) {
        const tenantStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: id, allowLocalInsecure: true })
        try { assert.equal((await tenantStore.ingest([{ ...second, eventId: 'retention-all-workspaces' }], [[]])).accepted, 1) } finally { await tenantStore.close() }
      }
      await admin.query("UPDATE events SET received_at = now() - interval '31 days' WHERE workspace_id = ANY($1::uuid[])", [[selfServiceWorkspaceId, fullAuditWorkspaceId]])
      await admin.query('UPDATE workspaces SET max_audit_entries = (SELECT count(*) FROM audit_entries WHERE workspace_id = $1) WHERE id = $1', [fullAuditWorkspaceId])
      // More than one batch, so the run has to continue until nothing is left.
      await admin.query(`INSERT INTO events (id, workspace_id, event_id, timestamp, event, source, host, severity, attributes, quota_bytes, received_at)
        SELECT gen_random_uuid(), $1, 'old-' || n, now() - interval '40 days', 'old.event', 'synthetic', 'synthetic', 'low', '{}'::jsonb, 100, now() - interval '40 days' FROM generate_series(1, 5200) n`, [selfServiceWorkspaceId])
      const allWorkspacesRun = await execFile(process.execPath, ['--import', 'tsx', 'db/retention.ts', '--apply'], { cwd: process.cwd(), env: retentionEnv })
        .then(() => assert.fail('a refused workspace must make the run exit non-zero'), (error: { stdout: string }) => JSON.parse(error.stdout) as RetentionRun)
      assert.equal(allWorkspacesRun.failedWorkspaces, 1)
      assert.equal(retentionFor(allWorkspacesRun, selfServiceWorkspaceId).deletedEvents, 5201)
      assert.match(String((allWorkspacesRun.workspaces.find((entry) => entry.workspaceId === fullAuditWorkspaceId) as { error?: string }).error), /^Audit capacity reached/)
      assert.ok(retentionFor(allWorkspacesRun, workspaceId))
      for (const [id, events, audited] of [[selfServiceWorkspaceId, 0, true], [fullAuditWorkspaceId, 1, false]] as const) {
        const tenantStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: id, allowLocalInsecure: true })
        try {
          assert.equal((await tenantStore.summary()).eventCount, events)
          assert.equal((await tenantStore.listAudit(100)).some((entry) => entry.action === 'retention.applied'), audited)
        } finally { await tenantStore.close() }
      }
      // Room for one more log entry: the first batch is deleted, the second is refused, and the report must say so.
      await admin.query('UPDATE workspaces SET max_audit_entries = (SELECT count(*) + 1 FROM audit_entries WHERE workspace_id = $1) WHERE id = $1', [fullAuditWorkspaceId])
      await admin.query(`INSERT INTO events (id, workspace_id, event_id, timestamp, event, source, host, severity, attributes, quota_bytes, received_at)
        SELECT gen_random_uuid(), $1, 'old-' || n, now() - interval '40 days', 'old.event', 'synthetic', 'synthetic', 'low', '{}'::jsonb, 100, now() - interval '40 days' FROM generate_series(1, 5200) n`, [fullAuditWorkspaceId])
      const partialRun = await execFile(process.execPath, ['--import', 'tsx', 'db/retention.ts', '--apply'], { cwd: process.cwd(), env: retentionEnv })
        .then(() => assert.fail('a run that stopped halfway must exit non-zero'), (error: { stdout: string }) => JSON.parse(error.stdout) as RetentionRun)
      const partial = partialRun.workspaces.find((entry) => entry.workspaceId === fullAuditWorkspaceId) as { error?: string; deletedEvents?: number }
      assert.match(String(partial.error), /^Audit capacity reached/)
      assert.equal(partial.deletedEvents, 5000)
      await admin.query('UPDATE workspaces SET max_audit_entries = 200000 WHERE id = $1', [fullAuditWorkspaceId])

      const retentionRaceStore = new PostgresStore({ connectionString: runtimeUrl, workspaceId: retentionRaceWorkspaceId, allowLocalInsecure: true })
      try {
        const raced = { ...first, eventId: 'retention-case-race' }
        await retentionRaceStore.ingest([raced], [[match]])
        const raceFinding = (await retentionRaceStore.listFindings(10))[0]
        await admin.query("UPDATE events SET received_at = now() - interval '31 days' WHERE workspace_id = $1", [retentionRaceWorkspaceId])
        const createCase = retentionRaceStore.createCase({ title: 'Retention race case', note: '', findingId: raceFinding.id })
        const applyRetention = execFile(process.execPath, ['--import', 'tsx', 'db/retention.ts', '--apply'], {
          cwd: process.cwd(), env: { ...cliEnv, SENTINEL_WORKSPACE_ID: retentionRaceWorkspaceId },
        })
        const [caseOutcome, retentionOutcome] = await Promise.allSettled([createCase, applyRetention])
        assert.equal(retentionOutcome.status, 'fulfilled')
        if (caseOutcome.status === 'fulfilled') {
          assert.equal((await retentionRaceStore.summary()).eventCount, 1)
          assert.equal((await retentionRaceStore.operations()).retention.heldEvents, 1)
        } else {
          assert.ok(caseOutcome.reason instanceof StoreNotFoundError)
          assert.equal((await retentionRaceStore.summary()).eventCount, 0)
        }
      } finally {
        await retentionRaceStore.close()
      }
    } finally {
      await runtimePool?.end()
      await store?.close()
      await admin.end()
    }
  } finally {
    if (started) await execFile('pg_ctl', ['-D', dataDir, '-m', 'immediate', '-w', 'stop']).catch(() => {})
    await rm(temp, { recursive: true, force: true })
  }
})
