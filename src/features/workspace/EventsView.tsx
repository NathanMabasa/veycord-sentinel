import { Search } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { EventCounts, StoredEvent } from '../../../server/data-model'
import EventChart from './overview/EventChart'
import { TopEntities } from './overview/SiemPanels'
import { isBad, severityName } from './overview/WorkspaceOverview'
import { usePreferences } from './preferences'
import { original, readable } from './readable'
import SidePanel from './SidePanel'
import ShortTime from './ShortTime'
import { fullTime, when } from './when'

export type EventRange = { from: string; to: string }
/** `range` is one bar of the chart. Without it, the last `hours` hours are shown. */
export type Filters = { q: string; source: string; severity: string; hours: number; range?: EventRange }

const RANGES: [number, string][] = [[1, 'Last hour'], [24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']]

/** Bars shorter than this say nothing more than the list does. */
const SMALLEST_ZOOM_MS = 5 * 60_000

export default function EventsView({ events, filters, wanted, range, sources, loading, locked, more, admin, status, selected, arrived, onSelect, onQuery, onMore, onSamples, loadCounts }: {
  events: StoredEvent[]
  filters: Filters
  /** What was last asked for. It runs ahead of `filters` until the answer arrives. */
  wanted: Filters
  range: EventRange | null
  sources: string[]
  loading: boolean
  locked: boolean
  more: boolean
  admin: boolean
  status: ReactNode
  selected: StoredEvent | null
  /** Events stored since this list was read, whether or not they match the search. */
  arrived: number
  onSelect: (event: StoredEvent | null) => void
  onQuery: (next: Filters) => void
  onMore: () => void
  onSamples: () => void
  loadCounts: (filters: Filters, range: EventRange, signal: AbortSignal) => Promise<EventCounts>
}) {
  const [preferences] = usePreferences()
  const [draft, setDraft] = useState(filters.q)
  const [filtering, setFiltering] = useState(false)
  const [counts, setCounts] = useState<EventCounts | 'failed' | null>(null)
  useEffect(() => setDraft(filters.q), [filters.q])
  useEffect(() => {
    if (!range) return
    const controller = new AbortController()
    setCounts(null)
    loadCounts(filters, range, controller.signal).then(setCounts, () => { if (!controller.signal.aborted) setCounts('failed') })
    return () => controller.abort()
  }, [filters, range, loadCounts])

  const change = (patch: Partial<Filters>) => { if (patch.q !== undefined) setDraft(patch.q); onQuery({ ...wanted, q: draft.trim(), ...patch }) }
  const active: [string, Partial<Filters>][] = [
    ...(filters.range ? [[`${when(filters.range.from)} to ${when(filters.range.to)}`, { range: undefined }] as [string, Partial<Filters>]] : []),
    ...(filters.source ? [[readable(filters.source), { source: '' }] as [string, Partial<Filters>]] : []),
    ...(filters.severity ? [[`${severityName(filters.severity)} severity`, { severity: '' }] as [string, Partial<Filters>]] : []),
  ]
  const known = counts && counts !== 'failed' ? counts : null
  const zoomable = known !== null && Date.parse(known.to) - Date.parse(known.from) > SMALLEST_ZOOM_MS
  const narrowed = Boolean(filters.q || active.length)
  return <div className={`wk-split${selected ? ' has-panel' : ''}`}>
    <section className="wk-list" id="workspace-events" aria-label="Events" tabIndex={-1} data-list>
      <form className="wk-search" role="search" onSubmit={event => { event.preventDefault(); if (!locked) change({ q: draft.trim() }) }}>
        <label className="wk-search__box"><Search size={17} aria-hidden="true" /><span className="sr-only">Search events</span>
          <input type="search" value={draft} onChange={event => setDraft(event.target.value)} maxLength={120} list="wk-recent" autoComplete="off" spellCheck={false} placeholder="Search by app, host, person, address or text" /></label>
        <datalist id="wk-recent">{preferences.recentSearches.map(item => <option key={item} value={item} />)}</datalist>
        <label className="wk-select"><span className="sr-only">Time range</span><select value={wanted.hours} disabled={locked} onChange={event => change({ hours: Number(event.target.value), range: undefined })}>{RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <button type="button" className="wk-button" aria-expanded={filtering} aria-controls="wk-filters" onClick={() => setFiltering(value => !value)}>Filter</button>
        <button type="submit" className="wk-primary" disabled={locked}>Search</button>
      </form>
      <div className="wk-filters" id="wk-filters" hidden={!filtering}>
        <label>App<select value={wanted.source} disabled={locked} onChange={event => change({ source: event.target.value })}><option value="">Any app</option>{sources.map(item => <option key={item} value={item}>{readable(item)}</option>)}</select></label>
        <label>Severity<select value={wanted.severity} disabled={locked} onChange={event => change({ severity: event.target.value })}><option value="">Any severity</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
      </div>
      {active.length > 0 && <ul className="wk-active" aria-label="Filters in use">{active.map(([label, patch]) => <li key={label}><button type="button" disabled={locked} onClick={() => change(patch)}><span className="sr-only">Remove filter: </span>{label}<span aria-hidden="true">×</span></button></li>)}</ul>}

      <header className="wk-head"><h2>{known ? `${known.total.toLocaleString()} ${known.total === 1 ? 'event' : 'events'}` : counts === 'failed' ? 'Events' : 'Counting…'}</h2><p className="sr-only" role="status">{known && `${known.total.toLocaleString()} matching`}</p><span>{known && known.total > 0 && zoomable && 'Choose a bar to zoom in'}</span></header>
      {known && known.total > 0 && <EventChart buckets={known.buckets} to={known.to} name="Matching events over time" onPick={zoomable ? (from, to) => { if (!locked) change({ range: { from, to } }) } : undefined} />}
      {counts === 'failed' && <p className="wk-empty">The chart could not be drawn. Try a shorter time range. The list below still works.</p>}

      <p className="wk-arrived" role="status">{arrived > 0 && <>{arrived.toLocaleString()} new {arrived === 1 ? 'event' : 'events'} since you opened this list. <button type="button" className="wk-link" disabled={locked} onClick={() => change({})}>Show {arrived === 1 ? 'it' : 'them'}</button></>}</p>
      {events.length ? <table className="wk-table is-events" aria-busy={loading}><caption className="sr-only">Matching events, newest first</caption>
        <thead><tr><th scope="col">Time</th><th scope="col">Event</th><th scope="col">App</th><th scope="col">Host</th><th scope="col">Severity</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
        <tbody>{events.map(item => <tr key={item.id} className={`is-link${selected?.id === item.id ? ' is-selected' : ''}`} onClick={() => onSelect(item)}>
          <td className="wk-time"><ShortTime value={item.timestamp} seconds /></td><td className="wk-main"><strong>{item.event}</strong></td><td>{item.source}</td><td className="wk-where">{item.host}</td>
          <td className={`wk-severity is-${item.severity}`}>{severityName(item.severity)}</td>
          <td className="wk-act"><button type="button" className="wk-link" data-row={item.id} aria-current={selected?.id === item.id || undefined} onClick={event => { event.stopPropagation(); onSelect(item) }}>Details <span className="sr-only">{item.event}</span></button></td></tr>)}</tbody></table>
        : <p className="wk-empty">{loading ? 'Loading events…' : narrowed ? 'No events match. Try a longer time range or remove a filter.' : 'No events in this time range. To connect an app, open Sources.'}{!loading && !narrowed && admin && <> <button type="button" className="wk-link" disabled={locked} title="Adds eight made-up events" onClick={onSamples}>Add sample events</button></>}</p>}
      {more && <button type="button" className="wk-button wk-list__more" disabled={locked || loading} onClick={onMore}>Load 50 more</button>}
      {events.length > 0 && <details className="wk-more"><summary>Busiest hosts and people</summary><TopEntities events={events} onSearch={query => { if (!locked) change({ q: query }) }} /></details>}
    </section>
    {selected && <SidePanel rowId={selected.id} title={selected.event} onClose={() => onSelect(null)}>
      <p className="wk-panel__meta"><b className={`wk-severity is-${selected.severity}`}>{severityName(selected.severity)}</b>, {fullTime(selected.timestamp)}</p>
      {status}
      <p className="wk-panel__hint">Choose a value to search for it.</p>
      <dl className="wk-fields">
        {([['App', 'source'], ['Host', 'host'], ['Person', 'user'], ['Address', 'srcIp']] as const).map(([name, field]) => selected[field] && <div key={name}><dt>{name}</dt><dd><button type="button" className="wk-link" disabled={locked} onClick={() => { onSelect(null); change({ q: original(selected)[field]!.slice(0, 120), range: undefined }) }}>{selected[field]}</button></dd></div>)}
        {selected.outcome && <div><dt>Outcome</dt><dd className={isBad(selected.outcome) ? 'wk-bad' : undefined}>{severityName(selected.outcome)}</dd></div>}
      </dl>
      {selected.attributes && Object.keys(selected.attributes).length > 0 && <><h3>More fields</h3><dl className="wk-fields">{Object.entries(selected.attributes).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{String(value)}</dd></div>)}</dl></>}
      {selected.raw && <><h3>Original record</h3><pre tabIndex={0} aria-label="Original record">{selected.raw}</pre></>}
      <h3>Reference</h3>
      <dl className="wk-fields"><div><dt>Event ID</dt><dd>{selected.eventId}</dd></div><div><dt>Record ID</dt><dd>{selected.id}</dd></div><div><dt>Received</dt><dd>{fullTime(selected.receivedAt)}</dd></div></dl>
    </SidePanel>}
  </div>
}
