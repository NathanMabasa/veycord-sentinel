import { original, readable } from '../readable'
import { useMemo, useState } from 'react'
import type { StoredEvent, StoredFinding } from '../../../../server/data-model'
import { buildMatrix, TACTICS, type RuleSummary } from './mitre'

export function AttackMatrix({ rules, findings, onNavigate }: { rules: RuleSummary[]; findings: StoredFinding[]; onNavigate?: () => void }) {
  const cells = useMemo(() => buildMatrix(rules, findings), [rules, findings])
  const observed = cells.filter(cell => cell.findings > 0).length
  const columns = [...TACTICS, ...(cells.some(cell => cell.tactic === 'Other') ? ['Other' as const] : [])]
  return <section className="overview-card siem-panel siem-matrix" data-entrance="panel" aria-labelledby="siem-matrix-title">
    <header className="siem-panel__head">
      <h2 id="siem-matrix-title">What Veycord watches for</h2>
      <span className="siem-panel__meta">{observed} of {cells.length} seen</span>
    </header>
    <p className="siem-matrix__about">Each box is a method attackers use, under its standard name. A coloured box has an open finding.</p>
    <div className="siem-matrix__grid" role="list" aria-label="Techniques by tactic">
      {columns.map(tactic => {
        const items = cells.filter(cell => cell.tactic === tactic)
        return <div key={tactic} className="siem-matrix__column" role="listitem" aria-label={`${tactic}: ${items.length} techniques`}>
          <h3>{tactic}</h3>
          {items.length ? items.map(cell => <button type="button" key={cell.techniqueId} disabled={!onNavigate} onClick={onNavigate}
            className={`siem-technique${cell.findings ? ` is-seen is-${cell.worst}` : ''}`}>
            <span className="siem-mono">{cell.techniqueId}</span>
            <strong>{cell.name}</strong>
            {cell.findings > 0 ? <b>{cell.findings}<span className="sr-only"> open {cell.findings === 1 ? 'finding' : 'findings'}</span></b> : <span className="sr-only">Watched, nothing seen</span>}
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
const TABS: [EntityTab, string][] = [['hosts', 'Hosts'], ['users', 'People'], ['types', 'Event types']]

export function TopEntities({ events, onSearch }: { events: StoredEvent[]; onSearch: (query: string) => void }) {
  const [tab, setTab] = useState<EntityTab>('hosts')
  const rows = useMemo(() => {
    const counts = new Map<string, number>()
    for (const shown of events) {
      const event = original(shown)
      const key = tab === 'hosts' ? event.host : tab === 'users' ? event.user : event.event
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8)
  }, [events, tab])
  return <div className="wk-top">
    <div className="wk-tabs" role="group" aria-label="Count by">{TABS.map(([value, label]) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</button>)}</div>
    {rows.length ? <ol>{rows.map(([name, count]) => <li key={name}><button type="button" className="wk-link" onClick={() => onSearch(name.slice(0, 120))}>{readable(name)}</button><span>{count.toLocaleString()}</span></li>)}</ol> : <p className="wk-empty">None of the events in the list name a person.</p>}
    <p className="wk-panel__hint">Counted from the {events.length.toLocaleString()} events in the list above.</p>
  </div>
}
