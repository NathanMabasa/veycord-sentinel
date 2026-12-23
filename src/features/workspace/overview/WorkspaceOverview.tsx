import { useRef, useState, type PointerEvent } from 'react'
import { ArrowDownRight, ArrowUpRight, BriefcaseBusiness, CheckCheck, CircleCheck, Database, Eye, Radio } from 'lucide-react'
import type { SourceHealth, StoredCase, StoredEvent, StoredFinding, StoreSummary, WorkspaceAnalytics } from '../../../../server/data-model'
import type { AttackOrigins } from '../../../../server/attack-origins'
import AttackMap from './AttackMap'
import { AttackMatrix, CommandBar, LiveEvents, TopEntities } from './SiemPanels'
import type { RuleSummary } from './mitre'
import { gaugeArc, halfOverHalf, monotonePath, niceMaximum } from './charts'
import { useEntrance } from './useEntrance'
import './overview.css'

type View = 'events' | 'findings' | 'cases' | 'sources'
type SourceState = { enabled: boolean; windowHours: number; sources: SourceHealth[] } | null

const SEVERITIES = ['high', 'medium', 'low'] as const
const severityLabel = (value: string) => value.slice(0, 1).toUpperCase() + value.slice(1)
const dateTime = (value: string | null) => {
  if (!value) return 'No events yet'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}
const utc = (value: string, options: Intl.DateTimeFormatOptions) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown' : new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(date)
}

export default function WorkspaceOverview(props: {
  summary: StoreSummary | null
  findings: StoredFinding[]
  sourceHealth: SourceState
  sourceHealthError: boolean
  analytics: WorkspaceAnalytics | null
  analyticsError: boolean
  origins: AttackOrigins | null
  originsError: boolean
  cases: StoredCase[]
  events: StoredEvent[]
  rules: RuleSummary[]
  updatedAt: string | null
  refreshing: boolean
  ready: boolean
  onNavigate?: (view: View) => void
  canTriage?: boolean
  triaging?: string | null
  onTriage?: (finding: StoredFinding, status: StoredFinding['status']) => void
  onSearch?: (query: string, severity?: string) => void
  onRefresh?: (quiet: boolean) => void
}) {
  const { summary, findings, sourceHealth, sourceHealthError, analytics, analyticsError, origins, originsError, cases, events, rules, updatedAt, refreshing, ready, onNavigate, canTriage, triaging, onTriage, onSearch, onRefresh } = props
  const root = useRef<HTMLDivElement>(null)
  useEntrance(root, ready)

  const rank: Record<string, number> = { high: 0, medium: 1, low: 2 }
  const attention = findings.filter(item => item.status !== 'resolved')
    .sort((a, b) => rank[a.severity] - rank[b.severity] || Date.parse(b.timestamp) - Date.parse(a.timestamp))
  const tally = SEVERITIES.map(severity => ({ severity, count: attention.filter(item => item.severity === severity).length }))
  const [focus, setFocus] = useState<typeof SEVERITIES[number] | null>(null)
  const shown = focus ? attention.filter(item => item.severity === focus) : attention
  const openCases = cases.filter(item => item.status === 'open').sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))

  const sources = sourceHealth?.sources ?? []
  const activeSources = sources.filter(item => item.eventsLast24Hours > 0).length
  const counts = analytics?.buckets.map(bucket => bucket.count) ?? []
  const dayTotal = counts.reduce((sum, value) => sum + value, 0)
  const trend = halfOverHalf(counts)

  return <div className="overview" ref={root}>
    <CommandBar updatedAt={updatedAt} refreshing={refreshing} sources={sourceHealthError || !sourceHealth?.enabled ? null : sources} onSearch={onSearch} onRefresh={onRefresh} />
    <section className="overview-kpis" aria-label="Workspace counts">
      <button type="button" className="overview-kpi" data-entrance="panel" disabled={!onNavigate} onClick={() => onNavigate?.('events')} aria-label={`Events in the last 24 hours: ${analytics ? dayTotal : 'unavailable'}. View events.`}>
        <span>Events (24 h)</span>
        <strong>{analytics ? dayTotal.toLocaleString() : <em>Unavailable</em>}</strong>
        {analytics && <Spark counts={counts} />}
        {analytics && trend.percent !== null
          ? <small className={`overview-trend ${trend.percent > 0 ? 'is-up' : trend.percent < 0 ? 'is-down' : ''}`}>{trend.percent > 0 ? <ArrowUpRight size={13} aria-hidden="true" /> : trend.percent < 0 ? <ArrowDownRight size={13} aria-hidden="true" /> : null}{trend.percent > 0 ? '+' : ''}{trend.percent}% vs prior 12 h</small>
          : <small>&nbsp;</small>}
      </button>
      <button type="button" className="overview-kpi" data-entrance="panel" disabled={!onNavigate} onClick={() => onNavigate?.('findings')} aria-label={`${attention.length} unresolved findings loaded. View findings.`}>
        <span>Unresolved findings</span>
        <strong>{attention.length.toLocaleString()}</strong>
        <small>{summary ? `${summary.findingCount.toLocaleString()} total` : '\u00a0'}</small>
      </button>
      <button type="button" className="overview-kpi" data-entrance="panel" disabled={!onNavigate} onClick={() => onNavigate?.('cases')} aria-label={`${summary?.openCaseCount ?? 'Unknown'} cases in progress. View cases.`}>
        <span>Open cases</span>
        <strong>{summary?.openCaseCount?.toLocaleString() ?? <em>Unavailable</em>}</strong>
        <small>&nbsp;</small>
      </button>
      <button type="button" className="overview-kpi" data-entrance="panel" disabled={!onNavigate} onClick={() => onNavigate?.('events')} aria-label={`Most recent event: ${summary ? dateTime(summary.latestEventAt) : 'unavailable'}. View events.`}>
        <span>Last event</span>
        <strong className="is-date">{summary ? dateTime(summary.latestEventAt) : <em>Unavailable</em>}</strong>
        <small>{summary ? `${summary.eventCount.toLocaleString()} stored` : '\u00a0'}</small>
      </button>
    </section>

    <div className="overview__priority">
      <section className="overview-card overview-review" data-entrance="panel" aria-labelledby="overview-review-title">
        <header className="overview-card__head">
          <h2 id="overview-review-title">Needs review</h2>
          {onNavigate && <button type="button" className="overview-more" onClick={() => onNavigate('findings')}>All findings</button>}
        </header>
        <div className="overview-tally" role="group" aria-label="Show unresolved findings by severity">
          {tally.map(item => <button type="button" key={item.severity} className={`is-${item.severity}`} aria-pressed={focus === item.severity} disabled={item.count === 0} onClick={() => setFocus(current => current === item.severity ? null : item.severity)}>
            <strong>{item.count.toLocaleString()}</strong><span>{severityLabel(item.severity)}</span>
          </button>)}
        </div>
        {attention.length ? <ul className="overview-review__list" aria-label={focus ? `${severityLabel(focus)} findings` : 'Most serious findings'}>
          {shown.slice(0, 5).map(finding => <li key={finding.id}>
            <span className={`overview-severity is-${finding.severity}`}>{severityLabel(finding.severity)}</span>
            <div><strong>{finding.name}</strong><span>{finding.reason}</span></div>
            <div className="overview-review__side"><time dateTime={finding.timestamp}>{dateTime(finding.timestamp)}</time>
              {onTriage && canTriage && <span className="overview-triage">
                {finding.status === 'new' ? <button type="button" title="Start investigating" disabled={refreshing || (triaging !== null && triaging !== undefined)} onClick={() => onTriage(finding, 'investigating')}><Eye size={14} aria-hidden="true" /><span className="sr-only">Start investigating: {finding.name}</span></button>
                  : <em>Investigating</em>}
                <button type="button" title="Resolve" disabled={refreshing || (triaging !== null && triaging !== undefined)} onClick={() => onTriage(finding, 'resolved')}><CheckCheck size={14} aria-hidden="true" /><span className="sr-only">Resolve: {finding.name}</span></button>
              </span>}
            </div>
          </li>)}
        </ul> : <div className="overview-clear"><CircleCheck size={22} aria-hidden="true" /><p><strong>{findings.length ? 'All clear' : 'No findings yet'}</strong><span>{findings.length ? 'Every loaded finding is resolved.' : 'They appear when events match a detection rule.'}</span></p></div>}
        {(focus || attention.length > 5) && <footer className="overview-card__foot">
          {focus ? <button type="button" className="overview-link" onClick={() => setFocus(null)}>Show all severities</button>
            : <p className="overview-footnote">5 of {attention.length.toLocaleString()} shown</p>}
        </footer>}
      </section>

      <section className="overview-card overview-sources" data-entrance="panel" aria-labelledby="overview-sources-title">
        <header className="overview-card__head">
          <h2 id="overview-sources-title">Sources</h2>
          <span className="overview-meta">24 h</span>
          {onNavigate && <button type="button" className="overview-more" onClick={() => onNavigate('sources')}>All</button>}
        </header>
        {sourceHealthError ? <p className="overview-empty" role="status">Source activity could not be loaded. Refresh to try again.</p>
          : !sourceHealth?.enabled ? <div className="overview-quiet"><Database size={19} aria-hidden="true" /><p>Event receiving is switched off on this installation. <a href="/account#connections">Review connection settings</a>.</p></div>
          : !sources.length ? <div className="overview-quiet"><Database size={19} aria-hidden="true" /><p>No sources are registered yet. <a href="/account#connections">Set up your first connection</a>.</p></div>
          : <>
            <figure className="overview-gauge" aria-label={`${activeSources} of ${sources.length} ${sources.length === 1 ? 'source' : 'sources'} sent events in the last 24 hours`}>
              <svg viewBox="0 0 200 116" aria-hidden="true">
                <path d={gaugeArc(1, 80, 100, 100)} className="overview-gauge__track" />
                {activeSources > 0 && <path d={gaugeArc(activeSources / sources.length, 80, 100, 100)} className="overview-gauge__value" data-entrance="line" />}
              </svg>
              <figcaption><strong>{activeSources}<span> of {sources.length}</span></strong><small>sent events</small></figcaption>
            </figure>
            <ul className="overview-sources__list">
              {sources.slice(0, 4).map(item => {
                const state = item.eventsLast24Hours > 0 ? 'active' : item.credentialStatus === 'active' || item.credentialStatus === 'unmanaged' ? 'quiet' : item.credentialStatus
                const label = state === 'active' ? 'Sending' : state === 'quiet' ? 'Quiet' : state === 'expired' ? 'Key expired' : 'Key revoked'
                return <li key={item.source}>
                  <Radio size={15} aria-hidden="true" />
                  <div><strong>{item.source}</strong><span>{item.eventsLast24Hours.toLocaleString()} {item.eventsLast24Hours === 1 ? 'event' : 'events'}{item.lastReceivedAt ? `, last ${dateTime(item.lastReceivedAt)}` : ''}</span></div>
                  <span className={`overview-status is-${state}`}>{label}</span>
                </li>
              })}
            </ul>
          </>}
      </section>
    </div>


    <div className="overview__investigate">
      <LiveEvents events={events} onSearch={onSearch} onNavigate={onNavigate ? () => onNavigate('events') : undefined} />
      <TopEntities events={events} findings={findings} onSearch={onSearch} />
    </div>

    <div className="overview__trends">
      <ActivityChart analytics={analytics} error={analyticsError} />
    <section className="overview-card overview-cases" data-entrance="panel" aria-labelledby="overview-cases-title">
      <header className="overview-card__head">
        <h2 id="overview-cases-title">Open cases</h2>
        {onNavigate && <button type="button" className="overview-more" onClick={() => onNavigate('cases')}>All</button>}
      </header>
      {openCases.length ? <ul className="overview-cases__list">
        {openCases.slice(0, 4).map(item => <li key={item.id}><BriefcaseBusiness size={16} aria-hidden="true" /><div><strong>{item.title}</strong><span>Updated {dateTime(item.updatedAt)}{item.assigneeName ? `, ${item.assigneeName}` : ''}</span></div><span className="overview-status is-open">Open</span></li>)}
      </ul> : <p className="overview-empty">No open cases.</p>}
    </section>
    </div>

    <AttackMatrix rules={rules} findings={findings} onNavigate={onNavigate ? () => onNavigate('findings') : undefined} />

    <AttackMap origins={origins} error={originsError} />
  </div>
}

function ActivityChart({ analytics, error }: { analytics: WorkspaceAnalytics | null; error: boolean }) {
  const width = 720, height = 220, left = 40, right = 12, top = 16, bottom = 30
  const buckets = analytics?.buckets ?? []
  const peak = Math.max(0, ...buckets.map(bucket => bucket.count))
  const maximum = niceMaximum(peak)
  const step = buckets.length > 1 ? (width - left - right) / (buckets.length - 1) : 0
  const points = buckets.map((bucket, index) => ({ x: left + index * step, y: top + (1 - bucket.count / maximum) * (height - top - bottom) }))
  const line = monotonePath(points)
  const area = points.length ? `${line}L${points[points.length - 1].x},${height - bottom}L${points[0].x},${height - bottom}Z` : ''
  const ticks = [0, 0.5, 1].map(fraction => ({ value: Math.round(maximum * fraction), y: top + (1 - fraction) * (height - top - bottom) }))
  const [hover, setHover] = useState<number | null>(null)
  function track(event: PointerEvent<SVGSVGElement>) {
    if (!points.length) return
    const box = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * width
    setHover(Math.min(points.length - 1, Math.max(0, Math.round((x - left) / (step || 1)))))
  }
  const hovered = hover === null ? null : { point: points[hover], bucket: buckets[hover] }

  return <section className="overview-card overview-activity" data-entrance="panel" aria-labelledby="private-analytics-title">
    <header className="overview-card__head">
      <h2 id="private-analytics-title">Events per hour</h2>
      <span className="overview-meta">{analytics ? `Peak ${peak.toLocaleString()} an hour, ` : ''}UTC</span>
    </header>
    {!analytics ? <p className="overview-empty" role={error ? 'alert' : 'status'}>{error ? 'Event activity could not be loaded. Refresh the workspace to try again.' : 'Loading event activity…'}</p> : <>
      {peak === 0 && <p className="overview-empty">No stored events in this 24-hour window.</p>}
      <figure className="overview-activity__figure">
        <div className="overview-activity__canvas">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby="overview-activity-svg-title overview-activity-svg-desc" preserveAspectRatio="xMidYMid meet" onPointerMove={track} onPointerLeave={() => setHover(null)}>
          <title id="overview-activity-svg-title">Events per hour</title>
          <desc id="overview-activity-svg-desc">{`A line chart of stored events per hour from ${utc(analytics.from, { dateStyle: 'medium', timeStyle: 'short' })} to ${utc(analytics.to, { dateStyle: 'medium', timeStyle: 'short' })} UTC. The peak is ${peak} events in an hour.`}</desc>
          {ticks.map(tick => <g key={tick.y}><line x1={left} x2={width - right} y1={tick.y} y2={tick.y} className="overview-activity__grid" /><text x={left - 8} y={tick.y + 4} textAnchor="end" className="overview-activity__tick">{tick.value}</text></g>)}
          {area && <path d={area} className="overview-activity__area" data-entrance="fill" />}
          {line && <path d={line} className="overview-activity__line" data-entrance="line" vectorEffect="non-scaling-stroke" />}
          {hovered && <g aria-hidden="true">
            <line x1={hovered.point.x} x2={hovered.point.x} y1={top} y2={height - bottom} className="overview-activity__cursor" />
            <circle cx={hovered.point.x} cy={hovered.point.y} r={6} className="overview-activity__dot" />
          </g>}
          <rect x={left} y={top} width={width - left - right} height={height - top - bottom} fill="transparent" />
        </svg>
        {hovered && <div className={`overview-activity__tip${hovered.point.x > width * 0.75 ? ' is-left' : ''}`} style={{ left: `${(hovered.point.x / width) * 100}%`, top: `${(hovered.point.y / height) * 100}%` }} aria-hidden="true">
          <strong>{hovered.bucket.count.toLocaleString()} {hovered.bucket.count === 1 ? 'event' : 'events'}</strong>
          <span>{utc(hovered.bucket.timestamp, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} UTC</span>
        </div>}
        </div>
        <div className="overview-activity__axis" aria-hidden="true">
          <span>{utc(analytics.from, { hour: '2-digit', minute: '2-digit' })}</span>
          <span>{buckets[12] ? utc(buckets[12].timestamp, { hour: '2-digit', minute: '2-digit' }) : ''}</span>
          <span>{utc(analytics.to, { hour: '2-digit', minute: '2-digit' })} UTC</span>
        </div>
      </figure>
      <details className="overview-details"><summary>Hourly counts (UTC)</summary>
        <ol className="overview-hourly" aria-label="Hourly event counts, timestamps in UTC" tabIndex={0}>
          {buckets.map((bucket, index) => <li key={`${bucket.timestamp}-${index}`}><time dateTime={bucket.timestamp}>{utc(bucket.timestamp, { dateStyle: 'medium', timeStyle: 'short' })}</time><span>{bucket.count.toLocaleString()} {bucket.count === 1 ? 'event' : 'events'}</span></li>)}
        </ol>
      </details>
    </>}
  </section>
}

function Spark({ counts }: { counts: number[] }) {
  const peak = Math.max(1, ...counts)
  return <svg className="overview-spark" viewBox={`0 0 ${counts.length * 6} 28`} aria-hidden="true" preserveAspectRatio="none">
    {counts.map((count, index) => <rect key={index} data-entrance="bar" x={index * 6} y={28 - Math.max(2, (count / peak) * 28)} width={4} height={Math.max(2, (count / peak) * 28)} rx={1} className={index >= counts.length / 2 ? 'is-recent' : ''} />)}
  </svg>
}
