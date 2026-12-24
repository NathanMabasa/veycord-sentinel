import { DurableObject } from 'cloudflare:workers'
import { DAILY_NEURONS, MAX_OUTPUT_TOKENS, mostItCanCost, realCost } from './cost'
import { FORM, RULES, STYLES, TASKS } from './prompts'

interface Env {
  AI: { run(model: string, input: unknown): Promise<unknown> }
  ALLOWANCE: DurableObjectNamespace<Allowance>
  VEYCORD_AI_KEY: string
}
/** Cloudflare retires models, and its price page can still list one that is gone. A change needs cost.ts and a real test. */
const MODEL = '@cf/google/gemma-4-26b-a4b-it'
const MAX_BODY = 12_000
const encoder = new TextEncoder()

/** One counter for the whole service, so requests that arrive together cannot both take the last of the allowance. */
export class Allowance extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, used INTEGER NOT NULL)')
  }
  /** The day the amount was taken from, or null when it does not fit any more. */
  reserve(amount: number): string | null {
    const day = new Date().toISOString().slice(0, 10)
    const used = Number(this.ctx.storage.sql.exec('SELECT used FROM days WHERE day = ?', day).toArray()[0]?.used ?? 0)
    if (used + amount > DAILY_NEURONS) return null
    this.ctx.storage.sql.exec('DELETE FROM days WHERE day < ?', day)
    this.ctx.storage.sql.exec('INSERT INTO days (day, used) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET used = excluded.used', day, used + amount)
    return day
  }
  settle(day: string, reserved: number, real: number): void {
    this.ctx.storage.sql.exec('UPDATE days SET used = MAX(0, used + ?) WHERE day = ?', real - reserved, day)
  }
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

async function allowed(request: Request, key: string): Promise<boolean> {
  if (!key || key.length < 43) return false
  const digest = (value: string) => crypto.subtle.digest('SHA-256', encoder.encode(value))
  const [given, wanted] = await Promise.all([digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${key}`)])
  return crypto.subtle.timingSafeEqual(given, wanted)
}

async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let text = '', size = 0
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength
    if (size > MAX_BODY) { await reader.cancel(); return null }
    text += decoder.decode(part.value, { stream: true })
  }
  return text + decoder.decode()
}

function textOf(result: unknown): string | null {
  const value = result as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null
  const text = value?.response ?? value?.choices?.[0]?.message?.content
  return typeof text === 'string' ? text : text && typeof text === 'object' ? JSON.stringify(text) : null
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!await allowed(request, env.VEYCORD_AI_KEY)) return reply(404, { error: 'not found' })
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1/answer') return reply(404, { error: 'not found' })
    const text = await readBody(request)
    let body: Record<string, unknown> | null = null
    try { body = text === null ? null : JSON.parse(text) } catch { /* refused just below */ }
    const { task, style, facts } = body ?? {}
    if (typeof task !== 'string' || typeof style !== 'string' || typeof facts !== 'string' || !Object.hasOwn(TASKS, task) || !Object.hasOwn(STYLES, style)) return reply(400, { error: 'invalid request' })
    const system = `${RULES}\n${TASKS[task]}\n${STYLES[style]}`
    const user = `${facts}`
    const reserved = mostItCanCost(encoder.encode(system + user).byteLength)
    const allowance = env.ALLOWANCE.getByName('service')
    const day = await allowance.reserve(reserved)
    if (!day) return reply(429, { error: 'daily allowance used' })
    // If the call fails the reservation stays, because the model may have done the work.
    try {
      const result = await env.AI.run(MODEL, { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: MAX_OUTPUT_TOKENS, temperature: 0.2, response_format: FORM, chat_template_kwargs: { enable_thinking: false } })
      await allowance.settle(day, reserved, realCost((result as { usage?: unknown } | null)?.usage, reserved))
      const answer = textOf(result)
      return answer ? reply(200, { answer }) : reply(502, { error: 'no answer' })
    } catch { return reply(502, { error: 'no answer' }) }
  },
}
