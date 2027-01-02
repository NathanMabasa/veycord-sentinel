import type { StoredFinding, StoreSummary } from '../../../../server/data-model'
import { inSentence, when } from '../when'

export type BriefInput = {
  findings: Pick<StoredFinding, 'id' | 'ruleId' | 'name' | 'severity' | 'status' | 'timestamp'>[]
  /** Open findings come first and most serious first, but the list has an end. */
  moreOpen: boolean
  sitesDown: string[]
  devicesWaiting: string[]
  /** Checks that are still running or failed. "All clear" must never be claimed for something nobody looked at. */
  loading: string[]
  failed: string[]
  /** Apps with a key that sent nothing in 24 hours. */
  quietApps: string[]
  /** The newest refresh failed, so everything here may be old. */
  outdated: boolean
  eventsToday: number | null
  latestEventAt: string | null
  storage: StoreSummary['storage'] | null
  now: number
}
export type Brief = {
  title: string
  detail: string
  action: { label: string; open: 'finding' | 'findings' | 'uptime' | 'devices' | 'sources' | 'start' | 'operations'; id?: string } | null
}

const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
const DAY_MS = 86_400_000
/** A password that may have been guessed means someone could be inside now, so it never waits, whatever its severity. */
const MAYBE_INSIDE = 'VC-009'
const RANK = { high: 0, medium: 1, low: 2 } as const
const join = (items: string[]) => items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0]

/** Most serious first, then newest. */
export function openFindings<T extends Pick<StoredFinding, 'severity' | 'status' | 'timestamp'>>(findings: T[]): T[] {
  return findings.filter(item => item.status !== 'resolved').sort((a, b) => RANK[a.severity] - RANK[b.severity] || Date.parse(b.timestamp) - Date.parse(a.timestamp))
}

export function writeBrief(input: BriefInput): Brief {
  const open = openFindings(input.findings)
  const urgent = open.filter(item => item.severity === 'high' || item.ruleId === MAYBE_INSIDE)
  const later = open.length - urgent.length
  const wait = later && !input.moreOpen ? ` ${later === 1 ? 'One more finding' : `${WORDS[later] ?? later} more findings`} can wait.` : ''
  // Events that did not fit were never checked, so this outranks everything the workspace does know about.
  const refused = Boolean(input.storage?.refusedAt && input.now - Date.parse(input.storage.refusedAt) < DAY_MS)
  const things = Number(refused) + urgent.length + input.sitesDown.length + input.devicesWaiting.length
  if (things > 0) {
    const title = `${WORDS[things] ?? things} ${things === 1 ? 'thing needs' : 'things need'} you today.`
    const label = things === 1 ? 'Review it' : 'Review the first one'
    if (refused) return { title, detail: 'Start with storage. In the last 24 hours some events did not fit, so they were not checked.', action: { label: 'See storage', open: 'operations' } }
    if (urgent[0]) return { title, detail: `Start with “${urgent[0].name}”.${wait}`, action: { label, open: 'finding', id: urgent[0].id } }
    if (input.sitesDown[0]) return { title, detail: `Start with ${input.sitesDown[0]}, which is down.${wait}`, action: { label, open: 'uptime' } }
    return { title, detail: `Start with the device ${input.devicesWaiting[0]}.${wait}`, action: { label, open: 'devices' } }
  }
  const almostFull = (input.storage?.percent ?? 0) >= 80
  const used = almostFull ? `Your workspace is ${input.storage!.percent}% full.` : ''
  const others = [
    input.outdated ? 'The last update failed, so this may be out of date.' : '',
    input.failed.length ? `Your ${join(input.failed)} could not be checked.` : '',
    input.quietApps.length && input.eventsToday !== 0 ? `${input.quietApps.length > 3 ? `${input.quietApps.length} apps` : join(input.quietApps)} sent nothing in the last 24 hours.` : '',
    input.loading.length ? `Still checking your ${join(input.loading)}.` : '',
    input.moreOpen ? 'More findings are open than can be listed.' : '',
  ]
  const caveats = [used, ...others].filter(Boolean).join(' ')
  if (open.length) return {
    title: 'Nothing urgent right now.',
    detail: `${open.length === 1 ? 'One finding' : `${WORDS[open.length] ?? open.length} findings`} can wait until you have time.${caveats ? ` ${caveats}` : ''}`,
    action: { label: 'Open findings', open: 'findings' },
  }
  if (!input.latestEventAt) return { title: 'Nothing is connected yet.', detail: 'Connect an app and its events will show up here.', action: { label: 'Connect an app', open: 'start' } }
  // Silence is not safety: an app that stopped sending looks exactly like a peaceful day.
  if (input.eventsToday === 0) return { title: 'It has gone quiet.', detail: `No events in the last 24 hours. The last one was ${inSentence(when(input.latestEventAt, input.now))}. Check that your apps are still sending.`, action: { label: 'Check your apps', open: 'sources' } }
  if (almostFull) return { title: used, detail: ['When the space runs out, the oldest failed sign-ins are removed first.', ...others].filter(Boolean).join(' '), action: { label: 'See storage', open: 'operations' } }
  if (caveats || input.eventsToday === null) return { title: 'Nothing needs you in what could be checked.', detail: caveats || 'Your recent events could not be counted.', action: null }
  return { title: 'Nothing needs you today.', detail: `Last event: ${inSentence(when(input.latestEventAt, input.now))}.`, action: null }
}
