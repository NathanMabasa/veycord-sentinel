import { useCallback, useEffect, useRef, useState } from 'react'
import { scope, send, type Reply } from './devices'
import { readable } from './readable'

export type AiStyle = 'plain' | 'technical'
export type AiAsk = 'explain' | 'spread' | 'gaps' | 'report'
type Point = { text: string; evidence: number[] }
export type Evidence = { number: number; title: string; detail: string; at: string | null; item?: { kind: 'finding' | 'outage' | 'key'; id: string } }
export type Answer = { answer: { lead: string; what: Point[]; why: Point[]; next: string[] }; evidence: Evidence[]; at: string }
export type AiKind = AiAsk | 'case' | 'briefing'
export type AiStatus = {
  connected: boolean; enabled: boolean
  limits: { person: number; workspace: number }; today: { person: number; workspace: number }
  week: { requests: number; hidden: number; removed: number; answers: number; falseEvidence: number; unsafe: number }
  recent: { id: string; kind: AiKind; state: 'running' | 'allowed' | 'blocked' | 'failed'; reason: string | null; hidden: number; removed: number; at: string }[]
}
export type Subject = { kind: 'finding'; id: string; name: string; severity: string; reason: string; techniqueId: string } | { kind: 'case'; id: string; name: string }

const API = '/api/workspace/v1/ai'
/** The server gives the model 45 seconds. */
const ANSWER_TIMEOUT_MS = 55_000
const post = <T,>(workspaceId: string, path: string, body: unknown, timeout?: number) => send<T>(`${API}${path}`, { method: 'POST', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 'Veycord AI could not answer right now.', timeout)

export const switchAi = (workspaceId: string, enabled: boolean) => post<{ enabled: boolean }>(workspaceId, '/switch', { enabled })
/** Leaving a page does not stop its answer, so the next question may have to wait for it. */
async function patiently<T>(ask: () => Promise<Reply<T>>, wanted: () => boolean): Promise<Reply<T>> {
  for (let attempt = 0; ; attempt++) {
    const reply = await ask()
    if (reply.ok) return { ...reply, data: readable(reply.data) }
    if (reply.code !== 'AI_BUSY' || attempt === 7) return reply
    await new Promise(resolve => setTimeout(resolve, 7000))
    if (!wanted()) return reply
  }
}
export const askBriefing = (workspaceId: string, wanted: () => boolean): Promise<Reply<Answer | { quiet: true }>> => patiently(() => post(workspaceId, '/briefing', { style: 'plain' }, ANSWER_TIMEOUT_MS), wanted)
export const askAbout = (workspaceId: string, subject: Subject, ask: AiAsk, style: AiStyle, wanted: () => boolean): Promise<Reply<Answer>> => patiently(() => subject.kind === 'case'
  ? post(workspaceId, `/cases/${subject.id}`, { style }, ANSWER_TIMEOUT_MS)
  : post(workspaceId, `/findings/${subject.id}`, { ask, style }, ANSWER_TIMEOUT_MS), wanted)

/** Read again whenever one of the AI pages opens. */
export function useAiStatus(workspaceId: string | null, page: string) {
  const [state, setState] = useState<{ status: AiStatus | null; problem: string }>({ status: null, problem: '' })
  const latest = useRef(0)
  const refresh = useCallback(async () => {
    if (!workspaceId) return
    const request = ++latest.current
    const reply = await send<AiStatus>(API, { headers: scope(workspaceId) }, 'Veycord AI could not be loaded.')
    if (request !== latest.current) return
    setState(current => reply.ok ? { status: reply.data, problem: '' } : { ...current, problem: reply.message })
  }, [workspaceId])
  useEffect(() => { void refresh() }, [refresh, page])
  return { ...state, refresh }
}
