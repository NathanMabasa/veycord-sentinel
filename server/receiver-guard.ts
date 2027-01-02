import { ValidationError } from './private-validation.js'

/** Shared by the machine-facing receivers (collector and endpoint). Nothing here reads application data. */
export const FAILED_TOKENS_PER_NETWORK = 20
/** IPv6 callers usually hold a /64 and can often rotate across a /48, so the wider network gets its own budget. */
export const FAILED_TOKENS_PER_WIDE_NETWORK = 60
export const FAILURE_WINDOW_MS = 60_000
const MAX_TRACKED = 10_000
const ACCEPTED_MEMORY_MS = 10 * 60_000

/**
 * Unknown tokens cost a database lookup before any per-credential limit applies. This bounds that cost per client
 * network and remembers rejected hashes briefly, so a flood of guesses never reaches the database pool. A blocked
 * network still admits credentials that resolved recently, so a guesser sharing a NAT address or IPv6 /64 with a
 * real collector cannot lock it out. Without a trusted network there is no per-client key, and a shared failure
 * bucket would let one caller lock out every collector, so only the rejected-hash memory applies.
 */
export function createFailedTokenGuard() {
  const now = Date.now
  const failures = new Map<string, { started: number; count: number }>()
  const rejected = new Map<string, number>()
  const accepted = new Map<string, { until: number; workspaceId?: string }>()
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
      return (accepted.get(hash)?.until ?? 0) > now()
    },
    /** Only for sharing out turns. Storage decides again on every request what a key may do. */
    workspaceOf(hash: string) { return accepted.get(hash)?.workspaceId },
    recordSuccess(hash: string, workspaceId?: string) {
      prune(accepted, value => value.until <= now())
      accepted.delete(hash); accepted.set(hash, { until: now() + ACCEPTED_MEMORY_MS, workspaceId })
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

export const SLOTS_FULL = Symbol('slots full')
/** The counter is taken and released synchronously around one awaited step, so no path (error, 408, 413) can leak it. */
export async function withSlot<T>(counter: { held: number }, limit: number, run: () => Promise<T>): Promise<T | typeof SLOTS_FULL> {
  if (counter.held >= limit) return SLOTS_FULL
  counter.held++
  try { return await run() } finally { counter.held-- }
}

/**
 * Like withSlot, but a caller that finds every place taken waits briefly for its turn, in order of arrival. Both the
 * number that may wait and how long are bounded, so a flood is still refused and never piles up. One request passes the
 * same patience to every line it joins, so its waits together stay within that.
 */
export type Patience = { ms: number }
export function createSlots(limit: number, mostWaiting: number) {
  const waiting: (() => void)[] = []
  let held = 0
  const turn = (waitMs: number) => new Promise<boolean>(resolve => {
    const go = () => { clearTimeout(timer); resolve(true) }
    const timer = setTimeout(() => { waiting.splice(waiting.indexOf(go), 1); resolve(false) }, waitMs)
    waiting.push(go)
  })
  return {
    idle: () => held === 0 && waiting.length === 0,
    async run<T>(patience: Patience, work: () => Promise<T>): Promise<T | typeof SLOTS_FULL> {
      if (held < limit) held++
      else {
        if (waiting.length >= mostWaiting || patience.ms <= 0) return SLOTS_FULL
        const started = performance.now()
        const mine = await turn(patience.ms)
        patience.ms -= performance.now() - started
        if (!mine) return SLOTS_FULL
      }
      // The place passes straight to the next in line, so a newcomer cannot slip in between.
      try { return await work() } finally { const next = waiting.shift(); if (next) next(); else held-- }
    },
  }
}

export class BodyLimitError extends Error {}
export class BodyTimeoutError extends Error {}
/** The sender went away halfway. It may try again, and nothing of ours is broken. */
export class BodyInterruptedError extends Error {}
export async function readBoundedJson(request: Request, maxBytes: number, timeoutMs: number, options: { tolerateInvalidUtf8?: boolean } = {}): Promise<unknown> {
  if (!request.body) throw new ValidationError()
  const reader = request.body.getReader()
  const buffer = new Uint8Array(maxBytes)
  let size = 0
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; void reader.cancel().catch(() => {}) }, timeoutMs)
  try {
    while (true) {
      const { done, value } = await reader.read().catch(() => { throw timedOut ? new BodyTimeoutError() : new BodyInterruptedError() })
      if (timedOut) throw new BodyTimeoutError()
      if (done) break
      if (size + value.byteLength > buffer.byteLength) {
        void reader.cancel().catch(() => {})
        throw new BodyLimitError()
      }
      buffer.set(value, size)
      size += value.byteLength
    }
    const declared = request.headers.get('content-length')
    if (declared !== null && Number(declared) !== size) throw new ValidationError()
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: !options.tolerateInvalidUtf8 }).decode(buffer.subarray(0, size))) } catch { throw new ValidationError() }
  } finally { clearTimeout(timer); reader.releaseLock() }
}
