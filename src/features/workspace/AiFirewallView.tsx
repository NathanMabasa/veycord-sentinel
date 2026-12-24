import { useRef, useState } from 'react'
import { switchAi, type AiKind, type AiStatus } from './ai'
import { moment } from './uptime'

const KINDS: Record<AiKind, string> = { explain: 'Explain a finding', spread: 'Other accounts tried', gaps: 'What is missing', report: 'Report text', case: 'Case summary', briefing: 'Briefing' }
const REASONS: Record<string, string> = { evidence: 'Not backed by the evidence', unsafe: 'Held something unsafe', shape: 'Not in the expected form', unavailable: 'The AI did not answer', switched_off: 'AI was turned off' }
const STATES = { running: ['is-new', 'Checking'], allowed: ['is-ok', 'Shown'], blocked: ['is-warn', 'Blocked'], failed: ['is-gone', 'No answer'] } as const

export default function AiFirewallView({ workspaceId, admin, status, problem, refresh }: { workspaceId: string; admin: boolean; status: AiStatus | null; problem: string; refresh: () => Promise<void> }) {
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  async function turnOff() {
    heading.current?.focus(); setSaving(true)
    const reply = await switchAi(workspaceId, false)
    setMessage(reply.ok ? '' : reply.message)
    await refresh(); setSaving(false)
  }
  const now = Date.now()
  return <div className="devices">
    <header className="devices-heading"><div><h1 ref={heading} tabIndex={-1}>AI Firewall</h1><p>Checks everything that goes to the AI, and every answer before you see it.</p></div></header>
    {!status ? <><p role="status" className="devices-muted">{problem || 'Loading…'}</p>{problem && <button type="button" className="devices-button" onClick={() => void refresh()}>Try again</button>}</> : <>
      <section className="devices-panel" aria-label="Last 7 days">
        <div className="ai-send">
          <div><h2>Before it leaves Veycord</h2><dl className="ai-counts"><div><dt>Requests in the last 7 days</dt><dd>{status.week.requests}</dd></div><div><dt>Names and addresses hidden</dt><dd>{status.week.hidden}</dd></div><div><dt>Secrets and hidden orders removed</dt><dd>{status.week.removed}</dd></div></dl></div>
          <div><h2>Before you see the answer</h2><dl className="ai-counts"><div><dt>Answers checked</dt><dd>{status.week.answers}</dd></div><div><dt>Blocked, not backed by evidence</dt><dd>{status.week.falseEvidence}</dd></div><div><dt>Blocked, unsafe or malformed</dt><dd>{status.week.unsafe}</dd></div></dl></div>
        </div>
        <div className="ai-on"><p>{status.enabled ? `AI is on. This workspace has used ${status.today.workspace} of ${status.limits.workspace} answers today.` : 'AI is off, and nothing is being sent.'}</p>{status.enabled && admin && <button type="button" className="devices-button is-stop" disabled={saving} onClick={() => void turnOff()}>Turn off AI</button>}</div>
      </section>
      <p className="devices-problem" role="status">{message}</p>
      <section className="devices-panel" aria-labelledby="ai-recent-title"><div className="devices-panel-head"><h2 id="ai-recent-title">Recent checks</h2><span>Kept for 30 days</span></div>
        {status.recent.length === 0 ? <p className="devices-empty">Each request will be listed here.</p> :
          <table className="devices-table ai-checks"><thead><tr><th scope="col">Request</th><th scope="col">Result</th><th scope="col" className="is-number">Hidden</th><th scope="col" className="is-number">Removed</th><th scope="col">Time</th></tr></thead>
            <tbody>{status.recent.map(item => { const [tone, label] = STATES[item.state]; return <tr key={item.id}><td>{KINDS[item.kind]}</td><td><span className={`devices-status ${tone}`}>{label}</span>{item.reason && <small>{REASONS[item.reason]}</small>}</td><td className="is-number" data-label="hidden">{item.hidden}</td><td className="is-number" data-label="removed">{item.removed}</td><td><time dateTime={item.at}>{moment(item.at, now)}</time></td></tr> })}</tbody></table>}
      </section>
      <section className="devices-panel is-padded"><h2>What AI is not allowed to do</h2><ul className="devices-points"><li><b>Change anything.</b> It cannot edit a finding, a case, a device or a setting.</li><li><b>Read by itself.</b> It gets one small set of facts per request, and has no access to your events or the internet.</li><li><b>Set the rating.</b> Severity and techniques come from Veycord rules.</li></ul></section>
    </>}
  </div>
}
