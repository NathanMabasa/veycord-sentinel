import assert from 'node:assert/strict'
import test from 'node:test'
import type { EventInput } from '../server/data-model.js'
import { createKevCatalog, parseKevCatalog } from '../server/kev-catalog.js'
import { parseOsvScan } from '../server/osv-scan.js'
import { createCollectorApi, OSV_SCAN_PATH, type CollectorStore } from '../server/collector-api.js'
import { evaluateWebRuntimeEvent } from '../server/web-runtime-detections.js'

const retrievedAt = Date.parse('2026-12-15T08:00:00Z')
const feed = { catalogVersion: '2026.12.14', dateReleased: '2026-12-14T00:00:00Z', count: 1,
  vulnerabilities: [{ cveID: 'CVE-2025-12345', dateAdded: '2026-12-14' }] }
const event = (attributes: EventInput['attributes']): EventInput => ({
  eventId: 'collector-input-9', timestamp: '2026-12-15T07:00:00Z', event: 'test fixture', host: 'test-app',
  source: 'test', severity: 'low', attributes,
})
const report = {
  application: 'test-app', scanId: '01234567-89ab-4def-8123-456789abcdef',
  scannedAt: '2026-12-15T07:00:00Z', scannerVersion: '2.1.0',
  report: { results: [{ source: { path: '/fixture/never-stored' }, packages: [{
    package: { name: 'sample-widget', version: '1.0.0', ecosystem: 'npm' },
    vulnerabilities: [{ id: 'OSV-FIXTURE-1', scannerSeverity: 'low', fixedVersion: '1.0.1', kevListed: true, aliases: ['CVE-2025-12346'] }],
    groups: [{ ids: ['OSV-FIXTURE-1'], aliases: ['cve-2025-12345'] }],
  }] }] },
}

test('KEV matches canonical aliases, preserves scanner provenance and ignores submitted KEV status and file paths', () => {
  const catalog = { state: 'fresh', snapshot: parseKevCatalog(feed, retrievedAt) } as const
  const first = parseOsvScan(report, catalog)
  const matched = first.events.findIndex(item => item.attributes?.cve === 'CVE-2025-12345')
  const missed = first.events.findIndex(item => item.attributes?.cve === 'CVE-2025-12346')
  assert.equal(first.matches[matched][0].ruleId, 'VC-007')
  assert.equal(first.matches[matched][0].severity, 'high')
  assert.equal(first.events[matched].severity, 'low')
  assert.equal(first.events[matched].attributes?.kevCatalogVersion, feed.catalogVersion)
  assert.equal(first.events[matched].attributes?.fixedVersion, '1.0.1')
  assert.equal(JSON.stringify(first).includes('/fixture/never-stored'), false)
  assert.deepEqual(first.matches[missed], [])
  assert.match(String(first.events[missed].attributes?.kevStatus), /^Not listed in the catalog snapshot/)
  assert.deepEqual(parseOsvScan(report, catalog).events.map(item => item.eventId), first.events.map(item => item.eventId))
})

test('a loader failure preserves the last snapshot and age makes results unknown', async () => {
  let clock = retrievedAt
  let next: unknown = feed
  let downloads = 0
  const load = createKevCatalog(async () => { downloads++; return Response.json(next) }, () => clock)
  await Promise.all([load(), load()])
  assert.equal(downloads, 1)
  next = { ...feed, count: 2 }
  clock += 7 * 60 * 60 * 1000
  assert.equal((await load()).state, 'fresh')
  clock += 8 * 24 * 60 * 60 * 1000
  const result = parseOsvScan(report, await load())
  assert.ok(result.matches.every(items => items.length === 0))
  assert.equal(result.events[0].attributes?.kevStatus, 'Exploit status unknown')
  assert.equal(result.events[0].attributes?.kevCatalogVersion, feed.catalogVersion)
  assert.throws(() => parseKevCatalog({ ...feed, count: 2, vulnerabilities: [...feed.vulnerabilities, ...feed.vulnerabilities] }, retrievedAt))
})

test('OSV route requires its source-bound collector token before ingestion', async () => {
  const trace: string[] = []
  let source = 'ordinary-source'
  const store: CollectorStore = {
    resolveCollectorWorkspace: async () => 'tenant-test',
    runInWorkspace: async (workspace, operation) => { trace.push(workspace); return operation() },
    authorizeCollector: async () => ({ allowed: true, source, id: 'fixture-collector' }),
    ingestFromCollector: async (_hash, events, matches) => {
      trace.push('ingested')
      assert.ok(events.every(item => item.source === 'osv-scanner'))
      return { accepted: events.length, duplicates: 0, findings: matches.flat().length }
    },
  }
  const app = createCollectorApi(store, { state: async () => ({ state: 'fresh', snapshot: parseKevCatalog(feed, retrievedAt) }) })
  const send = () => app.request(OSV_SCAN_PATH, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer vsc_' + 'a'.repeat(43) },
    body: JSON.stringify(report) })
  assert.equal((await send()).status, 401)
  assert.deepEqual(trace, ['tenant-test'])
  source = 'osv-scanner'
  const response = await send()
  assert.equal(response.status, 202)
  const body = await response.json()
  assert.equal(body.data.findings, 1)
  assert.equal(body.data.catalog.status, 'fresh')
  assert.deepEqual(trace, ['tenant-test', 'tenant-test', 'ingested'])
})

test('web detections require explicit baseline or policy evidence and discard arbitrary payload data', () => {
  const cases = [
    ['VC-WEB-001', { category: 'web_process_start', parentImage: 'nginx', processImage: 'sh', baselineId: 'web-prod-v1', approvedChild: false }, { approvedChild: true }],
    ['VC-WEB-002', { category: 'application_secret_access', protectedResource: 'mail-credential', policyId: 'approved-actors', action: 'read', actor: 'web-service', expectedActor: false }, { expectedActor: true }],
    ['VC-WEB-003', { category: 'development_listener', address: '0.0.0.0', port: 5173, service: 'vite', policyId: 'loopback-only', localOnly: true }, { address: '127.0.0.1' }],
    ['VC-WEB-004', { category: 'administrative_api_audit', actor: 'operator-1', service: 'admin-api', action: 'update', routeTemplate: '/api/admin/users/:id', policyId: 'admin-policy', result: 'denied', deniedCount: 5, expectedAction: true }, { deniedCount: 4 }],
  ] as const
  for (const [rule, attributes, nearMiss] of cases) {
    const match = evaluateWebRuntimeEvent({ ...event({ ...attributes, token: 'discarded' }), raw: 'discarded' })!
    assert.equal(match.matches[0].ruleId, rule)
    assert.equal(match.event.attributes?.token, undefined)
    assert.equal(match.event.raw, undefined)
    assert.deepEqual(evaluateWebRuntimeEvent(event({ ...attributes, ...nearMiss }))?.matches, [])
  }
  const { approvedChild: _ignored, ...incomplete } = cases[0][1]
  assert.throws(() => evaluateWebRuntimeEvent(event(incomplete)))
  assert.throws(() => evaluateWebRuntimeEvent(event({ ...cases[3][1], routeTemplate: '/api/admin?token=discarded' })))
})
