import { useEffect, type ReactNode } from 'react'
import type { SourceHealth, StoredFinding, StoreSummary, WorkspaceAnalytics } from '../../../../server/data-model'
import type { AttackOrigins } from '../../../../server/attack-origins'
import { ago, needsAttention, visible, type DeviceList } from '../devices'
import { getFindingGuidance } from '../finding-guidance'
import { usePreferences } from '../preferences'
import { duration, isStale, lastThirtyDays, shortAddress, type Monitor, type Uptime } from '../uptime'
import ShortTime from '../ShortTime'
import { readable } from '../readable'
import { when } from '../when'
import { openFindings, writeBrief } from './brief'
import { countryName } from './AttackMap'
import { BarList, DayColumns, SeverityRing } from './Charts'
import EventChart, { type Marks } from './EventChart'
import { busiestApps, findingsByDay } from './series'
import '../uptime.css'

export type OverviewTarget = 'events' | 'findings' | 'cases' | 'sources' | 'uptime' | 'devices' | 'start' | 'coverage' | 'ai'
type SourceState = { enabled: boolean; windowHours: number; sources: SourceHealth[] } | null
type Watched = { key: string; name: string; text: string; state: 'bad' | 'warn' | 'ok'; open: 'uptime' | 'devices'; site?: Monitor }

const AUTO_REFRESH_MS = 60_000
const SHOWN = 5
const RANK = { high: 3, medium: 2, low: 1 } as const
const ORDER = { bad: 0, warn: 1, ok: 2 } as const
export const isBad = (outcome: string | undefined) => /fail|denied|block|reject|refus/i.test(outcome ?? '')
export const severityName = (value: string) => value.slice(0, 1).toUpperCase() + value.slice(1)

function watched(uptime: Uptime, devices: DeviceList, now: number): Watched[] {
  const sites = (uptime.data?.enabled ? uptime.data.monitors : []).map((item): Watched => {
    const outage = item.outages.find(entry => !entry.endedAt)
    const stale = isStale(item, now)
    return { key: item.id, name: shortAddress(item), site: item, open: 'uptime', state: item.state === 'down' ? 'bad' : stale || item.state === 'failing' ? 'warn' : 'ok',
      text: item.state === 'down' ? `Down${outage ? ` for ${duration(outage.startedAt, now)}` : ''}` : stale ? 'Not checked lately' : item.state === 'failing' ? 'Checking again' : item.state === 'waiting' ? 'First check soon' : `Up${item.lastMs === null ? '' : `, ${item.lastMs} ms`}` }
  })
  const machines = devices.devices.filter(item => item.condition !== 'revoked').map((item): Watched => ({
    key: item.id, name: visible(item.hostName), open: 'devices', state: needsAttention(item) ? 'warn' : 'ok',
    text: item.condition === 'waiting' ? 'Waiting for approval' : item.condition === 'no_records' ? 'No records arriving' : item.lastSeenAt ? `Seen ${ago(item.lastSeenAt, now)}` : 'Not seen yet',
  }))
  return [...sites, ...machines].sort((a, b) => ORDER[a.state] - ORDER[b.state])
}

export default function WorkspaceOverview({ summary, findings, moreOpen, sourceHealth, sourceHealthError, analytics, analyticsError, origins, originsError, uptime, devices, admin, briefing, updatedAt, outdated, refreshing, reminders, onNavigate, onToday, onFinding, onApp, onPick, onRefresh }: {
  summary: StoreSummary | null
  findings: StoredFinding[]
  /** More findings are open than the server lists. */
  moreOpen: boolean
  sourceHealth: SourceState
  sourceHealthError: boolean
  analytics: WorkspaceAnalytics | null
  analyticsError: boolean
  origins: AttackOrigins | null
  originsError: boolean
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
  onApp: (source: string) => void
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
    findings, moreOpen, sitesDown: down.map(shortAddress),
    // Approving and repairing devices is administrator work, so only they are asked to act on one.
    devicesWaiting: admin ? devices.devices.filter(needsAttention).map(item => visible(item.hostName)) : [],
    loading: [...(uptime.data || uptime.problem ? [] : ['websites']), ...(devices.state === 'loading' ? ['devices'] : [])],
    failed: [...(sourceHealthError ? ['apps'] : []), ...(uptime.problem || (uptime.data?.enabled && uptime.data.monitors.some(item => isStale(item, now))) ? ['websites'] : []), ...(devices.problem ? ['devices'] : [])],
    quietApps: sources.filter(item => !item.eventsLast24Hours && (item.credentialStatus === 'active' || item.credentialStatus === 'expired')).map(item => item.source), outdated,
    eventsToday, latestEventAt: summary?.latestEventAt ?? null, now,
  })
  const things = watched(uptime, devices, now)
  const days = analytics && findingsByDay(analytics.findingTimes, now)
  const apps = analytics && busiestApps(analytics.sources, sources, SHOWN)
  const elsewhere = origins ? [origins.other, origins.unknown].reduce((sum, row) => sum + row.sourceEvents + row.signInFailures, 0) : 0
  const watching = !uptime.data && !uptime.problem || devices.state === 'loading'
  const attempts = (origins?.countries ?? []).map(row => ({ code: row.country, count: row.sourceEvents + row.signInFailures })).sort((a, b) => b.count - a.count).slice(0, SHOWN)
  const levels = { high: 0, medium: 0, low: 0 }
  for (const finding of open) levels[finding.severity]++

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
    [`${open.length.toLocaleString()}${moreOpen ? '+' : ''}`, open.length === 1 ? 'finding open' : 'findings open', 'findings'],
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

    <div className="wk-dash__charts">
      <section className="is-wide" aria-labelledby="wk-day"><header className="wk-head"><h2 id="wk-day">The last 24 hours</h2>
        <span>{Object.keys(marks).length > 0 && 'Coloured bars had findings. '}{outdated ? 'Update failed. Last updated' : 'Updated'} {when(updatedAt, now)} <button type="button" className="wk-link" disabled={refreshing} onClick={() => onRefresh(false)}>Refresh</button></span></header>
        {analytics ? eventsToday ? <EventChart buckets={analytics.buckets} to={analytics.to} name="Events in the last 24 hours" marks={marks} onPick={onPick} /> : <p className="wk-empty">No events in the last 24 hours.</p>
          : <p className="wk-empty" role={analyticsError ? 'alert' : 'status'}>{analyticsError ? 'Event activity could not be loaded. Refresh to try again.' : 'Loading event activity…'}</p>}
      </section>
      <section aria-labelledby="wk-open"><header className="wk-head"><h2 id="wk-open">Open findings</h2></header>
        <SeverityRing counts={levels} more={moreOpen} onOpen={() => onNavigate('findings')} />
      </section>
      <section aria-labelledby="wk-week"><header className="wk-head"><h2 id="wk-week">Findings per day</h2><span>7 days</span></header>
        {!days ? <p className="wk-empty" role="status">{analyticsError ? 'Findings could not be counted. Refresh to try again.' : 'Counting findings…'}</p>
          : days.every(day => !day.high && !day.medium && !day.low) ? <p className="wk-empty">No findings in the last 7 days.</p> : <DayColumns days={days} />}
      </section>
      <section aria-labelledby="wk-apps"><header className="wk-head"><h2 id="wk-apps">Busiest apps</h2><span>24 hours</span></header>
        {sourceHealthError || analyticsError ? <p className="wk-empty" role="status">Your apps could not be loaded. Refresh to try again.</p>
          : !apps ? <p className="wk-empty" role="status">Loading your apps…</p>
          : apps.length ? <BarList label="Events per app in the last 24 hours" bars={apps.map(item => ({ key: item.source, name: readable(item.source), value: item.count, warn: !item.count,
            text: item.count ? undefined : item.ended ? 'Key expired' : 'Nothing in 24 hours', onOpen: () => { if (item.count) onApp(item.source); else onNavigate('sources') } }))} />
          : <p className="wk-empty">{sources.length ? 'No events in the last 24 hours.' : 'No apps yet.'}{admin && !sources.length && <> <button type="button" className="wk-link" onClick={() => onNavigate('start')}>Connect an app</button></>}</p>}
      </section>
      <section aria-labelledby="wk-origins"><header className="wk-head"><h2 id="wk-origins">Attack attempts</h2><button type="button" className="wk-link" onClick={() => onNavigate('coverage')}>See the map</button></header>
        {originsError ? <p className="wk-empty" role="status">Attempts could not be loaded. Refresh to try again.</p>
          : attempts.length ? <BarList label={`Attempts per country in the last ${origins?.windowDays} days`} bars={attempts.map(row => ({ key: row.code, name: countryName(row.code), value: row.count, onOpen: () => onNavigate('coverage') }))} />
          : <p className="wk-empty">{!origins ? 'Loading attempts…' : elsewhere ? `${elsewhere.toLocaleString()} in ${origins.windowDays} days, from places that are not known.` : `No attempts in ${origins.windowDays} days.`}</p>}
        {attempts.length > 0 && elsewhere > 0 && <p className="wk-note">{elsewhere.toLocaleString()} more from small or unknown places.</p>}
      </section>
    </div>

    <div className="wk-dash__columns">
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
      <section aria-labelledby="wk-watch"><header className="wk-head"><h2 id="wk-watch">Websites and devices</h2>{things.some(item => item.site) && <span>30 days</span>}</header>
        {things.length ? <ul className="wk-watch">{things.slice(0, SHOWN).map(item => <li key={item.key}><button type="button" onClick={() => onNavigate(item.open)}><strong>{item.name}</strong><em className={`is-${item.state}`}>{item.text}</em>
          {item.site && <DayStrip site={item.site} now={now} />}</button></li>)}</ul>
          : !uptime.problem && !devices.problem && <p className="wk-empty">{watching ? 'Loading…' : 'Nothing watched yet.'}{admin && !watching && <> <button type="button" className="wk-link" onClick={() => onNavigate('uptime')}>Watch a website</button></>}</p>}
        {(uptime.problem || devices.problem) && <p className="wk-note" role="status">Your {[uptime.problem && 'websites', devices.problem && 'devices'].filter(Boolean).join(' and ')} could not be loaded. Refresh to try again.</p>}
        {things.length > SHOWN && <p className="wk-watch__all">{(things.length - SHOWN).toLocaleString()} more in Uptime and Devices.</p>}
        {briefing && <button type="button" className="wk-link wk-watch__all" onClick={() => onNavigate('ai')}>Read your AI briefing</button>}
      </section>
    </div>
  </div>
}

function DayStrip({ site, now }: { site: Monitor; now: number }) {
  const days = lastThirtyDays(site, now), bad = days.filter(day => day.downChecks).length
  const words = `Last 30 days: ${days.some(day => day.checks) ? bad ? `${bad} with an outage` : 'no outage' : 'not checked yet'}`
  return <><span className="sr-only">{words}</span>
    <span className="uptime-bars" aria-hidden="true" title={words}>{days.map(day => <span key={day.day} className={day.downChecks ? 'is-bad' : day.checks ? 'is-good' : undefined} />)}</span></>
}
