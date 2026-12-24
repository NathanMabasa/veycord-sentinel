import { useState, type ReactNode } from 'react'
import type { StoredCase, StoredFinding } from '../../../server/data-model'
import type { Subject } from './ai'
import SidePanel from './SidePanel'
import ShortTime from './ShortTime'
import { fullTime } from './when'

/** Only notes someone has typed in, with the saved text they started from. */
export type CaseDrafts = Record<string, { note: string; from: string }>
type Show = 'open' | 'closed' | 'all'

export default function CasesView({ cases, findings, drafts, onNote, selected, onSelect, saving, busy, canWrite, status, onSave, onExplain, onFinding }: {
  cases: StoredCase[]
  findings: StoredFinding[]
  drafts: CaseDrafts
  onNote: (id: string, note: string) => void
  selected: StoredCase | null
  onSelect: (id: string | null) => void
  saving: boolean
  busy: boolean
  canWrite: boolean
  status: ReactNode
  onSave: (item: StoredCase, status?: StoredCase['status']) => void
  onExplain?: (subject: Subject) => void
  onFinding: (id: string) => void
}) {
  const [show, setShow] = useState<Show>('open')
  const rows = cases.filter(item => show === 'all' || item.status === show)
  const finding = selected?.findingId ? findings.find(item => item.id === selected.findingId) : undefined
  const draft = selected ? drafts[selected.id] : undefined
  const unsaved = Boolean(selected && draft && draft.note !== selected.note)
  return <div className={`wk-split${selected ? ' has-panel' : ''}`}>
    <section className="wk-list" aria-label="Cases" tabIndex={-1} data-list>
      <div className="wk-tools"><div className="wk-tabs" role="group" aria-label="Show cases">{([['open', 'Open'], ['closed', 'Closed'], ['all', 'All']] as const).map(([value, label]) =>
        <button key={value} type="button" aria-pressed={show === value} onClick={() => setShow(value)}>{label} <span>{cases.filter(item => value === 'all' || item.status === value).length}</span></button>)}</div></div>
      {rows.length ? <table className="wk-table is-cases"><caption className="sr-only">Cases</caption>
        <thead><tr><th scope="col">Case</th><th scope="col">Assigned to</th><th scope="col">Status</th><th scope="col">Updated</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
        <tbody>{rows.map(item => <tr key={item.id} className={`is-link${selected?.id === item.id ? ' is-selected' : ''}`} onClick={() => onSelect(item.id)}>
          <td className="wk-main"><strong>{item.title}</strong></td><td className="wk-where">{item.assigneeName ?? 'Nobody'}</td><td className="wk-state">{item.status === 'open' ? 'Open' : 'Closed'}</td><td className="wk-time"><ShortTime value={item.updatedAt} /></td>
          <td className="wk-act"><button type="button" className="wk-link" data-row={item.id} aria-current={selected?.id === item.id || undefined} onClick={event => { event.stopPropagation(); onSelect(item.id) }}>Open <span className="sr-only">{item.title}</span></button></td></tr>)}</tbody></table>
        : <p className="wk-empty">{cases.length ? `No ${show} cases.` : 'No cases yet. Create one from a finding when you want to keep notes on it.'}</p>}
    </section>
    {selected && <SidePanel rowId={selected.id} title={selected.title} onClose={() => onSelect(null)}>
      <p className="wk-panel__meta">{selected.status === 'open' ? 'Open' : 'Closed'}, updated {fullTime(selected.updatedAt)}</p>
      {status}
      <label className="wk-panel__label" htmlFor="case-notes">Investigation notes</label>
      <textarea id="case-notes" value={draft?.note ?? selected.note} maxLength={4000} disabled={saving || !canWrite} onChange={event => onNote(selected.id, event.target.value)} />
      {unsaved && draft && (draft.from === selected.note ? <p className="wk-panel__hint">Not saved yet.</p>
        : <div role="status"><p className="wk-warn">Someone else changed these notes while you were writing. Saving replaces theirs, which now say:</p><pre tabIndex={0} aria-label="Their notes">{selected.note || 'Nothing'}</pre>
          <button type="button" className="wk-link" onClick={() => onNote(selected.id, selected.note)}>Use theirs instead</button></div>)}
      <div className="wk-actions">
        <button type="button" className="wk-primary" disabled={busy || !canWrite} onClick={() => onSave(selected)}>{saving ? 'Saving…' : 'Save notes'}</button>
        <button type="button" className="wk-button" disabled={busy || !canWrite} onClick={() => onSave(selected, selected.status === 'open' ? 'closed' : 'open')}>{selected.status === 'open' ? 'Close case' : 'Reopen case'}</button>
        {onExplain && canWrite && <button type="button" className="wk-button" onClick={() => onExplain({ kind: 'case', id: selected.id, name: selected.title })}>Summarise with AI</button>}
      </div>
      <h3>Details</h3>
      <dl className="wk-fields">
        <div><dt>Finding</dt><dd>{finding ? <button type="button" className="wk-link" onClick={() => onFinding(finding.id)}>{finding.name}</button> : selected.findingId ?? 'None linked'}</dd></div>
        <div><dt>Assigned to</dt><dd>{selected.assigneeName ?? 'Nobody'}</dd></div>
        <div><dt>Created</dt><dd>{fullTime(selected.createdAt)}</dd></div>
        <div><dt>Case ID</dt><dd>{selected.id}</dd></div>
      </dl>
    </SidePanel>}
  </div>
}
