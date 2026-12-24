import { useCallback, useEffect, useRef, useState } from 'react'
import AiAnswer from './AiAnswer'
import { askBriefing, switchAi, type AiStatus, type Answer } from './ai'

type Props = { workspaceId: string; admin: boolean; status: AiStatus | null; problem: string; refresh: () => Promise<void>; onOpen: (view: 'findings' | 'uptime' | 'sources' | 'firewall') => void }

const EXAMPLE: [string, string, string][] = [['Person', 'thandi@example.co.za', 'Person 1'], ['Address', '203.0.113.9', 'Address 1'], ['Device', 'finance-laptop', 'Device 1'], ['App', 'online-shop', 'App 1'], ['Event', 'Sign-in failed, 14 times', 'Sign-in failed, 14 times'], ['Password', 'found in a log line', 'removed']]
const PLACES = { finding: ['findings', 'Open findings'], outage: ['uptime', 'Open uptime'], key: ['sources', 'Open sources'] } as const

export default function AiView({ workspaceId, admin, status, problem, refresh, onOpen }: Props) {
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  if (!status) return <div className="devices"><header className="devices-heading"><div><h1>Veycord AI</h1></div></header><p role="status" className="devices-muted">{problem || 'Loading…'}</p>{problem && <button type="button" className="devices-button" onClick={() => void refresh()}>Try again</button>}</div>
  if (status.connected && status.enabled) return <Briefing workspaceId={workspaceId} status={status} refresh={refresh} onOpen={onOpen}/>
  async function turnOn() {
    setSaving(true); setMessage('')
    const reply = await switchAi(workspaceId, true)
    if (!reply.ok) setMessage(reply.message)
    await refresh(); setSaving(false)
  }
  return <div className="devices">
    <header className="devices-heading"><div><h1>Veycord AI</h1><p>Explains findings in everyday words, sums up cases and writes a short morning briefing. It is off, and nothing is sent to an AI service while it is off.</p></div></header>
    <section className="devices-panel" aria-labelledby="ai-send-title">
      <div className="devices-panel-head"><h2 id="ai-send-title">See exactly what the AI gets</h2><span>Made-up example</span></div>
      <div className="ai-send">
        <div><h3>What you see</h3><dl>{EXAMPLE.map(([name, real]) => <div key={name}><dt>{name}</dt><dd>{real}</dd></div>)}</dl></div>
        <div><h3>What the AI gets</h3><dl>{EXAMPLE.map(([name, real, sent]) => <div key={name}><dt>{name}</dt><dd>{sent === real ? sent : <span className="ai-mask">{sent}</span>}</dd></div>)}</dl></div>
      </div>
      <p className="ai-limit">The AI runs at Cloudflare, possibly outside South Africa. A name typed into a case note can slip through if it does not belong to someone in your workspace.</p>
      <div className="ai-on">
        <p>{!status.connected ? 'AI is not connected on this installation yet.' : admin ? `Free during the pilot, with ${status.limits.workspace} answers a day for this workspace. You can turn it off at any time.` : 'Ask an administrator of this workspace to turn it on.'}</p>
        {status.connected && admin && <button type="button" className="devices-button is-go" disabled={saving} onClick={() => void turnOn()}>Turn on for this workspace</button>}
      </div>
    </section>
    <p className="devices-problem" role="status">{message}</p>
  </div>
}

function Briefing({ workspaceId, status, refresh, onOpen }: Pick<Props, 'workspaceId' | 'refresh' | 'onOpen'> & { status: AiStatus }) {
  const [state, setState] = useState<{ answer: Answer | null; quiet: boolean; problem: string; code: string; waiting: boolean }>({ answer: null, quiet: false, problem: '', code: '', waiting: true })
  const asked = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const load = useCallback(async () => {
    const turn = ++asked.current
    setState({ answer: null, quiet: false, problem: '', code: '', waiting: true })
    const reply = await askBriefing(workspaceId, () => asked.current === turn)
    if (asked.current !== turn) return
    setState({ answer: reply.ok && 'answer' in reply.data ? reply.data : null, quiet: reply.ok && 'quiet' in reply.data, problem: reply.ok ? '' : reply.message, code: reply.ok ? '' : reply.code, waiting: false })
    await refresh()
  }, [workspaceId, refresh])
  useEffect(() => {
    heading.current?.focus()
    const first = setTimeout(() => void load())
    return () => { clearTimeout(first); asked.current += 1 }
  }, [load])
  return <div className="devices">
    <header className="devices-heading"><div><h1 ref={heading} tabIndex={-1}>Your briefing</h1><p>{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</p></div></header>
    <div className="ai-two">
      <section className="devices-panel" aria-label="Briefing" aria-live="polite" aria-busy={state.waiting}>
        {state.waiting && <p className="devices-empty">Writing your briefing. This can take up to a minute.</p>}
        {state.quiet && <div className="ai-answer"><p className="ai-lead">Nothing recorded needs your attention right now.</p><p>There are no open findings from the last week, no website outages in the last day and no app keys about to expire. Veycord only sees what is connected to it.</p></div>}
        {state.problem && <div className="ai-problem"><p>{state.problem}</p>{state.code !== 'AI_LIMIT' && <button type="button" className="devices-button" onClick={() => { heading.current?.focus(); void load() }}>Try again</button>}</div>}
        {state.answer && <><AiAnswer value={state.answer}/><p className="ai-limit">AI wrote this and it can be wrong. Veycord rules chose what is in it.</p></>}
      </section>
      <div className="ai-side">
        {state.answer && <section className="devices-panel" aria-labelledby="ai-items-title"><div className="devices-panel-head"><h2 id="ai-items-title">What it is based on</h2></div>
          <ol className="ai-evidence">{state.answer.evidence.map(item => { const [place, label] = PLACES[item.item?.kind ?? 'finding']; return <li key={item.number}><span className="ai-ref">{item.number}</span><div><strong>{item.title}</strong>{item.detail && <p>{item.detail}</p>}<button type="button" className="devices-more" onClick={() => onOpen(place)}>{label}</button></div></li> })}</ol></section>}
        <p className="devices-muted">You have used {status.today.person} of {status.limits.person} answers today. <button type="button" className="devices-more" onClick={() => onOpen('firewall')}>See what was sent</button></p>
      </div>
    </div>
  </div>
}
