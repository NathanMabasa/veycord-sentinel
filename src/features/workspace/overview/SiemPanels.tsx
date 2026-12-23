import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertTriangle, Pause, Play, RefreshCw, Search } from 'lucide-react'
import type { SourceHealth, StoredEvent, StoredFinding } from '../../../../server/data-model'
import { buildMatrix, TACTICS, type RuleSummary } from './mitre'
import { usePreferences } from '../preferences'

const clock = (value: string | null) => {
  if (!value) return 'never'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'unknown' : new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(date)
}
const AUTO_REFRESH_SECONDS = 60
const QUICK: [string, string, string?][] = [['High severity', '', 'high'], ['Failed', 'fail'], ['Denied', 'denied'], ['Blocked', 'blocked']]

export function CommandBar({ updatedAt, refreshing, sources, onSearch, onRefresh }: {
  updatedAt: string | null
  refreshing: boolean
  sources: SourceHealth[] | null
  onSearch?: (query: string, severity?: string) => void
  onRefresh?: (quiet: boolean) => void
}) {
  const [preferences] = usePreferences()
  const [query, setQuery] = useState('')
  const [live, setLive] = useState(preferences.autoRefresh)

  useEffect(() => {
    if (!live || !onRefresh) return
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') onRefresh(true) }, AUTO_REFRESH_SECONDS * 1000)
    return () => window.clearInterval(timer)
  }, [live, onRefresh])

  const quiet = sources?.filter(item => item.eventsLast24Hours === 0).length ?? 0
  const status = !sources ? { tone: 'unknown', text: 'Ingest status unknown' }
    : !sources.length ? { tone: 'unknown', text: 'No sources registered' }
    : quiet === 0 ? { tone: 'ok', text: 'All sources sending' }
    : quiet === sources.length ? { tone: 'warn', text: 'No source sent events in 24 h' }
    : { tone: 'warn', text: `${quiet} of ${sources.length} sources quiet` }

  function submit(event: FormEvent) {
    event.preventDefault()
    onSearch?.(query)
  }

  return <section className="siem-bar" data-entrance="panel" aria-label="Search and refresh">
    <form className="siem-bar__search" role="search" onSubmit={submit}>
      <Search size={16} aria-hidden="true" />
      <label className="sr-only" htmlFor="siem-search">Search events</label>
      <input id="siem-search" value={query} onChange={event => setQuery(event.target.value)} maxLength={120} placeholder="Search events by host, user, address or text" autoComplete="off" spellCheck={false} />
      <kbd aria-hidden="true">Enter</kbd>
    </form>
    {onSearch && <div className="siem-bar__quick" role="group" aria-label="Quick searches">
      {QUICK.map(([label, q, severity]) => <button key={label} type="button" onClick={() => onSearch(q, severity)}>{label}</button>)}
      {preferences.recentSearches.slice(0, 4).map(item => <button key={`recent-${item}`} type="button" className="is-recent" onClick={() => onSearch(item)} title={`Search again for ${item}`}><span className="siem-mono">{item}</span></button>)}
    </div>}
    <div className="siem-bar__meta">
      <span className="siem-bar__range">Last 24 hours</span>
      <span className={`siem-pill is-${status.tone}`}><i aria-hidden="true" />{status.text}</span>
      <span className="siem-bar__updated" aria-live="polite">Updated <time dateTime={updatedAt ?? undefined}>{clock(updatedAt)}</time></span>
      {onRefresh && <>
        <button type="button" className="siem-icon-button" aria-pressed={live} onClick={() => setLive(value => !value)} title={live ? 'Stop refreshing every minute' : 'Refresh every minute'}>
          {live ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}<span>{live ? 'Live' : 'Auto'}</span>
        </button>
        <button type="button" className="siem-icon-button" onClick={() => onRefresh(false)} disabled={refreshing} aria-label="Refresh now"><RefreshCw size={15} aria-hidden="true" className={refreshing ? 'is-spinning' : ''} /></button>
      </>}
    </div>
  </section>
}

export function LiveEvents({ events, onSearch, onNavigate }: { events: StoredEvent[]; onSearch?: (query: string, severity?: string) => void; onNavigate?: () => void }) {
  const latest = useMemo(() => [...events].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 8), [events])
  const pivot = (value: string | undefined) => value && onSearch
    ? <button type="button" className="siem-pivot" onClick={() => onSearch(value)} title={`Search events for ${value}`}>{value}</button>
    : <span className="siem-muted">{value || 'none'}</span>
  return <section className="overview-card siem-panel siem-stream" data-entrance="panel" aria-labelledby="siem-stream-title">
    <header className="siem-panel__head">
      <h2 id="siem-stream-title"><span className="siem-live-dot" aria-hidden="true" />Latest events</h2>
      {onNavigate && <button type="button" className="overview-more" onClick={onNavigate}>All</button>}
    </header>
    {latest.length ? <div className="siem-table-wrap"><table className="siem-table">
      <caption className="sr-only">The 8 most recent stored events. Select a host or user to search for it.</caption>
      <thead><tr><th scope="col">Time</th><th scope="col">Sev</th><th scope="col">Event</th><th scope="col">Host</th><th scope="col">User</th><th scope="col">Outcome</th></tr></thead>
      <tbody>{latest.map(event => <tr key={event.id} className={`is-${event.severity}`}>
        <td className="siem-mono"><time dateTime={event.timestamp}>{clock(event.timestamp)}</time></td>
        <td><span className={`siem-sev is-${event.severity}`}>{event.severity.slice(0, 1).toUpperCase()}<span className="sr-only">{event.severity.slice(1)}</span></span></td>
        <td><strong>{event.event}</strong><small>{event.source}</small></td>
        <td>{pivot(event.host)}</td>
        <td>{pivot(event.user)}</td>
        <td><span className={`siem-outcome${/fail|denied|block|reject|refus/i.test(event.outcome ?? '') ? ' is-bad' : ''}`}>{event.outcome || 'n/a'}</span></td>
      </tr>)}</tbody>
    </table></div> : <p className="overview-empty">No events in the last 24 hours.</p>}
  </section>
}

export function AttackMatrix({ rules, findings, onNavigate }: { rules: RuleSummary[]; findings: StoredFinding[]; onNavigate?: () => void }) {
  const cells = useMemo(() => buildMatrix(rules, findings), [rules, findings])
  const observed = cells.filter(cell => cell.findings > 0).length
  const columns = [...TACTICS, ...(cells.some(cell => cell.tactic === 'Other') ? ['Other' as const] : [])]
  return <section className="overview-card siem-panel siem-matrix" data-entrance="panel" aria-labelledby="siem-matrix-title">
    <header className="siem-panel__head">
      <h2 id="siem-matrix-title">ATT&amp;CK coverage</h2>
      <span className="siem-panel__meta">{observed} of {cells.length} seen</span>
    </header>
    <div className="siem-matrix__grid" role="list" aria-label="Techniques by tactic">
      {columns.map(tactic => {
        const items = cells.filter(cell => cell.tactic === tactic)
        return <div key={tactic} className="siem-matrix__column" role="listitem" aria-label={`${tactic}: ${items.length} techniques`}>
          <h3>{tactic}</h3>
          {items.length ? items.map(cell => <button type="button" key={cell.techniqueId} disabled={!onNavigate} onClick={onNavigate}
            className={`siem-technique${cell.findings ? ` is-seen is-${cell.worst}` : ''}`}
            aria-label={`${cell.techniqueId} ${cell.name}: ${cell.findings ? `${cell.findings} unresolved ${cell.findings === 1 ? 'finding' : 'findings'}` : 'watched, nothing seen'}. Open findings.`}>
            <span className="siem-mono">{cell.techniqueId}</span>
            <strong>{cell.name}</strong>
            {cell.findings > 0 && <b>{cell.findings}</b>}
          </button>) : <span className="siem-technique is-gap">No rule yet</span>}
        </div>
      })}
    </div>
    <footer className="siem-matrix__foot">
      <ul className="overview-legend" aria-label="Matrix legend">
        <li><span className="siem-swatch is-watched" aria-hidden="true" />Watched by a rule</li>
        <li><span className="siem-swatch is-high" aria-hidden="true" />Seen, high</li>
        <li><span className="siem-swatch is-medium" aria-hidden="true" />Seen, medium</li>
      </ul>
      <small>Technique names from MITRE ATT&amp;CK®. A mapping is a lead for investigation, not proof of the technique.</small>
    </footer>
  </section>
}

type EntityTab = 'hosts' | 'users' | 'types'

export function TopEntities({ events, findings, onSearch }: { events: StoredEvent[]; findings: StoredFinding[]; onSearch?: (query: string, severity?: string) => void }) {
  const [tab, setTab] = useState<EntityTab>('hosts')
  const rows = useMemo(() => {
    const counts = new Map<string, { events: number; findings: number }>()
    const add = (key: string | undefined, field: 'events' | 'findings') => {
      if (!key) return
      const entry = counts.get(key) ?? { events: 0, findings: 0 }
      entry[field]++
      counts.set(key, entry)
    }
    for (const event of events) add(tab === 'hosts' ? event.host : tab === 'users' ? event.user : event.event, 'events')
    if (tab === 'hosts') for (const finding of findings) if (finding.status !== 'resolved') add(finding.host, 'findings')
    return [...counts.entries()].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.findings - a.findings || b.events - a.events).slice(0, 8)
  }, [events, findings, tab])
  const peak = Math.max(1, ...rows.map(row => row.events))
  const tabs: [EntityTab, string][] = [['hosts', 'Hosts'], ['users', 'Users'], ['types', 'Event types']]
  return <section className="overview-card siem-panel siem-entities" data-entrance="panel" aria-labelledby="siem-entities-title">
    <header className="siem-panel__head">
      <h2 id="siem-entities-title">Top</h2>
      <div className="siem-tabs" role="group" aria-label="Entity type">
        {tabs.map(([value, label]) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</button>)}
      </div>
    </header>
    {rows.length ? <ol className="siem-entities__list">
      {rows.map(row => <li key={row.name}>
        <button type="button" disabled={!onSearch} onClick={() => onSearch?.(row.name)} title={`Search events for ${row.name}`}>
          <span className="siem-entities__name"><span className="siem-mono">{row.name}</span>{row.findings > 0 && <b><AlertTriangle size={12} aria-hidden="true" />{row.findings} {row.findings === 1 ? 'finding' : 'findings'}</b>}</span>
          <span className="siem-entities__count">{row.events.toLocaleString()}</span>
          <i aria-hidden="true"><em data-entrance="grow" style={{ width: `${(row.events / peak) * 100}%` }} /></i>
        </button>
      </li>)}
    </ol> : <p className="overview-empty">{tab === 'users' ? 'No loaded events name a user.' : 'No events in the last 24 hours.'}</p>}
    <p className="siem-panel__hint">From the latest {events.length.toLocaleString()} events</p>
  </section>
}
