import { Download, Printer } from 'lucide-react'
import type { AttackOrigins } from '../../../server/attack-origins'
import type { SourceHealth, StoreSummary, StoredCase, StoredFinding, WorkspaceAnalytics } from '../../../server/data-model'
import { OUTCOMES } from './CasesView'
import { openFindings } from './overview/brief'
import { buildMatrix, type RuleSummary } from './overview/mitre'
import { toCsv } from './report-csv'
import './report.css'

type Props = {
  workspaceName: string
  generatedBy: string
  summary: StoreSummary | null
  findings: StoredFinding[]
  moreOpen: boolean
  cases: StoredCase[]
  sources: SourceHealth[] | null
  analytics: WorkspaceAnalytics | null
  origins: AttackOrigins | null
  rules: RuleSummary[]
}

const SEVERITIES = ['high', 'medium', 'low'] as const
const STATUSES = ['new', 'investigating', 'resolved'] as const
const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
const utc = (value: string | null) => {
  if (!value) return 'None'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown' : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export default function ReportView({ workspaceName, generatedBy, summary, findings, moreOpen, cases, sources, analytics, origins, rules }: Props) {
  const generatedAt = new Date().toISOString()
  const stamp = generatedAt.slice(0, 10)
  const unresolved = openFindings(findings)
  const grid = SEVERITIES.map(severity => ({ severity, counts: STATUSES.map(status => findings.filter(item => item.severity === severity && item.status === status).length) }))
  const events24h = analytics?.buckets.reduce((sum, bucket) => sum + bucket.count, 0) ?? null
  const openCases = cases.filter(item => item.status === 'open')
  const seen = buildMatrix(rules, findings).filter(cell => cell.findings > 0).sort((a, b) => b.findings - a.findings)
  const countries = origins?.countries.slice(0, 5) ?? []
  const countryName = (code: string) => { try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(code) ?? code } catch { return code } }

  const exportFindings = () => download(`veycord-findings-${stamp}.csv`, toCsv(
    ['Detected (UTC)', 'Severity', 'Status', 'Finding', 'Host', 'Rule', 'Rule version', 'Technique', 'Event ID'],
    findings.map(item => [item.timestamp, item.severity, item.status, item.name, item.host, item.ruleId, item.ruleVersion, item.techniqueId, item.eventId]),
  ))
  const exportCases = () => download(`veycord-cases-${stamp}.csv`, toCsv(
    ['Opened (UTC)', 'Updated (UTC)', 'Status', 'Disposition', 'Title', 'Assignee'],
    cases.map(item => [item.createdAt, item.updatedAt, item.status, item.disposition, item.title, item.assigneeName]),
  ))

  return <article className="report" aria-labelledby="report-title">
    <header className="report__head">
      <div>
        <h2 id="report-title">Security summary</h2>
        <p>{workspaceName}. Generated {utc(generatedAt)} by {generatedBy}.</p>
      </div>
      <div className="report__actions">
        <button type="button" onClick={() => window.print()}><Printer size={15} aria-hidden="true" />Print or save as PDF</button>
        <button type="button" onClick={exportFindings} disabled={!findings.length}><Download size={15} aria-hidden="true" />Findings CSV</button>
        <button type="button" onClick={exportCases} disabled={!cases.length}><Download size={15} aria-hidden="true" />Cases CSV</button>
      </div>
    </header>

    <dl className="report__figures">
      <div><dt>Events, last 24 hours</dt><dd>{events24h === null ? 'Unavailable' : events24h.toLocaleString()}</dd></div>
      <div><dt>Unresolved findings</dt><dd>{unresolved.length.toLocaleString()}{moreOpen ? '+' : ''}</dd></div>
      <div><dt>Open cases</dt><dd>{(summary?.openCaseCount ?? openCases.length).toLocaleString()}</dd></div>
      <div><dt>Events stored</dt><dd>{summary ? summary.eventCount.toLocaleString() : 'Unavailable'}</dd></div>
    </dl>

    <section className="report__section" aria-labelledby="report-findings">
      <h3 id="report-findings">Findings by severity and status</h3>
      {summary && summary.findingCount > findings.length && <p className="report__scope">Counts {findings.length.toLocaleString()} of {summary.findingCount.toLocaleString()} findings, open and most serious first.</p>}
      <div className="report__table-wrap" role="region" aria-label="Findings by severity and status" tabIndex={0}><table className="report__table">
        <thead><tr><th scope="col">Severity</th>{STATUSES.map(status => <th scope="col" key={status}>{label(status)}</th>)}<th scope="col">Total</th></tr></thead>
        <tbody>{grid.map(row => <tr key={row.severity}><th scope="row">{label(row.severity)}</th>{row.counts.map((count, index) => <td key={STATUSES[index]}>{count}</td>)}<td>{row.counts.reduce((a, b) => a + b, 0)}</td></tr>)}</tbody>
      </table></div>
      {unresolved.length > 0 && <>
        <h4>Still open</h4>
        <div className="report__table-wrap" role="region" aria-label="Open findings" tabIndex={0}><table className="report__table">
          <thead><tr><th scope="col">Detected</th><th scope="col">Severity</th><th scope="col">Finding</th><th scope="col">Host</th><th scope="col">Status</th></tr></thead>
          <tbody>{unresolved.slice(0, 15).map(item => <tr key={item.id}><td>{utc(item.timestamp)}</td><td>{label(item.severity)}</td><td>{item.name}</td><td>{item.host || 'Unknown'}</td><td>{label(item.status)}</td></tr>)}</tbody>
        </table></div>
        {unresolved.length > 15 && <p className="report__scope">15 of {unresolved.length}{moreOpen ? ' or more' : ''} shown. The CSV has the {findings.length} findings loaded here.</p>}
      </>}
    </section>

    <section className="report__section" aria-labelledby="report-sources">
      <h3 id="report-sources">Connected apps, last 24 hours</h3>
      {sources?.length ? <div className="report__table-wrap" role="region" aria-label="Connected apps" tabIndex={0}><table className="report__table">
        <thead><tr><th scope="col">App</th><th scope="col">Events</th><th scope="col">Last received</th><th scope="col">Key</th></tr></thead>
        <tbody>{sources.map(item => <tr key={item.source}><td>{item.source}</td><td>{item.eventsLast24Hours.toLocaleString()}</td><td>{item.lastReceivedAt ? utc(item.lastReceivedAt) : 'Not in 24 hours'}</td><td>{label(item.credentialStatus)}</td></tr>)}</tbody>
      </table></div> : <p className="report__scope">{sources ? 'No apps are connected.' : 'App data is not available.'}</p>}
    </section>

    <section className="report__section" aria-labelledby="report-cases">
      <h3 id="report-cases">Cases</h3>
      <p className="report__scope">{cases.length ? `${openCases.length} open, ${cases.length - openCases.length} closed${cases.length >= 100 ? `, of the latest ${cases.length}` : ''}.` : 'No cases yet.'}</p>
      {openCases.length > 0 && <div className="report__table-wrap" role="region" aria-label="Open cases" tabIndex={0}><table className="report__table">
        <thead><tr><th scope="col">Title</th><th scope="col">Outcome</th><th scope="col">Assigned to</th><th scope="col">Updated</th></tr></thead>
        <tbody>{openCases.map(item => <tr key={item.id}><td>{item.title}</td><td>{OUTCOMES[item.disposition]}</td><td>{item.assigneeName ?? 'Nobody'}</td><td>{utc(item.updatedAt)}</td></tr>)}</tbody>
      </table></div>}
    </section>

    <div className="report__pair">
      <section className="report__section" aria-labelledby="report-techniques">
        <h3 id="report-techniques">What the open findings point to</h3>
        {seen.length ? <ul className="report__list">{seen.map(cell => <li key={cell.techniqueId}><span>{cell.techniqueId} {cell.name}</span><b>{cell.findings}</b></li>)}</ul>
          : <p className="report__scope">No open findings with a known technique.</p>}
      </section>
      <section className="report__section" aria-labelledby="report-origins">
        <h3 id="report-origins">Attack origins, last {origins?.windowDays ?? 7} days</h3>
        {countries.length ? <ul className="report__list">{countries.map(row => <li key={row.country}><span>{countryName(row.country)}</span><b>{(row.sourceEvents + row.signInFailures).toLocaleString()}</b></li>)}</ul>
          : <p className="report__scope">No attempts with a known country.</p>}
        <p className="report__scope">Approximate network location, not a person's.{origins?.lookupConfigured ? ' IP geolocation by DB-IP (db-ip.com).' : ''}</p>
      </section>
    </div>

    <footer className="report__foot">Findings are reasons to check, not proof of an attack. MITRE ATT&amp;CK® is a registered trademark of The MITRE Corporation.</footer>
  </article>
}
