import { Resolver } from 'node:dns/promises'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect, type BlockList } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { isPublicAddress, monitorUrl } from './address.js'
import type { CheckReason } from './reasons.js'

export type CheckResult =
  | { outcome: 'up'; ms: number; status: number; certificateExpiresAt: string | null }
  | { outcome: 'down'; reason: CheckReason; status: number | null; certificateExpiresAt: string | null }
  /** The address itself is not one we will visit. */
  | { outcome: 'blocked'; reason: CheckReason }
  /** This checker has no working connection, so it cannot say anything about the website. */
  | { outcome: 'unknown' }

type Answer = { status: number; location: string | null; certificateExpiresAt: string | null }
export type CheckerParts = {
  resolve: (host: string, signal: AbortSignal) => Promise<string[]>
  visit: (url: URL, address: string, signal: AbortSignal) => Promise<Answer>
  online: () => Promise<boolean>
  timeoutMs: number
}

const MAX_REDIRECTS = 5
// Many names can lead to one server, so the limit that protects a website counts its address, on every redirect too.
export const MAX_VISITS_PER_ADDRESS = 60
// Adding a website may use a third of that, so trying out addresses cannot stop the checks other workspaces rely on.
export const MAX_TRIAL_VISITS_PER_ADDRESS = 20
const TRIAL_TIMEOUT_MS = 5000
// And one workspace may use a quarter, or its websites could crowd out others that share an address with them.
export const MAX_WORKSPACE_VISITS_PER_ADDRESS = 15
// One complete check, including every redirect it may follow.
const RESERVED_VISITS_PER_WORKSPACE = MAX_REDIRECTS + 1
/** Even reserved visits stop here, so many workspaces together cannot flood one server. */
const MAX_VISITS_WITH_RESERVED = 240
// These answers show a working server that does not want an anonymous robot, which is not an outage.
const REFUSALS = new Set([401, 403, 405, 429])
class TooManyVisits extends Error {}
class CheckFailure extends Error { constructor(readonly reason: CheckReason, readonly blocked = false) { super(reason) } }

/** Asks DNS directly, so the hosts file and local names are never used. */
async function resolve(host: string, signal: AbortSignal): Promise<string[]> {
  const resolver = new Resolver({ timeout: 2500, tries: 2 })
  const cancel = () => resolver.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  const lookup = async (kind: 'resolve4' | 'resolve6') => {
    try { return await resolver[kind](host) } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENODATA') return []
      throw new CheckFailure(code === 'ENOTFOUND' ? 'dns_not_found' : signal.aborted ? 'timeout' : 'dns_failed')
    }
  }
  try {
    const four = await lookup('resolve4')
    return four.length ? four : await lookup('resolve6')
  } finally { signal.removeEventListener('abort', cancel) }
}

/** Connects to the exact address that was checked. Handing the name to the HTTP client would look it up a second time. */
export function visit(url: URL, address: string, signal: AbortSignal, port = url.protocol === 'https:' ? 443 : 80): Promise<Answer> {
  return new Promise((done, fail) => {
    const secure = url.protocol === 'https:'
    const options = {
      host: address, port, path: url.pathname + url.search, method: 'GET', agent: false as const, signal, maxHeaderSize: 16_384,
      headers: { host: url.host, 'user-agent': 'VeycordUptime/1.0 (+https://veycordsentinel.com)', accept: '*/*', connection: 'close' },
    }
    const answered = (response: IncomingMessage) => {
      const expires = secure ? Date.parse((response.socket as TLSSocket).getPeerCertificate().valid_to) : NaN
      done({ status: response.statusCode ?? 0, location: response.headers.location ?? null, certificateExpiresAt: Number.isFinite(expires) ? new Date(expires).toISOString() : null })
      // Only the headers matter; the page itself is never downloaded.
      response.on('error', () => {})
      response.destroy()
    }
    const outgoing = secure ? httpsRequest({ ...options, servername: url.hostname }, answered) : httpRequest(options, answered)
    outgoing.on('error', fail)
    // Without these, a server that answers "101 Switching Protocols" closes the connection and nothing else is reported.
    outgoing.on('upgrade', (_response, socket) => { socket.destroy(); fail(new Error('upgrade')) })
    outgoing.on('close', () => fail(new Error('closed')))
    outgoing.end()
  })
}

/** Two unrelated, well-known services. If neither answers, the fault is on this side. */
async function online(): Promise<boolean> {
  const reach = async (host: string) => {
    const [address] = await new Resolver({ timeout: 2500, tries: 1 }).resolve4(host)
    await new Promise<void>((done, fail) => {
      const socket = connect({ host: address, port: 443, timeout: 3000 })
      socket.once('connect', () => { socket.destroy(); done() })
      socket.once('timeout', () => { socket.destroy(); fail(new Error('timeout')) })
      socket.once('error', fail)
    })
  }
  return Promise.any([reach('one.one.one.one'), reach('dns.google')]).then(() => true, () => false)
}

function reasonFor(error: unknown, signal: AbortSignal): CheckReason {
  if (error instanceof CheckFailure) return error.reason
  if (signal.aborted) return 'timeout'
  const code = String((error as NodeJS.ErrnoException)?.code ?? '')
  if (code === 'ECONNREFUSED') return 'refused'
  if (code === 'ETIMEDOUT') return 'timeout'
  if (/CERT|SELF_SIGNED|UNABLE_TO_(?:GET|VERIFY)/.test(code)) return 'certificate'
  return 'connection'
}

const noRoute = (error: unknown) => ['ENETUNREACH', 'EADDRNOTAVAIL', 'EHOSTUNREACH'].includes(String((error as NodeJS.ErrnoException)?.code))

export function createChecker(blocked: BlockList, parts: Partial<CheckerParts> = {}) {
  const { resolve: find, visit: open, online: connected, timeoutMs } = { resolve, visit, online, timeoutMs: 10_000, ...parts }
  let visits = new Map<string, number>(), minute = 0
  function countVisit(address: string, trial: boolean, group: string) {
    const current = Math.floor(Date.now() / 60_000)
    if (current !== minute) { visits = new Map(); minute = current }
    const count = (visits.get(address) ?? 0) + 1
    const shared = `${group} ${address}`, own = (visits.get(shared) ?? 0) + 1
    // Neighbours on the same address cannot use up a workspace's first visits, so its outage is still noticed.
    const reserved = !trial && group !== '' && own <= RESERVED_VISITS_PER_WORKSPACE && count <= MAX_VISITS_WITH_RESERVED
    if (count > (trial ? MAX_TRIAL_VISITS_PER_ADDRESS : MAX_VISITS_PER_ADDRESS) && !reserved) throw new TooManyVisits()
    if (group && own > MAX_WORKSPACE_VISITS_PER_ADDRESS) throw new TooManyVisits()
    visits.set(shared, own)
    visits.set(address, count)
  }

  async function follow(start: URL, signal: AbortSignal, trial: boolean, group: string): Promise<Answer> {
    let url = start, earliest: string | null = null
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const addresses = await find(url.hostname, signal)
      if (!addresses.length) throw new CheckFailure('dns_not_found')
      // One private answer among public ones is the shape of a rebinding attempt, so none of them are used.
      if (!addresses.every(address => isPublicAddress(address, blocked))) throw new CheckFailure('private_address', true)
      const [first, second] = addresses
      let answer: Answer
      countVisit(first, trial, group)
      try { answer = await open(url, first, signal) } catch (error) {
        if (first.includes(':') && noRoute(error)) throw new CheckFailure('ipv6_only', true)
        if (signal.aborted || !second) throw error
        countVisit(second, trial, group)
        answer = await open(url, second, signal)
      }
      // Every certificate on the way matters: the first one can end while the last is fine.
      if (answer.certificateExpiresAt && (!earliest || answer.certificateExpiresAt < earliest)) earliest = answer.certificateExpiresAt
      if (![301, 302, 303, 307, 308].includes(answer.status) || !answer.location) return { ...answer, certificateExpiresAt: earliest }
      let next: URL | null = null
      try { next = monitorUrl(new URL(answer.location, url).href) } catch { /* An unreadable address is refused below. */ }
      if (!next) throw new CheckFailure('unsupported', true)
      url = next
    }
    throw new CheckFailure('redirects')
  }

  /** A trial is the visit made before a website is saved. The group stands for a workspace, without naming it. */
  return async function check(raw: string, trial = false, group = ''): Promise<CheckResult> {
    const url = monitorUrl(raw)
    if (!url) return { outcome: 'blocked', reason: 'unsupported' }
    const started = performance.now()
    const signal = AbortSignal.timeout(trial ? Math.min(timeoutMs, TRIAL_TIMEOUT_MS) : timeoutMs)
    let expire = () => {}
    // The deadline holds even if a connection never reports back, so no website can keep a place for itself.
    const deadline = new Promise<never>((_done, fail) => { expire = () => fail(new CheckFailure('timeout')); signal.addEventListener('abort', expire, { once: true }) })
    try {
      const { status, certificateExpiresAt } = await Promise.race([follow(url, signal, trial, group), deadline])
      if ((status >= 200 && status < 400) || REFUSALS.has(status)) return { outcome: 'up', ms: Math.round(performance.now() - started), status, certificateExpiresAt }
      return { outcome: 'down', reason: 'http_error', status, certificateExpiresAt }
    } catch (error) {
      if (error instanceof TooManyVisits) return { outcome: 'unknown' }
      if (error instanceof CheckFailure && error.blocked) return { outcome: 'blocked', reason: error.reason }
      const reason = reasonFor(error, signal)
      if (!await connected()) return { outcome: 'unknown' }
      return { outcome: 'down', reason, status: null, certificateExpiresAt: null }
    } finally { signal.removeEventListener('abort', expire) }
  }
}
