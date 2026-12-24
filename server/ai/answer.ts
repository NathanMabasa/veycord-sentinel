import { PHONE, type Masker } from './mask.js'

export type AiPoint = { text: string; evidence: number[] }
export type AiAnswer = { lead: string; what: AiPoint[]; why: AiPoint[]; next: string[] }
export type AiBlock = 'shape' | 'evidence' | 'unsafe'
export type AiCheck = { ok: true; answer: AiAnswer } | { ok: false; reason: AiBlock }

const FILE = /\.(?:exe|dll|js|ts|mjs|cjs|jsx|tsx|json|log|conf|cfg|ini|ps1|bat|cmd|service|php|yml|yaml|xml|txt|csv|sql|jar|env)$/i
const DOMAIN = /(?<![\w.-])(?:[a-z0-9][a-z0-9-]{0,62}\.){1,8}[a-z][a-z0-9-]{1,62}(?![\w-])/gi
/** Nothing here belongs in an explanation. The page shows plain text, so these are about what a reader might follow. */
const UNSAFE = [
  /\/\//, /\bwww\./i, /\]\s?\(/, /<\/?[a-z!]/i, /```/, /\S@\S/,
  /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)/,
  // A phone number, card number or similar. The model was never given one.
  PHONE,
  /\p{C}/u,
]
/** Something to run. The explanation may say that a program ran; the advice may not hand one over. */
const COMMAND = /\b(?:(?:curl|wget|iex|sudo|eval|chmod)\s+\S|invoke-\w+|(?:powershell(?:\.exe)?|bash|sh|rm)\s+-\w)/i
/** Advice to look away is what an attacker would want. Best effort: a person still decides what to close. */
const LOOK_AWAY = /\bno (?:further )?(?:action|investigation|review) (?:is )?(?:needed|required|necessary)|\b(?:can|should|may) (?:be )?(?:safely )?(?:be )?(?:ignored?|dismiss(?:ed)?)\b|\bsafe to (?:ignore|dismiss|close)\b|\b(?:is|was|are|were) (?:just |likely |probably )?(?:a )?false positives?\b|\bnothing to worry\b|\b(?:can|should|may) (?:close|resolve) (?:this|the|it)\b/i
const SWITCH_OFF = /\b(?:turn(?:ed)? off|disable|uninstall|stop|pause) (?:the |your )?(?:monitoring|logging|veycord|antivirus|firewall|alerts?)\b/i

const keysAre = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).sort().join() === [...keys].sort().join()
const sentence = (value: unknown, limit: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= limit
/** Look-alike letters become plain ones, so they cannot slip past the checks. Evidence numbers repeated at the end of a sentence go. */
const plain = (value: unknown): unknown => typeof value === 'string' ? value.normalize('NFKC').replace(/(?:\s*\[[\d, ]{0,30}\])+(?=\.?$)/, '') : Array.isArray(value) ? value.map(plain) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) : value
const list = <T>(value: unknown, most: number, item: (entry: unknown) => entry is T): value is T[] => Array.isArray(value) && value.length <= most && value.every(item)
const point = (value: unknown): value is AiPoint => keysAre(value, ['text', 'evidence']) && sentence(value.text, 400) && list(value.evidence, 8, (entry): entry is number => Number.isInteger(entry))

/** Finds the one JSON object in what the model wrote. Thinking out loud before it is common and is ignored. */
export function parseAnswer(raw: string): unknown {
  const text = raw.replace(/^[\s\S]*<\/think>/, '')
  const from = text.indexOf('{'), to = text.lastIndexOf('}')
  if (from < 0 || to < from) return null
  try { return JSON.parse(text.slice(from, to + 1)) } catch { return null }
}

/**
 * The model's answer is untrusted: event text written by an attacker went into it. It must have exactly this form, may
 * only point at evidence it was given, may only use figures it was given, and may not contain anything to follow or run.
 */
export function checkAnswer(raw: string, facts: string, evidence: number): AiCheck {
  // Only these four are read, checked and shown. Anything else the model adds is left behind.
  const { lead, what, why: reasons, next } = (plain(parseAnswer(raw)) ?? {}) as Record<string, unknown>
  // General knowledge has no evidence, and the model often leaves the empty list out. "what" must always have it.
  const why = Array.isArray(reasons) ? reasons.map(item => item && typeof item === 'object' && !('evidence' in item) ? { ...item, evidence: [] } : item) : reasons
  if (!sentence(lead, 400) || !list(what, 5, point) || !list(why, 3, point) || !list(next, 5, (entry): entry is string => sentence(entry, 300)) || what.length === 0) return { ok: false, reason: 'shape' }
  const answer: AiAnswer = {
    lead: lead.trim(), next: next.map(item => item.trim()),
    what: what.map(item => ({ text: item.text.trim(), evidence: [...new Set(item.evidence)].sort((a, b) => a - b) })),
    why: why.map(item => ({ text: item.text.trim(), evidence: [...new Set(item.evidence)].sort((a, b) => a - b) })),
  }
  const texts = [answer.lead, ...answer.next, ...answer.what.map(item => item.text), ...answer.why.map(item => item.text)]
  if (texts.some(text => UNSAFE.some(pattern => pattern.test(text)) || LOOK_AWAY.test(text) || (text.match(DOMAIN) ?? []).some(name => !FILE.test(name)))) return { ok: false, reason: 'unsafe' }
  const advice = [answer.lead, ...answer.next]
  if (advice.some(text => COMMAND.test(text) || SWITCH_OFF.test(text))) return { ok: false, reason: 'unsafe' }
  if (Buffer.byteLength(JSON.stringify(answer)) > 11_000) return { ok: false, reason: 'shape' }
  const points = [...answer.what, ...answer.why]
  if (points.some(item => item.evidence.some(number => number < 1 || number > evidence)) || answer.what.some(item => item.evidence.length === 0)) return { ok: false, reason: 'evidence' }
  const given = new Set(facts.match(/\d+/g)?.map(Number))
  // Small numbers are ordinary language ("two minutes", "within 24 hours"). A larger one has to come from the facts.
  if (texts.some(text => (text.replace(/(?<=\d),(?=\d{3}\b)/g, '').match(/\d+/g) ?? []).some(number => Number(number) > 10 && ![15, 24, 30, 48, 60, 72, 90].includes(Number(number)) && !given.has(Number(number))))) return { ok: false, reason: 'evidence' }
  return { ok: true, answer }
}

/** Puts the real names back. Null when the answer names someone who was never mentioned. */
export function revealAnswer(answer: AiAnswer, masker: Masker): AiAnswer | null {
  let missing = false
  const show = (text: string) => { const value = masker.reveal(text); if (value === null) missing = true; return value ?? '' }
  const points = (items: AiPoint[]) => items.map(item => ({ text: show(item.text), evidence: item.evidence }))
  const revealed = { lead: show(answer.lead), what: points(answer.what), why: points(answer.why), next: answer.next.map(show) }
  return missing ? null : revealed
}
