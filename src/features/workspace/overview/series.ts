import type { SourceHealth, WorkspaceAnalytics } from '../../../../server/data-model'

export type FindingDay = { start: number; high: number; medium: number; low: number }

/** Findings on each of the last days, in the reader's own time zone. */
export function findingsByDay(times: WorkspaceAnalytics['findingTimes'], now: number, length = 7): FindingDay[] {
  const days = Array.from({ length }, (_, index): FindingDay => {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - (length - 1 - index))
    return { start: start.getTime(), high: 0, medium: 0, low: 0 }
  })
  for (const item of times) {
    const day = days.filter(entry => entry.start <= Date.parse(item.timestamp)).pop()
    if (day) day[item.severity] += item.count
  }
  return days
}

/** The busiest apps by when their events happened, like every other chart. Room is kept for apps that went quiet:
    a missing bar is easier to overlook than an empty one. */
export function busiestApps(counts: { source: string; count: number }[], sources: SourceHealth[], shown = 5) {
  const quiet = sources.filter(item => !item.eventsLast24Hours && item.credentialStatus !== 'revoked' && !counts.some(row => row.source === item.source))
  const kept = counts.slice(0, Math.max(shown - quiet.length, Math.min(counts.length, shown - 2)))
  return [...kept.map(row => ({ ...row, ended: false })), ...quiet.slice(0, shown - kept.length).map(item => ({ source: item.source, count: 0, ended: item.credentialStatus === 'expired' }))]
}
