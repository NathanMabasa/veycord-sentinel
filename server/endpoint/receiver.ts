import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { ValidationError } from '../private-validation.js'
import { BodyLimitError, BodyTimeoutError, SLOTS_FULL, createFailedTokenGuard, readBoundedJson, withSlot } from '../receiver-guard.js'
import { ENDPOINT_PREFIX, MAX_ENROL_BYTES, MAX_LOG_BYTES, deviceKeyHash, newDeviceKey, parseEnrolment, parseLogBatch } from './contract.js'
import { matchDeviceRules } from './detections.js'
import type { EndpointReceiverStore } from './store.js'

/** At most 16 x 4 MiB of log bodies in memory. No single workspace can hold them all by sending slowly. */
export const LOG_BODY_READS = 16
export const LOG_BODY_READS_PER_WORKSPACE = 4
/** Separate from log slots: enrolment needs no key, so stalled enrolments must not be able to stop enrolled devices. */
export const ENROL_BODY_READS = 4
export const ENROLMENTS_PER_MINUTE = { network: 5, wideNetwork: 15, everyone: 30 } as const
const BODY_READ_TIMEOUT_MS = 10_000
// Enrolment is small and needs no key, so a stalled one gives its place back quickly.
const ENROL_READ_TIMEOUT_MS = 3_000
const MINUTE_MS = 60_000
const MAX_TRACKED = 10_000

export interface EndpointReceiverOptions {
  /** The caller's networks, narrowest first; null when no trustworthy address is known. */
  clientNetworks?: (c: Context) => readonly string[] | null
  onUnavailable?: () => void
}
class Refusal extends Error {
  readonly status: 401 | 403 | 429 | 503
  readonly retryAfter?: number
  constructor(status: 401 | 403 | 429 | 503, message: string, retryAfter?: number) { super(message); this.status = status; this.retryAfter = retryAfter }
}

function createMinuteBudget() {
  const windows = new Map<string, { started: number; count: number }>()
  return (key: string, limit: number) => {
    const now = Date.now()
    const entry = windows.get(key)
    if (entry && now - entry.started < MINUTE_MS) return ++entry.count <= limit
    if (windows.size >= MAX_TRACKED) for (const [name, value] of windows) if (now - value.started >= MINUTE_MS) windows.delete(name)
    while (windows.size >= MAX_TRACKED) windows.delete(windows.keys().next().value!)
    windows.delete(key); windows.set(key, { started: now, count: 1 })
    return true
  }
}

/**
 * Devices can enrol and append process records here, and nothing else: there is no read route and no reply that
 * changes what a device does.
 *
 * osquery ignores HTTP status codes. It deletes its local copy of a batch unless the JSON reply has an `error`
 * member, so every refusal must carry one. `node_invalid` is never sent: it would make devices throw away their key.
 */
export function createEndpointReceiver(store: EndpointReceiverStore, options: EndpointReceiverOptions = {}) {
  const app = new Hono()
  const guard = createFailedTokenGuard()
  const enrolmentBudget = createMinuteBudget()
  const enrolReads = { held: 0 }
  const logReads = { held: 0 }
  const workspaceReads = new Map<string, { held: number }>()
  const inFlight = new Set<string>()
  const refuse = (c: Context, status: 400 | 401 | 403 | 404 | 405 | 408 | 413 | 429 | 503, error: string) => c.json({ error }, status)

  const readBody = async (c: Context, limit: number) => {
    const declared = c.req.header('content-length')
    if (declared !== undefined && !/^\d+$/.test(declared)) throw new ValidationError()
    if ((declared !== undefined && Number(declared) > limit) || c.req.header('content-encoding') !== undefined) throw new BodyLimitError()
    if (!/^application\/json\b/i.test(c.req.header('content-type') ?? '')) throw new ValidationError()
    // Program arguments can hold any bytes. A strict decoder would refuse the batch, and the device would resend it forever.
    return readBoundedJson(c.req.raw, limit, limit === MAX_ENROL_BYTES ? ENROL_READ_TIMEOUT_MS : BODY_READ_TIMEOUT_MS, { tolerateInvalidUtf8: true })
  }
  const withBodySlot = async <T>(counter: { held: number }, limit: number, run: () => Promise<T>) => {
    const result = await withSlot(counter, limit, run)
    if (result === SLOTS_FULL) throw new Refusal(503, 'Receiver is busy', 5)
    return result
  }
  const withLogSlot = async <T>(workspaceKey: string, run: () => Promise<T>) => {
    const own = workspaceReads.get(workspaceKey) ?? { held: 0 }
    workspaceReads.set(workspaceKey, own)
    try { return await withBodySlot(own, LOG_BODY_READS_PER_WORKSPACE, () => withBodySlot(logReads, LOG_BODY_READS, run)) }
    finally { if (own.held === 0 && workspaceReads.get(workspaceKey) === own) workspaceReads.delete(workspaceKey) }
  }

  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store'); c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer'); c.header('X-Robots-Tag', 'noindex, nofollow')
  })
  app.get('/health', c => c.json({ status: 'ok' }))
  app.use(`${ENDPOINT_PREFIX}/*`, async (c, next) => {
    if (c.req.method !== 'POST') { c.header('Allow', 'POST'); return refuse(c, 405, 'Method not allowed') }
    if (new URL(c.req.url).search || c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) throw new ValidationError()
    await next()
  })

  app.post(`${ENDPOINT_PREFIX}/enroll`, async c => {
    const networks = options.clientNetworks?.(c) ?? null
    const allowed = networks
      ? networks.every((network, index) => enrolmentBudget(network, index === 0 ? ENROLMENTS_PER_MINUTE.network : ENROLMENTS_PER_MINUTE.wideNetwork))
      : enrolmentBudget('everyone', ENROLMENTS_PER_MINUTE.everyone)
    if (!allowed) throw new Refusal(429, 'Too many enrolment attempts. Try again in a minute', 60)
    const enrolment = await withBodySlot(enrolReads, ENROL_BODY_READS, async () => parseEnrolment(await readBody(c, MAX_ENROL_BYTES)))
    const { codeHash } = enrolment
    const key = newDeviceKey()
    // One answer for unknown, used and expired codes, so a guess learns nothing.
    if (!codeHash || !(await store.enroll({ ...enrolment, codeHash, id: randomUUID(), keyHash: deviceKeyHash(key)! }))) {
      throw new Refusal(401, 'Enrolment code was not accepted. Ask an administrator for a new one')
    }
    return c.json({ node_key: key })
  })

  app.post(`${ENDPOINT_PREFIX}/log`, async c => {
    const header = c.req.header('authorization') ?? ''
    const key = header.startsWith('NodeKey ') ? header.slice(8) : ''
    const hash = deviceKeyHash(key)
    if (!hash || guard.knownRejected(hash)) throw new Refusal(401, 'Device key was not accepted')
    const networks = options.clientNetworks?.(c) ?? null
    if (!guard.knownAccepted(hash) && guard.blocked(networks)) throw new Refusal(429, 'Too many rejected device keys', 60)
    if (inFlight.has(hash)) throw new Refusal(429, 'A batch from this device is already being stored', 1)
    inFlight.add(hash)
    try {
      const access = await store.authorize(hash)
      if (!access) { guard.recordFailure(networks, hash); throw new Refusal(401, 'Device key was not accepted') }
      guard.recordSuccess(hash)
      if (access.status !== 'active') throw new Refusal(403, access.status === 'pending' ? 'Device is waiting for administrator approval' : 'Device access was revoked')
      if (!access.allowed) throw new Refusal(429, 'Device request limit reached', access.retryAfterSeconds)
      return await withLogSlot(access.workspaceKey, async () => {
        const batch = parseLogBatch(await readBody(c, MAX_LOG_BYTES))
        if (batch.nodeKey !== key) throw new Refusal(401, 'Device key was not accepted')
        // Agent diagnostics are acknowledged so the device can delete them. Only a known reason is kept, never the text.
        if (batch.kind === 'status' && batch.health) await store.reportHealth(hash, batch.health)
        if (batch.kind === 'result') {
          if (!(await store.ingest(hash, batch.rows, batch.dropped))) throw new Refusal(403, 'Device access was revoked')
          // After storing, because a finding points at its record. If this fails, the device sends the batch again.
          const matches = matchDeviceRules(batch.rows)
          if (matches.length > 0) await store.raiseFindings(hash, access.workspaceKey, matches)
        }
        return c.json({})
      })
    } finally { inFlight.delete(hash) }
  })

  app.notFound(c => refuse(c, 404, 'Route not found'))
  app.onError((error, c) => {
    if (error instanceof Refusal) {
      if (error.retryAfter !== undefined) c.header('Retry-After', String(error.retryAfter))
      return refuse(c, error.status, error.message)
    }
    if (error instanceof ValidationError) return refuse(c, 400, 'Request could not be validated')
    if (error instanceof BodyLimitError) return refuse(c, 413, 'Request is too large or compressed')
    if (error instanceof BodyTimeoutError) return refuse(c, 408, 'Request body timed out')
    options.onUnavailable?.()
    return refuse(c, 503, 'Receiver is temporarily unavailable')
  })
  return app
}
