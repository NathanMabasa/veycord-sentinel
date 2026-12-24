/** Cloudflare gives 10,000 neurons a day. Stopping below that keeps the bill for AI at zero. */
export const DAILY_NEURONS = 9_500
export const MAX_OUTPUT_TOKENS = 600
const INPUT_PER_TOKEN = 9_091 / 1_000_000
const OUTPUT_PER_TOKEN = 27_273 / 1_000_000

export const neurons = (input: number, output: number) => Math.ceil(input * INPUT_PER_TOKEN + output * OUTPUT_PER_TOKEN)
/** A token is at least one byte, and 200 covers the message markers, so this can only be too high. */
export const mostItCanCost = (inputBytes: number) => neurons(inputBytes + 200, MAX_OUTPUT_TOKENS)
/** What was really used, or the reserved amount when the model did not say. */
export function realCost(usage: unknown, reserved: number): number {
  const { neurons: counted, prompt_tokens: input, completion_tokens: output } = (usage ?? {}) as Record<string, unknown>
  if (typeof counted === 'number' && counted > 0 && Number.isFinite(counted)) return Math.ceil(counted)
  return Number.isInteger(input) && Number.isInteger(output) && Number(input) > 0 && Number(output) >= 0 ? neurons(Number(input), Number(output)) : reserved
}
