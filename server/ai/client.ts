export type AiTask = 'explain' | 'spread' | 'gaps' | 'report' | 'case' | 'briefing'
export type AiStyle = 'plain' | 'technical'
export type AskModel = (task: AiTask, style: AiStyle, facts: string) => Promise<string | null>

const MAX_REPLY = 24_000

/** Only an address and key set by the operator are ever used; nothing a customer types can change where this goes. */
export function aiSettings(env: Record<string, string | undefined>): { url: URL; key: string } | null {
  const { SENTINEL_AI_URL: address, SENTINEL_AI_KEY: key } = env
  if (!address && !key) return null
  const url = address && URL.canParse(address) ? new URL(address) : null
  if (!url || url.protocol !== 'https:' || url.port || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('SENTINEL_AI_URL must look like https://veycord-ai.example.workers.dev')
  if (!key || !/^[A-Za-z0-9_-]{43,128}$/.test(key)) throw new Error('SENTINEL_AI_KEY must be a long random key')
  return { url: new URL('/v1/answer', url), key }
}

/** Null means there is no usable answer. The reason is never passed on, because the reply is not trusted. */
export function createAiClient(settings: { url: URL; key: string }, fetcher: typeof fetch = (input, init) => fetch(input, init)): AskModel {
  return async (task, style, facts) => {
    try {
      const response = await fetcher(settings.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.key}` }, body: JSON.stringify({ task, style, facts }), redirect: 'error', signal: AbortSignal.timeout(45_000) })
      if (!response.ok) { await response.body?.cancel(); return null }
      const reader = response.body?.getReader(), decoder = new TextDecoder()
      if (!reader) return null
      let text = ''
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        text += decoder.decode(part.value, { stream: true })
        if (text.length > MAX_REPLY) { await reader.cancel(); return null }
      }
      const reply = JSON.parse(text) as { answer?: unknown } | null
      return typeof reply?.answer === 'string' ? reply.answer : null
    } catch { return null }
  }
}
