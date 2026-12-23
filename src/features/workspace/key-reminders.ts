import type { SourceHealth } from '../../../server/data-model'

const DAY = 86_400_000
/** Sources whose last usable key ends within a week or ended in the past month. After that they are history, not news. */
export function endingKeys(sources: SourceHealth[], now: number): { source: string; text: string; ended: boolean }[] {
  return sources.flatMap(({ source, credentialExpiresAt }) => {
    if (!credentialExpiresAt) return []
    const left = Date.parse(credentialExpiresAt) - now
    if (!(left <= 7 * DAY && left > -30 * DAY)) return []
    const days = Math.floor(left / DAY)
    return [{ source, ended: left <= 0, text: left <= 0 ? 'has ended, so this app can no longer send events' : days === 0 ? 'ends within a day' : `ends in ${days} ${days === 1 ? 'day' : 'days'}` }]
  })
}
