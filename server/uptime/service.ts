import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { CheckResult } from './checker.js'

export const MAX_PARALLEL_CHECKS = 20

/** The checker's only door: one question in, one small answer out. It holds no database login, key or customer data. */
export function createCheckerApp(check: (url: string, trial: boolean, group: string) => Promise<CheckResult>) {
  const app = new Hono()
  let running = 0
  app.post('/check', bodyLimit({ maxSize: 2048, onError: c => c.json({ error: 'too_large' }, 413) }), async c => {
    // A web page can post text/plain across origins without permission, but not JSON.
    if (c.req.header('content-type') !== 'application/json') return c.json({ error: 'invalid' }, 415)
    const body = await c.req.json().catch(() => null) as { url?: unknown; trial?: unknown; group?: unknown } | null
    if (typeof body?.url !== 'string') return c.json({ error: 'invalid' }, 400)
    const group = body.group ?? ''
    if (typeof group !== 'string' || group.length > 64) return c.json({ error: 'invalid' }, 400)
    if (running >= MAX_PARALLEL_CHECKS) return c.json({ error: 'busy' }, 503)
    running += 1
    try { return c.json(await check(body.url, body.trial === true, group)) } finally { running -= 1 }
  })
  app.notFound(c => c.json({ error: 'not_found' }, 404))
  app.onError((_error, c) => c.json({ error: 'failed' }, 500))
  return app
}

/** The checker visits addresses that strangers type in, so it must never start next to something worth stealing. */
export function assertCheckerEnvironment(env: Record<string, string | undefined>): void {
  const harmless = new Set(['SENTINEL_HOST', 'SENTINEL_PORT', 'SENTINEL_UPTIME_HOST', 'SENTINEL_UPTIME_BLOCKED_ADDRESSES'])
  for (const [name, value] of Object.entries(env)) {
    if (value && !harmless.has(name) && /^(?:SENTINEL_|DATABASE_|POSTGRES_|RESTORE_|PG)/.test(name)) throw new Error('The uptime checker must not receive application or database settings')
  }
}
