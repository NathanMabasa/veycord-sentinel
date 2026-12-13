import { Hono } from 'hono'
import type { Context } from 'hono'
import { COLLECTOR_PREFIX, COLLECTOR_TOKEN_PATTERN, CollectorDeniedError, collectorTokenHash } from './collector-contract.js'
import type { CollectorDecision } from './collector-contract.js'
import type { DetectionMatch, EventInput } from './data-model.js'
import { evaluateIngestBatch } from './web-detections.js'
import { MAX_BODY_BYTES, ValidationError, parseEventBatch } from './private-validation.js'
import { StoreInputError, StoreQuotaError } from './storage/postgres-store.js'
import { KevCatalog } from './kev-catalog.js'
import type { KevState } from './kev-catalog.js'
import { OsvReportError, parseOsvScan } from './osv-scan.js'

export interface CollectorStore {
  resolveCollectorWorkspace(hash: string): Promise<string | null>
  runInWorkspace<T>(workspaceId: string, operation: () => Promise<T>): Promise<T>
  authorizeCollector(hash: string): Promise<CollectorDecision>
  ingestFromCollector(hash: string, events: EventInput[], matches: DetectionMatch[][]): Promise<{ accepted: number; duplicates: number; findings: number }>
}

export const OSV_SCAN_PATH = `${COLLECTOR_PREFIX}/osv-scans`
/** Below the shared store pool (5 connections) so the workspace API always keeps a connection. */
export const COLLECTOR_CONCURRENCY = 4
/** One workspace's slow or abusive collectors may hold at most half the receiver, so other tenants keep ingesting. */
export const WORKSPACE_CONCURRENCY = 2
export const FAILED_TOKENS_PER_NETWORK = 20
/** IPv6 callers usually hold a /64 and can often rotate across a /48, so the wider network gets its own budget. */
export const FAILED_TOKENS_PER_WIDE_NETWORK = 60
const FAILURE_WINDOW_MS = 60_000
const MAX_TRACKED = 10_000
const ACCEPTED_MEMORY_MS = 10 * 60_000
const BODY_READ_TIMEOUT_MS = 3_000

export interface CollectorOptions {
  /** The caller's networks, narrowest first, from a trusted proxy header; null when no trusted address is available. */
  clientNetworks?: (request: Request) => readonly string[] | null
}

/**
 * Unknown tokens cost a database lookup before any per-credential limit applies. This bounds that cost per client
 * network and remembers rejected hashes briefly, so a flood of guesses never reaches the database pool. A blocked
 * network still admits credentials that resolved recently, so a guesser sharing a NAT address or IPv6 /64 with a
 * real collector cannot lock it out. Without a trusted network there is no per-client key, and a shared failure
 * bucket would let one caller lock out every collector, so only the rejected-hash memory applies.
 */
function createFailedTokenGuard() {
  const now = Date.now
  const failures = new Map<string, { started: number; count: number }>()
  const rejected = new Map<string, number>()
  const accepted = new Map<string, number>()
  const prune = <T>(map: Map<string, T>, expired: (value: T) => boolean) => {
    if (map.size < MAX_TRACKED) return
    for (const [key, value] of map) if (expired(value)) map.delete(key)
    while (map.size >= MAX_TRACKED) map.delete(map.keys().next().value!)
  }
  return {
    blocked(networks: readonly string[] | null) {
      return (networks ?? []).some((network, index) => {
        const entry = failures.get(network)
        return Boolean(entry && now() - entry.started < FAILURE_WINDOW_MS && entry.count >= (index === 0 ? FAILED_TOKENS_PER_NETWORK : FAILED_TOKENS_PER_WIDE_NETWORK))
      })
    },
    knownAccepted(hash: string) {
      const until = accepted.get(hash)
      return until !== undefined && until > now()
    },
    recordSuccess(hash: string) {
      prune(accepted, until => until <= now())
      accepted.delete(hash); accepted.set(hash, now() + ACCEPTED_MEMORY_MS)
    },
    knownRejected(hash: string) {
      const until = rejected.get(hash)
      if (until === undefined) return false
      if (until > now()) return true
      rejected.delete(hash)
      return false
    },
    recordFailure(networks: readonly string[] | null, hash: string) {
      prune(rejected, until => until <= now())
      rejected.delete(hash); rejected.set(hash, now() + FAILURE_WINDOW_MS)
      for (const network of networks ?? []) {
        const entry = failures.get(network)
        if (entry && now() - entry.started < FAILURE_WINDOW_MS) { entry.count++; continue }
        prune(failures, value => now() - value.started >= FAILURE_WINDOW_MS)
        failures.delete(network); failures.set(network, { started: now(), count: 1 })
      }
    },
  }
}

class CollectorBodyLimitError extends Error {}
class CollectorNetworkBlockedError extends Error {}
class CollectorBodyTimeoutError extends Error {}
async function readCollectorJson(request: Request): Promise<unknown> {
  if (!request.body) throw new ValidationError()
  const reader = request.body.getReader()
  const buffer = new Uint8Array(MAX_BODY_BYTES)
  let size = 0
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; void reader.cancel().catch(() => {}) }, BODY_READ_TIMEOUT_MS)
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (timedOut) throw new CollectorBodyTimeoutError()
      if (done) break
      if (size + value.byteLength > buffer.byteLength) {
        void reader.cancel().catch(() => {})
        throw new CollectorBodyLimitError()
      }
      buffer.set(value, size)
      size += value.byteLength
    }
    const declared = request.headers.get('content-length')
    if (declared !== null && Number(declared) !== size) throw new ValidationError()
    let body: unknown
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))) } catch { throw new ValidationError() }
    return body
  } finally { clearTimeout(timer); reader.releaseLock() }
}

/** Machine-only ingestion. No cookie/operator-key fallback and no read routes. */
export function createCollectorApi(store: CollectorStore, kevCatalog: Pick<KevCatalog, 'state'> = new KevCatalog(), options: CollectorOptions = {}) {
  const app = new Hono()
  let inFlight = 0
  const guard = createFailedTokenGuard()
  const networks = (request: Request) => options.clientNetworks?.(request) ?? null
  const resolveWorkspace = async (request: Request, hash: string) => {
    if (guard.knownRejected(hash)) throw new CollectorDeniedError()
    const caller = networks(request)
    if (!guard.knownAccepted(hash) && guard.blocked(caller)) throw new CollectorNetworkBlockedError()
    const workspaceId = await store.resolveCollectorWorkspace(hash)
    if (!workspaceId) { guard.recordFailure(caller, hash); throw new CollectorDeniedError() }
    guard.recordSuccess(hash)
    return workspaceId
  }
  const workspaceInFlight = new Map<string, number>()
  const withWorkspaceSlot = async (c: Context, workspaceId: string, run: () => Promise<Response | void>) => {
    const held = workspaceInFlight.get(workspaceId) ?? 0
    if (held >= WORKSPACE_CONCURRENCY) {
      c.header('Retry-After', '1')
      return c.json({ error: { code: 'BUSY', message: 'Collector receiver is busy' } }, 503)
    }
    workspaceInFlight.set(workspaceId, held + 1)
    try { return await run() } finally {
      const remaining = (workspaceInFlight.get(workspaceId) ?? 1) - 1
      if (remaining > 0) workspaceInFlight.set(workspaceId, remaining); else workspaceInFlight.delete(workspaceId)
    }
  }
  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
  })
  app.use('*', async (c, next) => {
    const url = new URL(c.req.url)
    if (url.pathname !== `${COLLECTOR_PREFIX}/events` && url.pathname !== OSV_SCAN_PATH) return c.json({ error: { code: 'NOT_FOUND', message: 'Collector route not found' } }, 404)
    if (c.req.method !== 'POST') {
      c.header('Allow', 'POST')
      return c.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } }, 405)
    }
    if (url.search || c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) {
      return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Collector requests must use the machine contract' } }, 400)
    }
    if (inFlight >= COLLECTOR_CONCURRENCY) {
      c.header('Retry-After', '1')
      return c.json({ error: { code: 'BUSY', message: 'Collector receiver is busy' } }, 503)
    }
    inFlight++
    try { await next() } finally { inFlight-- }
  })
  app.post(`${COLLECTOR_PREFIX}/events`, async (c, next) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (!COLLECTOR_TOKEN_PATTERN.test(token)) throw new CollectorDeniedError()
    const hash=collectorTokenHash(token)
    const workspaceId=await resolveWorkspace(c.req.raw,hash)
    const declared = c.req.header('content-length')
    if (declared !== undefined && !/^\d+$/.test(declared)) throw new ValidationError()
    if ((declared !== undefined && Number(declared) > MAX_BODY_BYTES) || c.req.header('content-encoding') !== undefined) {
      return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Send bounded uncompressed JSON' } }, 413)
    }
    return withWorkspaceSlot(c, workspaceId, () => store.runInWorkspace(workspaceId,async()=>{
      const decision = await store.authorizeCollector(hash)
      if (!decision) throw new CollectorDeniedError()
      if (!decision.allowed) {
        c.header('Retry-After', String(decision.retryAfterSeconds))
        return c.json({ error: { code: 'RATE_LIMITED', message: 'Collector request limit exceeded' } }, 429)
      }
      await next()
    }))
  }, async c => {
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?\s*$/i.test(c.req.header('content-type') ?? '')) throw new ValidationError()
    const events = parseEventBatch(await readCollectorJson(c.req.raw))
    const token = c.req.header('authorization')!.slice(7)
    const hash = collectorTokenHash(token)
    // Storage rechecks the credential under lock before committing any event.
    const evaluated = evaluateIngestBatch(events)
    const data = await store.ingestFromCollector(hash, evaluated.map(item => item.event), evaluated.map(item => item.matches))
    return c.json({ data }, 202)
  })
  app.post(OSV_SCAN_PATH, async (c, next) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (!COLLECTOR_TOKEN_PATTERN.test(token)) throw new CollectorDeniedError()
    const hash = collectorTokenHash(token)
    const workspaceId = await resolveWorkspace(c.req.raw, hash)
    const declared = c.req.header('content-length')
    if (declared !== undefined && !/^\d+$/.test(declared)) throw new ValidationError()
    if ((declared !== undefined && Number(declared) > MAX_BODY_BYTES) || c.req.header('content-encoding') !== undefined) {
      return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Send a bounded, uncompressed OSV-Scanner JSON report' } }, 413)
    }
    return withWorkspaceSlot(c, workspaceId, () => store.runInWorkspace(workspaceId, async () => {
      const decision = await store.authorizeCollector(hash)
      if (!decision) throw new CollectorDeniedError()
      if (!decision.allowed) {
        c.header('Retry-After', String(decision.retryAfterSeconds))
        return c.json({ error: { code: 'RATE_LIMITED', message: 'Collector request limit exceeded' } }, 429)
      }
      if (decision.source !== 'osv-scanner') throw new CollectorDeniedError()
      await next()
    }))
  }, async c => {
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?\s*$/i.test(c.req.header('content-type') ?? '')) throw new ValidationError()
    const report = await readCollectorJson(c.req.raw)
    const catalog = await kevCatalog.state()
    const normalized = parseOsvScan(report, catalog)
    const token = c.req.header('authorization')!.slice(7)
    const hash = collectorTokenHash(token)
    const data = await store.ingestFromCollector(hash, normalized.events, normalized.matches)
    return c.json({ data: { ...data, scanId: normalized.scanId, catalog: catalogStatus(catalog) } }, 202)
  })
  app.onError((error, c) => {
    if (error instanceof CollectorBodyLimitError) return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the allowed size' } }, 413)
    if (error instanceof CollectorNetworkBlockedError) {
      c.header('Retry-After', String(FAILURE_WINDOW_MS / 1000))
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many rejected collector credentials' } }, 429)
    }
    if (error instanceof CollectorBodyTimeoutError) return c.json({ error: { code: 'REQUEST_TIMEOUT', message: 'Collector request body timed out' } }, 408)
    if (error instanceof CollectorDeniedError) {
      c.header('WWW-Authenticate', 'Bearer realm="veycord-collector"')
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Collector authentication required' } }, 401)
    }
    if (error instanceof ValidationError || error instanceof StoreInputError) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Request could not be validated' } }, 400)
    if (error instanceof OsvReportError) return c.json({ error: { code: 'INVALID_OSV_REPORT', message: 'OSV-Scanner report could not be validated' } }, 400)
    if (error instanceof StoreQuotaError) return c.json({ error: { code: 'QUOTA_EXCEEDED', message: 'Workspace capacity reached' } }, 409)
    return c.json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Collector receiver is temporarily unavailable' } }, 503)
  })
  return app
}

function catalogStatus(catalog: KevState) {
  return 'snapshot' in catalog ? {
    status: catalog.state, catalogVersion: catalog.snapshot.version,
    dateReleased: catalog.snapshot.releasedAt, retrievedAt: catalog.snapshot.retrievedAt,
  } : { status: catalog.state }
}
