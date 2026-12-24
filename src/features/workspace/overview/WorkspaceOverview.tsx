import { useEffect, type ReactNode } from 'react'
import type { SourceHealth, StoredEvent, StoredFinding, StoreSummary, WorkspaceAnalytics } from '../../../../server/data-model'
import { ago, needsAttention, visible, type DeviceList } from '../devices'
import { getFindingGuidance } from '../finding-guidance'
import { usePreferences } from '../preferences'
import { duration, isStale, shortAddress, type Uptime } from '../uptime'
import ShortTime from '../ShortTime'
import { when } from '../when'
import { openFindings, writeBrief } from './brief'
import EventChart, { type Marks } from './EventChart'

export type OverviewTarget = 'events' | 'findings' | 'cases' | 'sources' | 'uptime' | 'devices' | 'start' | 'coverage' | 'ai'
type SourceState = { enabled: boolean; windowHours: number; sources: SourceHealth[] } | null
type Watched = { key: string; name: string; kind: 'App' | 'Website' | 'Device'; text: string; state: 'bad' | 'warn' | 'ok'; open: 'sources' | 'uptime' | 'devices' }

const AUTO_REFRESH_MS = 60_000
const SHOWN = 6
const RANK = { high: 3, medium: 2, low: 1 } as const
const ORDER = { bad: 0, warn: 1, ok: 2 } as const
export const isBad = (outcome: string | undefined) => /fail|denied|block|reject|refus/i.test(outcome ?? '')
export const severityName = (value: string) => value.slice(0, 1).toUpperCase() + value.slice(1)

function watched(sources: SourceHealth[], uptime: Uptime, devices: DeviceList, now: number): Watched[] {
  const apps = sources.map((item): Watched => {
    const ended = item.credentialStatus === 'expired' || item.credentialStatus === 'revoked'
    return { key: `app-${item.source}`, name: item.source, kind: 'App', open: 'sources', state: item.eventsLast24Hours ? 'ok' : 'warn',
      text: item.eventsLast24Hours ? `${item.eventsLast24Hours.toLocaleString()} today` : ended ? `Key ${item.credentialStatus}` : 'Nothing in 24 hours' }
  })
  const sites = (uptime.data?.enabled ? uptime.data.monitors : []).map((item): Watched => {
    const outage = item.outages.find(entry => !entry.endedAt)
    const stale = isStale(item, now)
    return { key: item.id, name: shortAddress(item), kind: 'Website', open: 'uptime', state: item.state === 'down' ? 'bad' : stale || item.state === 'failing' ? 'warn' : 'ok',
      text: item.state === 'down' ? `Down${outage ? ` for ${duration(outage.startedAt, now)}` : ''}` : stale ? 'Not checked lately' : item.state === 'failing' ? 'Checking again' : item.state === 'waiting' ? 'First check soon' : `Up${item.lastMs === null ? '' : `, ${item.lastMs} ms`}` }
  })
  const machines = devices.devices.filter(item => item.condition !== 'revoked').map((item): Watched => ({
    key: item.id, name: visible(item.hostName), kind: 'Device', open: 'devices', state: needsAttention(item) ? 'warn' : 'ok',
    text: item.condition === 'waiting' ? 'Waiting for approval' : item.condition === 'no_records' ? 'No records arriving' : item.lastSeenAt ? `Seen ${ago(item.lastSeenAt, now)}` : 'Not seen yet',
  }))
  return [...apps, ...sites, ...machines].sort((a, b) => ORDER[a.state] - ORDER[b.state])
}

export default function WorkspaceOverview({ summary, findings, sourceHealth, sourceHealthError, analytics, analyticsError, events, uptime, devices, admin, briefing, updatedAt, outdated, refreshing, reminders, onNavigate, onToday, onFinding, onEvent, onPick, onRefresh }: {
  summary: StoreSummary | null
  findings: StoredFinding[]
  sourceHealth: SourceState
  sourceHealthError: boolean
  analytics: WorkspaceAnalytics | null
  analyticsError: boolean
  events: StoredEvent[]
  uptime: Uptime
  devices: DeviceList
  admin: boolean
  briefing: boolean
  updatedAt: string | null
  outdated: boolean
  refreshing: boolean
  reminders: ReactNode
  onNavigate: (view: OverviewTarget) => void
  onToday: () => void
  onFinding: (id: string) => void
  onEvent: (event: StoredEvent) => void
  onPick: (from: string, to: string) => void
  onRefresh: (quiet: boolean) => void
}) {
  const [preferences] = usePreferences()
  useEffect(() => {
    if (!preferences.autoRefresh) return
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') onRefresh(true) }, AUTO_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [preferences.autoRefresh, onRefresh])

  const now = Date.now()
  const open = openFindings(findings)
  const sources = sourceHealth?.sources ?? []
  const down = uptime.data?.enabled ? uptime.data.monitors.filter(item => item.state === 'down') : []
  const eventsToday = analytics ? analytics.buckets.reduce((sum, bucket) => sum + bucket.count, 0) : null
  const brief = writeBrief({
    findings, findingTotal: summary?.findingCount ?? findings.length, sitesDown: down.map(shortAddress),
    // Approving and repairing devices is administrator work, so only they are asked to act on one.
    devicesWaiting: admin ? devices.devices.filter(needsAttention).map(item => visible(item.hostName)) : [],
    loading: [...(uptime.data || uptime.problem ? [] : ['websites']), ...(devices.state === 'loading' ? ['devices'] : [])],
    failed: [...(sourceHealthError ? ['apps'] : []), ...(uptime.problem || (uptime.data?.enabled && uptime.data.monitors.some(item => isStale(item, now))) ? ['websites'] : []), ...(devices.problem ? ['devices'] : [])],
    quietApps: sources.filter(item => !item.eventsLast24Hours && (item.credentialStatus === 'active' || item.credentialStatus === 'expired')).map(item => item.source), outdated,
    eventsToday, latestEventAt: summary?.latestEventAt ?? null, now,
  })
  const things = watched(sources, uptime, devices, now)
  const latest = [...events].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, SHOWN)

  const marks: Marks = {}
  if (analytics) for (const finding of open) {
    const at = Date.parse(finding.timestamp)
    if (at < Date.parse(analytics.from) || at >= Date.parse(analytics.to)) continue
    const index = analytics.buckets.filter(bucket => Date.parse(bucket.timestamp) <= at).length - 1
    const current = marks[index]
    marks[index] = { count: (current?.count ?? 0) + 1, worst: current && RANK[current.worst] >= RANK[finding.severity] ? current.worst : finding.severity }
  }

  const action = brief.action && (brief.action.open !== 'start' || admin) ? brief.action : null
  const facts: [string, string, OverviewTarget][] = [
    [eventsToday === null ? 'Unknown' : eventsToday.toLocaleString(), 'events in 24 hours', 'events'],
    [open.length.toLocaleString(), open.length === 1 ? 'finding open' : 'findings open', 'findings'],
    ...(down.length ? [[String(down.length), down.length === 1 ? 'website down' : 'websites down', 'uptime'] as [string, string, OverviewTarget]] : []),
    [summary?.openCaseCount.toLocaleString() ?? 'Unknown', summary?.openCaseCount === 1 ? 'case in progress' : 'cases in progress', 'cases'],
  ]

  return <div className="wk-dash">
    <section className="wk-brief" aria-label="Today">
      <div><h2>{brief.title} <span>{brief.detail}</span></h2>
        <ul className="wk-facts" aria-label="Workspace counts">{facts.map(([count, label, view]) => <li key={label}><button type="button" onClick={() => { if (view === 'events') onToday(); else onNavigate(view) }}><b>{count}</b> {label}</button></li>)}</ul></div>
      {action && <button type="button" className="wk-primary" onClick={() => { if (action.open === 'finding') onFinding(action.id!); else onNavigate(action.open) }}>{action.label}</button>}
    </section>
    {reminders}

    <section aria-labelledby="wk-day"><header className="wk-head"><h2 id="wk-day">The last 24 hours</h2>
      <span>{Object.keys(marks).length > 0 && 'Coloured bars had findings. '}{outdated ? 'Update failed. Last updated' : 'Updated'} {when(updatedAt, now)} <button type="button" className="wk-link" disabled={refreshing} onClick={() => onRefresh(false)}>Refresh</button></span></header>
      {analytics ? eventsToday ? <EventChart buckets={analytics.buckets} to={analytics.to} name="Events in the last 24 hours" marks={marks} onPick={onPick} /> : <p className="wk-empty">No events in the last 24 hours.</p>
        : <p className="wk-empty" role={analyticsError ? 'alert' : 'status'}>{analyticsError ? 'Event activity could not be loaded. Refresh to try again.' : 'Loading event activity…'}</p>}
    </section>

    <div className="wk-dash__columns">
      <div>
        <section aria-labelledby="wk-review"><header className="wk-head"><h2 id="wk-review">To review</h2><button type="button" className="wk-link" onClick={() => onNavigate('findings')}>All findings</button></header>
          {open.length ? <table className="wk-table is-findings"><caption className="sr-only">The most serious open findings</caption>
            <thead className="sr-only"><tr><th scope="col">Severity</th><th scope="col">Finding</th><th scope="col">Where</th><th scope="col">Time</th><th scope="col">Action</th></tr></thead>
            <tbody>{open.slice(0, 4).map(item => <tr key={item.id} className="is-link" onClick={() => onFinding(item.id)}>
              <td className={`wk-severity is-${item.severity}`}>{severityName(item.severity)}</td>
              <td className="wk-main"><strong>{item.name}</strong><p>{getFindingGuidance(item.ruleId)?.meaning ?? item.reason}</p></td>
              <td className="wk-where">{item.host || item.source}</td><td className="wk-time"><ShortTime value={item.timestamp} /></td>
              <td className="wk-act"><button type="button" className="wk-link" onClick={event => { event.stopPropagation(); onFinding(item.id) }}>Review <span className="sr-only">{item.name}</span></button></td></tr>)}</tbody></table>
            : <p className="wk-empty">{findings.length ? 'Every loaded finding is resolved.' : 'No findings yet. They appear when events match a rule.'}</p>}
        </section>
        {latest.length > 0 && <section aria-labelledby="wk-latest"><header className="wk-head"><h2 id="wk-latest">Latest events</h2><button type="button" className="wk-link" onClick={() => onNavigate('events')}>Search events</button></header>
          <table className="wk-table is-latest"><caption className="sr-only">The newest stored events</caption>
            <thead className="sr-only"><tr><th scope="col">Time</th><th scope="col">Event</th><th scope="col">Where</th><th scope="col">Outcome</th></tr></thead>
            <tbody>{latest.map(item => <tr key={item.id} className="is-link" onClick={() => onEvent(item)}>
              <td className="wk-time"><ShortTime value={item.timestamp} /></td>
              <td className="wk-main"><button type="button" onClick={event => { event.stopPropagation(); onEvent(item) }}>{item.event}</button></td>
              <td className="wk-where">{item.host || item.source}</td><td className={isBad(item.outcome) ? 'wk-bad' : undefined}>{item.outcome ? severityName(item.outcome) : ''}</td></tr>)}</tbody></table></section>}
      </div>
      <aside aria-labelledby="wk-watch"><header className="wk-head"><h2 id="wk-watch">What you watch</h2><span>{things.length > 0 && things.length}</span></header>
        {sourceHealthError && <p className="wk-empty" role="status">Your apps could not be loaded. Refresh to try again.</p>}
        {things.length ? <ul className="wk-watch">{things.slice(0, SHOWN).map(item => <li key={item.key}><button type="button" onClick={() => onNavigate(item.open)}><strong>{item.name}</strong><span>{item.kind}</span><em className={`is-${item.state}`}>{item.text}</em></button></li>)}</ul>
          : !sourceHealthError && <p className="wk-empty">No apps, websites or devices yet.{admin && <> <button type="button" className="wk-link" onClick={() => onNavigate('start')}>Connect an app</button></>}</p>}
        {things.length > SHOWN && <button type="button" className="wk-link wk-watch__all" onClick={() => onNavigate('sources')}>See all {things.length}</button>}
        <p className="wk-also">{briefing && <button type="button" className="wk-link" onClick={() => onNavigate('ai')}>Read your AI briefing</button>}<button type="button" className="wk-link" onClick={() => onNavigate('coverage')}>Attack map and coverage</button></p>
      </aside>
    </div>
  </div>
}
