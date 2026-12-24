import { createHash } from 'node:crypto'

/** Far above what a person with several tabs causes: opening the workspace takes about 15 requests. */
export const SESSION_LIMITS = { session: 240, network: 1200 } as const
const WINDOW_MS = 60_000
const MOST_TRACKED = 20_000

/** Reads names and values the way Better Auth does. Otherwise one session written in another way starts a new count. */
function sessionTokens(cookie: string): Set<string> {
  const tokens = new Set<string>()
  for (const part of cookie.split(';')) {
    const at = part.indexOf('=')
    if (at < 0 || !part.slice(0, at).trim().endsWith('session_token')) continue
    let value = part.slice(at + 1).trim()
    if (value.startsWith('"')) value = value.slice(1, -1)
    try { value = decodeURIComponent(value) } catch { /* Used as written, as Better Auth does. */ }
    if (value) tokens.add(value)
  }
  return tokens
}

/**
 * Checking who is signed in costs several queries on a small shared pool, before any workspace limit applies.
 * Counted in memory, so refusing a flood costs the database nothing. Every session cookie in the request is
 * counted, so adding a second one does not start a new allowance.
 */
export function createSessionGuard(now: () => number = Date.now) {
  let lastScan = 0
  const seen = new Map<string, { started: number; count: number }>()
  function over(key: string, limit: number) {
    const entry = seen.get(key)
    if (entry && now() - entry.started < WINDOW_MS) return ++entry.count > limit
    if (seen.size >= MOST_TRACKED && now() - lastScan > 5_000) { lastScan = now(); for (const [old, value] of seen) if (now() - value.started >= WINDOW_MS) seen.delete(old) }
    while (seen.size >= MOST_TRACKED) seen.delete(seen.keys().next().value!)
    seen.delete(key); seen.set(key, { started: now(), count: 1 })
    return false
  }
  return function tooMany(cookie: string | null, network: string | null): boolean {
    const tokens = sessionTokens(cookie ?? '')
    if (tokens.size === 0) return false
    // First, so a network that is over its limit cannot also push other people's counts out of memory.
    if (network && over(`network\n${network}`, SESSION_LIMITS.network)) return true
    if (tokens.size > 4) return true
    return [...tokens].map(token => over(`session\n${createHash('sha256').update(token).digest('hex')}`, SESSION_LIMITS.session)).includes(true)
  }
}
