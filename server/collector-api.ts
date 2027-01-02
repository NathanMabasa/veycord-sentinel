import { Hono } from 'hono'
import type { Context } from 'hono'
import { COLLECTOR_PREFIX, COLLECTOR_TOKEN_PATTERN, CollectorDeniedError, collectorTokenHash } from './collector-contract.js'
import type { CollectorDecision } from './collector-contract.js'
import type { DetectionMatch, EventInput, IngestResult } from './data-model.js'
import { evaluateIngestBatch } from './web-detections.js'
import { MAX_BATCH_EVENTS, MAX_BODY_BYTES, ValidationError, eventBatchProblem, isRecord, parseEventBatch } from './private-validation.js'
import { StoreInputError, CollectorSourceError, StoreQuotaError } from './storage/postgres-store.js'
import { KevCatalog } from './kev-catalog.js'
import { reportTrouble } from './uptime/schedule.js'
import type { KevState } from './kev-catalog.js'
import { OsvReportError, parseOsvScan } from './osv-scan.js'
import { BodyInterruptedError, BodyLimitError, BodyTimeoutError, FAILURE_WINDOW_MS, SLOTS_FULL, createFailedTokenGuard, createSlots, readBoundedJson, withSlot, type Patience } from './receiver-guard.js'

export { FAILED_TOKENS_PER_NETWORK, FAILED_TOKENS_PER_WIDE_NETWORK } from './receiver-guard.js'

export interface CollectorStore {
  resolveCollectorWorkspace(hash: string): Promise<string | null>
  runInWorkspace<T>(workspaceId: string, operation: () => Promise<T>): Promise<T>
  authorizeCollector(hash: string): Promise<CollectorDecision>
  /** Storage rechecks the credential under lock before committing any event. */
  ingestFromCollector(hash: string, events: EventInput[], matches: DetectionMatch[][]): Promise<IngestResult>
}

export const OSV_SCAN_PATH = `${COLLECTOR_PREFIX}/osv-scans`
/** Steps that may hold a pool connection: below the shared store pool (8 connections) so the workspace API always keeps some. */
export const COLLECTOR_CONCURRENCY = 4
/** One in-flight request per workspace: starving the receiver then takes as many tenants as there are slots. */
export const WORKSPACE_CONCURRENCY = 1
/** Apps often send in the same instant, such as on the minute, so a few wait for their turn. They hold no connection; events already read stay in memory for at most TURN_WAIT_MS. */
export const WORKSPACE_WAITING = 8
const DATABASE_WAITING = 32
/** Of the requests one workspace has under way, one key may hold these. Otherwise a faulty or stolen key shuts out its other apps. */
export const KEY_SHARE = 4
/** All waiting of one request together. The connection code gives up after three seconds. */
const TURN_WAIT_MS = 2_000
/** Body reads wait on clients, not the database, so they get their own cap: at most 128 x 256 KiB of read buffers per gateway. */
export const COLLECTOR_BODY_READS = 128
/** Slow senders in one workspace can hold only a few of those, and one key leaves room for the others beside it. */
export const WORKSPACE_BODY_READS = 3
const KEY_BODY_READS = 2
const BODY_READ_TIMEOUT_MS = 3_000

export interface CollectorOptions {
  /** The caller's networks, narrowest first, from a trusted proxy header; null when no trusted address is available. */
  clientNetworks?: (request: Request) => readonly string[] | null
}

class CollectorNetworkBlockedError extends Error {}

/** The key already says which app is sending, so an event does not have to repeat it. */
function nameEvents(body: unknown, name: string): unknown {
  if (!isRecord(body) || !Array.isArray(body.events) || body.events.length > MAX_BATCH_EVENTS) return body
  return { ...body, events: body.events.map((event: unknown) => isRecord(event) ? { ...event, source: event.source ?? name, host: event.host ?? name } : event) }
}

/** Machine-only ingestion. No cookie/operator-key fallback and no read routes. */
export function createCollectorApi(store: CollectorStore, kevCatalog: Pick<KevCatalog, 'state'> = new KevCatalog(), options: CollectorOptions = {}) {
  const app = new Hono()
  const guard = createFailedTokenGuard()
  const networks = (request: Request) => options.clientNetworks?.(request) ?? null
  /** In-memory refusals run before any slot is taken, so a flood of known-bad or blocked tokens never occupies one. */
  const refuseCheaply = (request: Request, hash: string) => {
    if (guard.knownRejected(hash)) throw new CollectorDeniedError()
    if (!guard.knownAccepted(hash) && guard.blocked(networks(request))) throw new CollectorNetworkBlockedError()
  }
  const resolveWorkspace = async (request: Request, hash: string) => {
    const caller = networks(request)
    const workspaceId = await store.resolveCollectorWorkspace(hash)
    if (!workspaceId) { guard.recordFailure(caller, hash); throw new CollectorDeniedError() }
    guard.recordSuccess(hash, workspaceId)
    return workspaceId
  }
  const busy = (c: Context) => {
    c.header('Retry-After', '1')
    return c.json({ error: { code: 'BUSY', message: 'Collector receiver is busy' } }, 503)
  }
  const database = createSlots(COLLECTOR_CONCURRENCY, DATABASE_WAITING)
  const bodyReads = { held: 0 }
  /** Only steps that may hold a pool connection take a database slot; waiting on a client's body never does. */
  const withDatabaseSlot = <T>(patience: Patience, run: () => Promise<T>) => database.run(patience, run)
  const turns = (limit: number) => {
    const owners = new Map<string, ReturnType<typeof createSlots>>()
    return async <T>(owner: string, patience: Patience, run: () => Promise<T | typeof SLOTS_FULL>): Promise<T | typeof SLOTS_FULL> => {
      const slots = owners.get(owner) ?? createSlots(limit, WORKSPACE_WAITING)
      owners.set(owner, slots)
      try { return await slots.run(patience, run) as T | typeof SLOTS_FULL } finally { if (slots.idle() && owners.get(owner) === slots) owners.delete(owner) }
    }
  }
  const workspaceTurn = turns(WORKSPACE_CONCURRENCY), workspaceBody = turns(WORKSPACE_BODY_READS), keyBody = turns(KEY_BODY_READS)
  const underWay = new Map<string, number>()
  /** Before the shared line, so that no key or workspace can fill it and make everyone else wait. */
  const withShare = async (c: Context, owner: string, most: number, run: () => Promise<Response>) => {
    const count = underWay.get(owner) ?? 0
    if (count >= most) return busy(c)
    underWay.set(owner, count + 1)
    try { return await run() } finally {
      const left = underWay.get(owner)! - 1
      if (left > 0) underWay.set(owner, left); else underWay.delete(owner)
    }
  }
  /** One workspace uses one database slot at a time. It is never held while a client is still sending. */
  const inTurn = <T>(workspaceId: string, patience: Patience, run: () => Promise<T>) => workspaceTurn(workspaceId, patience, () => withDatabaseSlot(patience, run))
  /**
   * Order matters: the 401 precedes any body read so unauthenticated callers never hold a body slot, and the
   * per-credential allowance is charged before the body is read so malformed bodies still count toward it.
   */
  const receive = async (c: Context, tooLargeMessage: string, requiredSource: string | null, accept: (body: unknown, ingest: (events: EventInput[], matches: DetectionMatch[][]) => Promise<IngestResult | typeof SLOTS_FULL>, app: string) => Promise<Response>) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (!COLLECTOR_TOKEN_PATTERN.test(token)) throw new CollectorDeniedError()
    const hash = collectorTokenHash(token)
    refuseCheaply(c.req.raw, hash)
    const patience = { ms: TURN_WAIT_MS }
    const known = guard.workspaceOf(hash)
    const share = (run: () => Promise<Response>) => withShare(c, hash, KEY_SHARE, known ? () => withShare(c, known, WORKSPACE_CONCURRENCY + WORKSPACE_WAITING, run) : run)
    return share(async () => {
      // Many guesses can arrive together, so the ones that waited are checked again.
      const workspaceId = await withDatabaseSlot(patience, async () => { refuseCheaply(c.req.raw, hash); return resolveWorkspace(c.req.raw, hash) })
      if (workspaceId === SLOTS_FULL) return busy(c)
      const declared = c.req.header('content-length')
      if (declared !== undefined && !/^\d+$/.test(declared)) throw new ValidationError()
      if ((declared !== undefined && Number(declared) > MAX_BODY_BYTES) || c.req.header('content-encoding') !== undefined) {
        return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: tooLargeMessage } }, 413)
      }
      // runInWorkspace only sets request context; pool connections are taken per call inside the database slots below.
      // The body slot is reserved before the allowance is charged, so a full receiver answers 503 without using it up.
      return store.runInWorkspace(workspaceId, async () => {
        const reserved = await keyBody(hash, patience, () => workspaceBody(workspaceId, patience, () => withSlot(bodyReads, COLLECTOR_BODY_READS, async () => {
          const decision = await inTurn(workspaceId, patience, () => store.authorizeCollector(hash))
          if (decision === SLOTS_FULL) return busy(c)
          if (!decision) throw new CollectorDeniedError()
          if (!decision.allowed) {
            c.header('Retry-After', String(decision.retryAfterSeconds))
            return c.json({ error: { code: 'RATE_LIMITED', message: 'Collector request limit exceeded' } }, 429)
          }
          if (requiredSource !== null && decision.source !== requiredSource) throw new CollectorDeniedError()
          if (!/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?\s*$/i.test(c.req.header('content-type') ?? '')) throw new ValidationError()
          return { body: await readBoundedJson(c.req.raw, MAX_BODY_BYTES, BODY_READ_TIMEOUT_MS), app: decision.source }
        })))
        if (reserved === SLOTS_FULL) return busy(c)
        if (reserved instanceof Response) return reserved
        return accept(reserved.body, (events, matches) => inTurn(workspaceId, patience, () => store.ingestFromCollector(hash, events, matches)), reserved.app)
      })
    })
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
    await next()
  })
  app.post(`${COLLECTOR_PREFIX}/events`, c => receive(c, 'Send bounded uncompressed JSON', null, async (body, ingest, name) => {
    const named = nameEvents(body, name)
    // The caller holds the key, so its own app name and which field is wrong are no secret. Values are never repeated.
    if (isRecord(named) && Array.isArray(named.events) && named.events.some(event => isRecord(event) && typeof event.source === 'string' && event.source !== name)) {
      return c.json({ error: { code: 'SOURCE_MISMATCH', message: `This key belongs to the app "${name}". Set source to exactly that name, or leave source out.` } }, 403)
    }
    const problem = eventBatchProblem(named)
    if (problem) return c.json({ error: { code: 'INVALID_ARGUMENT', message: problem } }, 400)
    const evaluated = evaluateIngestBatch(parseEventBatch(named))
    const data = await ingest(evaluated.map(item => item.event), evaluated.map(item => item.matches))
    return data === SLOTS_FULL ? busy(c) : c.json({ data }, 202)
  }))
  app.post(OSV_SCAN_PATH, c => receive(c, 'Send a bounded, uncompressed OSV-Scanner JSON report', 'osv-scanner', async (body, ingest) => {
    const catalog = await kevCatalog.state()
    const normalized = parseOsvScan(body, catalog)
    const data = await ingest(normalized.events, normalized.matches)
    return data === SLOTS_FULL ? busy(c) : c.json({ data: { ...data, scanId: normalized.scanId, catalog: catalogStatus(catalog) } }, 202)
  }))
  app.onError((error, c) => {
    if (error instanceof BodyLimitError) return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the allowed size' } }, 413)
    if (error instanceof CollectorNetworkBlockedError) {
      c.header('Retry-After', String(FAILURE_WINDOW_MS / 1000))
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many rejected collector credentials' } }, 429)
    }
    if (error instanceof BodyTimeoutError) return c.json({ error: { code: 'REQUEST_TIMEOUT', message: 'Collector request body timed out' } }, 408)
    if (error instanceof CollectorDeniedError) {
      c.header('WWW-Authenticate', 'Bearer realm="veycord-collector"')
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Collector authentication required' } }, 401)
    }
    if (error instanceof CollectorSourceError) return c.json({ error: { code: 'SOURCE_MISMATCH', message: 'This key was made for another app. Use the name the key was created with.' } }, 403)
    if (error instanceof ValidationError || error instanceof StoreInputError) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Request could not be validated' } }, 400)
    if (error instanceof OsvReportError) return c.json({ error: { code: 'INVALID_OSV_REPORT', message: 'OSV-Scanner report could not be validated' } }, 400)
    if (error instanceof StoreQuotaError) return c.json({ error: { code: 'QUOTA_EXCEEDED', message: error.message } }, 409)
    if (!(error instanceof BodyInterruptedError)) reportTrouble('collector.request_failed')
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
