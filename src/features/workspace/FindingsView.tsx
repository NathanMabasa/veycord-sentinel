import { useState, type ReactNode } from 'react'
import type { StoredFinding } from '../../../server/data-model'
import type { Subject } from './ai'
import { getFindingGuidance } from '../../../server/finding-guidance'
import { openFindings } from './overview/brief'
import { severityName } from './overview/WorkspaceOverview'
import { original } from './readable'
import SidePanel from './SidePanel'
import Story from './Story'
import ShortTime from './ShortTime'
import { fullTime } from './when'

type Show = 'open' | 'resolved' | 'all'
const matches = (item: StoredFinding, show: Show) => show === 'all' || (show === 'resolved') === (item.status === 'resolved')
const STATUS = { new: 'New', investigating: 'Investigating', resolved: 'Resolved' } as const

export default function FindingsView({ workspaceId, findings, moreOpen, total, selected, onSelect, busy, canWrite, status, onTriage, onCreateCase, caseId, onOpenCase, onExplain, onSearch }: {
  workspaceId: string
  findings: StoredFinding[]
  /** The list stopped before the last open finding. */
  moreOpen: boolean
  total: number
  selected: StoredFinding | null
  onSelect: (id: string | null) => void
  busy: boolean
  canWrite: boolean
  status: ReactNode
  onTriage: (finding: StoredFinding, status: StoredFinding['status']) => void
  onCreateCase: (finding: StoredFinding) => void
  /** A case made from this finding, if one is loaded. */
  caseId: string | null
  onOpenCase: (id: string) => void
  onExplain?: (subject: Subject) => void
  onSearch: (query: string) => void
}) {
  const [show, setShow] = useState<Show>('open')
  const [severity, setSeverity] = useState('')
  const cut = total > findings.length
  const inView = findings.filter(item => matches(item, show))
  const wanted = inView.filter(item => !severity || item.severity === severity)
  const rows = show === 'open' ? openFindings(wanted) : wanted
  return <div className={`wk-split${selected ? ' has-panel' : ''}`}>
    <section className="wk-list" aria-label="Findings" tabIndex={-1} data-list>
      <div className="wk-tools">
        <div className="wk-tabs" role="group" aria-label="Show findings">{([['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All']] as const).map(([value, label]) =>
          <button key={value} type="button" aria-pressed={show === value} onClick={() => setShow(value)}>{label} <span>{findings.filter(item => matches(item, value)).length || (cut && value === 'resolved' ? '' : 0)}{cut && (value !== 'open' || moreOpen) && findings.some(item => matches(item, value)) ? '+' : ''}</span></button>)}</div>
        {findings.length > 0 && <label className="wk-select"><span className="sr-only">Severity</span><select value={severity} onChange={event => setSeverity(event.target.value)}><option value="">Any severity</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>}
      </div>
      {rows.length ? <table className="wk-table is-findings"><caption className="sr-only">Findings</caption>
        <thead><tr><th scope="col">Severity</th><th scope="col">Finding</th><th scope="col">Where</th><th scope="col">Status</th><th scope="col">Time</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
        <tbody>{rows.map(item => <tr key={item.id} className={`is-link${selected?.id === item.id ? ' is-selected' : ''}`} onClick={() => onSelect(item.id)}>
          <td className={`wk-severity is-${item.severity}`}>{severityName(item.severity)}</td>
          <td className="wk-main"><strong>{item.name}</strong></td>
          <td className="wk-where">{item.host || item.source}</td><td className="wk-state">{STATUS[item.status]}</td><td className="wk-time"><ShortTime value={item.timestamp} /></td>
          <td className="wk-act"><button type="button" className="wk-link" data-row={item.id} aria-current={selected?.id === item.id || undefined} onClick={event => { event.stopPropagation(); onSelect(item.id) }}>Review <span className="sr-only">{item.name}</span></button></td></tr>)}</tbody></table>
        : <p className="wk-empty">{inView.length ? 'No findings with this severity.' : !findings.length ? 'No findings yet. They appear when events match a rule.' : show === 'open' ? 'Nothing is waiting. Every loaded finding is resolved.' : cut ? 'Resolved findings are not loaded, because the open ones fill the list.' : 'No resolved findings yet.'}</p>}
      {cut && <p className="wk-note">Showing {findings.length} of {total.toLocaleString()} findings, open and most serious first.{moreOpen ? ' Resolve some to see the rest.' : ''}</p>}
    </section>
    {selected && <Details finding={selected} onClose={() => onSelect(null)} {...{ workspaceId, busy, canWrite, status, onTriage, onCreateCase, caseId, onOpenCase, onExplain, onSearch }} />}
  </div>
}

function Details({ workspaceId, finding, onClose, busy, canWrite, status, onTriage, onCreateCase, caseId, onOpenCase, onExplain, onSearch }: { finding: StoredFinding; onClose: () => void } & Pick<Parameters<typeof FindingsView>[0], 'workspaceId' | 'busy' | 'canWrite' | 'status' | 'onTriage' | 'onCreateCase' | 'caseId' | 'onOpenCase' | 'onExplain' | 'onSearch'>) {
  const guide = getFindingGuidance(finding.ruleId)
  const locked = busy || !canWrite
  return <SidePanel rowId={finding.id} title={finding.name} onClose={onClose}>
    <p className="wk-panel__meta"><b className={`wk-severity is-${finding.severity}`}>{severityName(finding.severity)}</b>, {STATUS[finding.status].toLowerCase()}, {fullTime(finding.timestamp)}</p>
    {status}
    <div className="wk-actions">
      {finding.status === 'resolved' ? <button type="button" className="wk-button" disabled={locked} onClick={() => onTriage(finding, 'new')}>Reopen</button> : <>
        {finding.status === 'new' && <button type="button" className="wk-primary" disabled={locked} onClick={() => onTriage(finding, 'investigating')}>Start investigating</button>}
        <button type="button" className={finding.status === 'new' ? 'wk-button' : 'wk-primary'} disabled={locked} onClick={() => onTriage(finding, 'resolved')}>Resolve</button></>}
      {caseId ? <button type="button" className="wk-button" onClick={() => onOpenCase(caseId)}>Open case</button>
        : <button type="button" className="wk-button" disabled={locked} onClick={() => onCreateCase(finding)}>Create case</button>}
      {onExplain && <button type="button" className="wk-button" onClick={() => onExplain({ kind: 'finding', id: finding.id, name: finding.name, severity: severityName(finding.severity), reason: finding.reason, techniqueId: finding.techniqueId })}>Explain with AI</button>}
    </div>
    <h3>What happened</h3>
    {guide && <><p>{guide.meaning}</p><p>{guide.whyItMatters}</p></>}
    {!guide && <p>{finding.reason}</p>}
    <Story finding={finding} workspaceId={workspaceId} />
    {guide && <><h3>What to check next</h3><ol>{guide.nextSteps.map(step => <li key={step}>{step}</li>)}</ol></>}
    {finding.evidence?.length > 0 && <><h3>Evidence</h3><ul>{finding.evidence.slice(0, 20).map((item, index) => <li key={index}>{item}</li>)}</ul></>}
    <details className="wk-more"><summary>More details</summary>
    {guide && <><h3>It could also be</h3><ul>{guide.benignReasons.map(reason => <li key={reason}>{reason}</li>)}</ul><h3>What the rule looks for</h3><p>{finding.reason}</p></>}
    <dl className="wk-fields">
      <div><dt>Host</dt><dd>{finding.host ? <button type="button" className="wk-link" title="Search events for this host" onClick={() => onSearch(original(finding).host)}>{finding.host}</button> : 'Unknown'}</dd></div>
      <div><dt>{finding.source.startsWith('Device: ') ? 'Source' : 'App'}</dt><dd>{finding.source}</dd></div>
      <div><dt>Rule</dt><dd>{finding.ruleId}, {finding.ruleVersion ? `v${finding.ruleVersion}` : 'version unknown'}</dd></div>
      <div><dt>{finding.ruleId === 'VC-007' ? 'CVE' : 'Technique'}</dt><dd>{finding.techniqueId || 'Not set'}</dd></div>
      <div><dt>Event</dt><dd>{finding.eventId}</dd></div>
    </dl>
    {finding.ruleId === 'VC-007' && <p><a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noreferrer">CISA list of exploited weaknesses</a></p>}
    </details>
  </SidePanel>
}
