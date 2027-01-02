import { createHash } from 'node:crypto'
import type { UptimeEmail, UptimeSchedule } from '../data-model.js'
import type { CheckResult } from './checker.js'
import { isCheckReason } from './reasons.js'

const TICK_MS = 10_000
// Below the checker's 20 places, so people adding a website and scheduled checks do not push each other out.
const BATCH = 15
const EMAIL_BATCH = 10

/** The checker runs beside the application and is never reached over a network, so only loopback is accepted. */
export function checkerUrl(setting: string | undefined): URL | null {
  if (!setting) return null
  const url = URL.canParse(setting) ? new URL(setting) : null
  if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.search || url.username || url.password) throw new Error('SENTINEL_UPTIME_CHECKER_URL must look like http://127.0.0.1:8789')
  return new URL('/check', url)
}

/** The checker talks to strangers' servers, so its answer is treated as untrusted too. Null means it gave no usable answer. */
export function parseCheckResult(value: unknown): CheckResult | null {
  if (!value || typeof value !== 'object') return null
  const { outcome, ms, status, reason, certificateExpiresAt } = value as Record<string, unknown>
  if (outcome === 'unknown') return { outcome }
  const expires = typeof certificateExpiresAt === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]{8,12}Z$/.test(certificateExpiresAt) && Number.isFinite(Date.parse(certificateExpiresAt)) ? certificateExpiresAt : null
  const code = Number.isInteger(status) && Number(status) >= 0 && Number(status) <= 999 ? Number(status) : null
  if (outcome === 'up' && typeof ms === 'number' && Number.isInteger(ms) && ms >= 0 && code !== null) return { outcome, ms, status: code, certificateExpiresAt: expires }
  if (outcome === 'blocked' && isCheckReason(reason)) return { outcome, reason }
  if (outcome === 'down' && isCheckReason(reason)) return { outcome, reason, status: code, certificateExpiresAt: expires }
  return null
}

export function createCheckerClient(endpoint: URL, fetcher: typeof fetch = fetch) {
  return async (url: string, trial = false, workspaceId = ''): Promise<CheckResult | null> => {
    try {
      const response = await fetcher(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, trial, group: workspaceId && createHash('sha256').update(`uptime\n${workspaceId}`).digest('hex') }), redirect: 'error', signal: AbortSignal.timeout(20_000) })
      if (!response.ok) { await response.body?.cancel(); return null }
      const reader = response.body?.getReader(), decoder = new TextDecoder()
      if (!reader) return null
      let text = ''
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        text += decoder.decode(part.value, { stream: true })
        if (text.length > 1000) { await reader.cancel(); return null }
      }
      return parseCheckResult(JSON.parse(text))
    } catch { return null }
  }
}

type Parts = {
  store: UptimeSchedule
  check: (url: string, trial?: boolean, workspaceId?: string) => Promise<CheckResult | null>
  /** How many people were and were not reached. Null when email is not set up. */
  notify: ((email: UptimeEmail) => Promise<{ sent: number; failed: number }>) | null
  alert?: (event: string) => void
}

export function createUptimeSchedule({ store, check, notify, alert = () => {} }: Parts) {
  let stopping = false
  async function runChecks() {
    // Stops after a few rounds, so a long queue cannot hold back the emails.
    for (let round = 0; round < 5 && !stopping; round++) {
      const due = await store.claimUptimeChecks(BATCH)
      let unanswered = 0, inconclusive = 0
      const outcomes = await Promise.allSettled(due.map(async item => {
        const result = await check(item.url, false, item.workspaceId)
        if (!result) unanswered += 1
        else if (result.outcome === 'unknown') inconclusive += 1
        await store.recordUptimeCheck(item, result ?? { outcome: 'unknown' })
      }))
      if (outcomes.some(outcome => outcome.status === 'rejected')) alert('uptime.schedule_failed')
      if (unanswered) alert('uptime.checker_unavailable')
      if (inconclusive) alert('uptime.check_inconclusive')
      if (due.length < BATCH) return
    }
  }
  async function runEmails() {
    if (!notify) return
    // One at a time, so stopping or a database error never leaves a pile of claimed emails behind.
    for (let count = 0; count < EMAIL_BATCH && !stopping; count++) {
      const [email] = await store.claimUptimeEmails(1)
      if (!email) return
      const { sent, failed } = await notify(email).catch(() => ({ sent: 0, failed: 1 }))
      if (!sent || failed) alert('uptime.email_failed')
      await store.finishUptimeEmail(email, sent)
      // A slow mail service must not hold back the next checks. The rest of the queue waits for the next round.
      if (!sent) return
    }
  }
  let running: Promise<void> | null = null
  const tick = () => running ??= (async () => {
    try { await runChecks(); await runEmails() } catch { alert('uptime.schedule_failed') } finally { running = null }
  })()
  return {
    tick,
    start() {
      const timer = setInterval(() => { void tick() }, TICK_MS)
      timer.unref()
      return async () => { stopping = true; clearInterval(timer); await running }
    },
  }
}

/** One line for the operator per kind of problem per five minutes, naming no website or person. */
export function operatorAlerts(write: (line: string) => void = line => { process.stderr.write(line) }) {
  const last = new Map<string, number>()
  return (event: string) => {
    if (Date.now() - (last.get(event) ?? 0) < 300_000) return
    last.set(event, Date.now())
    write(`${JSON.stringify({ level: 'alert', event, at: new Date().toISOString() })}\n`)
  }
}

/** For a request that failed because of us. Says which part and nothing about the request. */
export const reportTrouble = operatorAlerts()
