import { randomUUID } from 'node:crypto'
import { checkAnswer, revealAnswer, type AiAnswer, type AiBlock } from './answer.js'
import type { AiStyle, AiTask, AskModel } from './client.js'
import { briefingBundle, caseBundle, findingBundle, type BriefingItem, type Bundle, type CaseFacts, type Evidence, type FindingFacts } from './facts.js'

export type AiClaim = 'claimed' | 'denied' | 'off' | 'busy' | 'person_limit' | 'workspace_limit' | 'service_limit'
export type AiFinish = { state: 'allowed' | 'blocked' | 'failed'; reason: AiBlock | 'unavailable' | null; hidden: number; removed: number; answer: AiAnswer | null }
export type AiOverview = {
  enabled: boolean
  today: { person: number; workspace: number }
  week: { requests: number; hidden: number; removed: number; answers: number; falseEvidence: number; unsafe: number }
  recent: { id: string; kind: AiTask; state: 'running' | AiFinish['state']; reason: string | null; hidden: number; removed: number; at: string }[]
}
export interface AiStore {
  aiEnabled(): Promise<boolean>
  aiOverview(): Promise<AiOverview>
  setAiEnabled(enabled: boolean): Promise<'done' | 'denied' | 'limit'>
  aiFindingFacts(id: string): Promise<FindingFacts | null>
  aiCaseFacts(id: string): Promise<CaseFacts | null>
  aiBriefingItems(): Promise<BriefingItem[]>
  savedAiAnswer(kind: AiTask, subject: string | null, style: AiStyle, hash: string): Promise<{ answer: unknown; at: string } | null>
  claimAiRequest(input: { id: string; kind: AiTask; subject: string | null; style: AiStyle; hash: string }): Promise<AiClaim>
  finishAiRequest(id: string, result: AiFinish): Promise<boolean>
}
export type AiReply =
  | { kind: 'answer'; answer: AiAnswer; evidence: Evidence[]; at: string }
  | { kind: 'quiet' | 'missing' | 'stopped' | 'unavailable' }
  | { kind: 'blocked'; reason: AiBlock }
  | { kind: Exclude<AiClaim, 'claimed'> }

export function createAiDesk(store: AiStore, ask: AskModel) {
  async function reply(task: AiTask, subject: string | null, style: AiStyle, bundle: Bundle): Promise<AiReply> {
    const { facts, hash, evidence, masker } = bundle
    const saved = await store.savedAiAnswer(task, subject, style, hash)
    if (saved) {
      // Checked again, so an answer saved before a rule was tightened does not outlive it.
      const again = checkAnswer(JSON.stringify(saved.answer), facts, evidence.length)
      const shown = again.ok ? revealAnswer(again.answer, masker) : null
      if (shown) return { kind: 'answer', answer: shown, evidence, at: saved.at }
    }
    const id = randomUUID()
    const claim = await store.claimAiRequest({ id, kind: task, subject, style, hash })
    if (claim !== 'claimed') return { kind: claim }
    const counts = { hidden: masker.hidden, removed: masker.removed }
    const raw = await ask(task, style, facts)
    if (raw === null) {
      await store.finishAiRequest(id, { state: 'failed', reason: 'unavailable', ...counts, answer: null })
      return { kind: 'unavailable' }
    }
    const checked = checkAnswer(raw, facts, evidence.length)
    const shown = checked.ok ? revealAnswer(checked.answer, masker) : null
    if (!checked.ok || !shown) {
      const reason = checked.ok ? 'evidence' : checked.reason
      await store.finishAiRequest(id, { state: 'blocked', reason, ...counts, answer: null })
      return { kind: 'blocked', reason }
    }
    const kept = await store.finishAiRequest(id, { state: 'allowed', reason: null, ...counts, answer: checked.answer })
    return kept ? { kind: 'answer', answer: shown, evidence, at: new Date().toISOString() } : { kind: 'stopped' }
  }
  /** Read before anything is gathered, so a workspace that never turned AI on has none of its data prepared for it. */
  const whenOn = async (run: () => Promise<AiReply>): Promise<AiReply> => await store.aiEnabled() ? run() : { kind: 'off' }
  return {
    finding: (id: string, task: Exclude<AiTask, 'case' | 'briefing'>, style: AiStyle) => whenOn(async () => {
      const facts = await store.aiFindingFacts(id)
      return facts ? reply(task, id, style, findingBundle(facts)) : { kind: 'missing' }
    }),
    case: (id: string, style: AiStyle) => whenOn(async () => {
      const facts = await store.aiCaseFacts(id)
      return facts ? reply('case', id, style, caseBundle(facts)) : { kind: 'missing' }
    }),
    briefing: (style: AiStyle) => whenOn(async () => {
      const items = await store.aiBriefingItems()
      return items.length ? reply('briefing', null, style, briefingBundle(items)) : { kind: 'quiet' }
    }),
  }
}
export type AiDesk = ReturnType<typeof createAiDesk>
