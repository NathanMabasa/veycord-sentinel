import { isRecord, parseRfc3339 } from './private-validation.js'

export const KEV_SOURCE = 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog'
const feedUrl = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'
const maximumFeedBytes = 8 * 1024 * 1024
const refreshInterval = 6 * 60 * 60 * 1000
const failureBackoff = 5 * 60 * 1000
const maximumSnapshotAge = 7 * 24 * 60 * 60 * 1000
export const canonicalCve = (value: unknown): string | null => {
  if (typeof value !== 'string' || !/^CVE-\d{4}-\d{4,19}$/i.test(value)) return null
  return value.toUpperCase()
}

export type KevSnapshot = {
  version: string
  releasedAt: string
  retrievedAt: string
  entries: ReadonlyMap<string, { dateAdded: string; requiredAction?: string }>
}
export type KevState = { state: 'unavailable' } | { state: 'fresh' | 'stale'; snapshot: KevSnapshot }

function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && parseRfc3339(value + 'T00:00:00Z') !== null
}

export function parseKevCatalog(input: unknown, retrievedAt: number): KevSnapshot {
  if (!isRecord(input) || typeof input.catalogVersion !== 'string' || !/^\d{4}\.\d{2}\.\d{2}$/.test(input.catalogVersion) ||
      typeof input.dateReleased !== 'string' || !Array.isArray(input.vulnerabilities) ||
      input.count !== input.vulnerabilities.length || input.count < 1 || input.count > 10_000) throw new Error('Invalid KEV catalog')
  const released = parseRfc3339(input.dateReleased)
  if (released === null || released > retrievedAt + 24 * 60 * 60 * 1000) throw new Error('Invalid KEV release date')
  const entries = new Map<string, { dateAdded: string; requiredAction?: string }>()
  for (const entry of input.vulnerabilities) {
    if (!isRecord(entry)) throw new Error('Invalid KEV entry')
    const cve = canonicalCve(entry.cveID)
    if (!cve || entries.has(cve) || !validDate(entry.dateAdded) ||
        Date.parse(entry.dateAdded) > released + 24 * 60 * 60 * 1000) throw new Error('Invalid KEV entry')
    const action = entry.requiredAction
    if (action !== undefined && (typeof action !== 'string' || action.length > 1024)) throw new Error('Invalid KEV entry')
    entries.set(cve, { dateAdded: entry.dateAdded, ...(typeof action === 'string' ? { requiredAction: action } : {}) })
  }
  return { version: input.catalogVersion, releasedAt: new Date(released).toISOString(), retrievedAt: new Date(retrievedAt).toISOString(), entries }
}

async function readFeed(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error('KEV feed unavailable')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let bytes = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > maximumFeedBytes) throw new Error('KEV feed exceeds its size limit')
      text += decoder.decode(chunk.value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/** Public reference data only. A failed refresh never overwrites the last validated snapshot. */
export function createKevCatalog(fetchFeed: typeof fetch = fetch, now = Date.now) {
  let snapshot: KevSnapshot | undefined
  let nextRefresh = 0
  let inflight: Promise<void> | undefined
  return async (): Promise<KevState> => {
    if (now() >= nextRefresh && !inflight) {
      inflight = (async () => {
        try {
          const response = await fetchFeed(feedUrl, {
            signal: AbortSignal.timeout(4000), redirect: 'error', headers: { accept: 'application/json' },
          })
          const fresh = parseKevCatalog(await readFeed(response), now())
          if (snapshot && Date.parse(fresh.releasedAt) < Date.parse(snapshot.releasedAt)) throw new Error('Older KEV snapshot')
          snapshot = fresh
          nextRefresh = now() + refreshInterval
        } catch {
          nextRefresh = now() + failureBackoff
        }
      })().finally(() => { inflight = undefined })
    }
    await inflight
    if (!snapshot) return { state: 'unavailable' }
    const age = now() - Date.parse(snapshot.releasedAt)
    return { state: age <= maximumSnapshotAge ? 'fresh' : 'stale', snapshot }
  }
}

export class KevCatalog {
  readonly state: () => Promise<KevState>

  constructor(fetchFeed: typeof fetch = fetch, now = Date.now) {
    this.state = createKevCatalog(fetchFeed, now)
  }

  start() {
    const timer = setInterval(() => { void this.state() }, refreshInterval).unref()
    return () => clearInterval(timer)
  }
}
