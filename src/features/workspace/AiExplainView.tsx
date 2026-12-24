import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import AiAnswer from './AiAnswer'
import { askAbout, type AiAsk, type AiStyle, type Answer, type Subject } from './ai'
import { moment } from './uptime'

const FOLLOW_UPS: [AiAsk, string][] = [['explain', 'Explain this finding'], ['spread', 'Has this address tried other accounts?'], ['gaps', 'What does the evidence not show?'], ['report', 'Write this up for a report']]

export default function AiExplainView({ workspaceId, subject, onBack, onTurnOn, onAnswered }: { workspaceId: string; subject: Subject; onBack: () => void; onTurnOn: () => void; onAnswered: () => void }) {
  const [style, setStyle] = useState<AiStyle>('plain')
  const [ask, setAsk] = useState<AiAsk>('explain')
  const [state, setState] = useState<{ answer: Answer | null; problem: string; code: string; waiting: boolean }>({ answer: null, problem: '', code: '', waiting: true })
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLHeadingElement>(null)
  const current = useRef('')
  const answered = useRef(onAnswered)
  answered.current = onAnswered
  const load = useCallback(async (nextAsk: AiAsk, nextStyle: AiStyle, again = false) => {
    const key = `${subject.id} ${nextAsk} ${nextStyle}`
    if (current.current === key && !again) return
    current.current = key
    setAsk(nextAsk); setStyle(nextStyle)
    setState({ answer: null, problem: '', code: '', waiting: true })
    const reply = await askAbout(workspaceId, subject, nextAsk, nextStyle, () => current.current === key)
    if (current.current !== key) return
    setState(reply.ok ? { answer: reply.data, problem: '', code: '', waiting: false } : { answer: null, problem: reply.message, code: reply.code, waiting: false })
    answered.current()
  }, [workspaceId, subject])
  // The key is cleared on leaving, so a waiting question is dropped. StrictMode mounts twice in development.
  useEffect(() => {
    heading.current?.focus()
    const first = setTimeout(() => void load('explain', 'plain'))
    return () => { clearTimeout(first); current.current = '' }
  }, [load])
  // The pressed button disappears or is disabled, so the keyboard moves to the panel it changed.
  const press = (nextAsk: AiAsk, nextStyle: AiStyle, again = false) => { panel.current?.focus(); void load(nextAsk, nextStyle, again) }
  const now = Date.now()
  return <div className="devices">
    <button type="button" className="devices-back" onClick={onBack}><ArrowLeft size={14} aria-hidden="true"/> {subject.kind === 'case' ? 'Cases' : 'Findings'}</button>
    <header className="devices-heading"><div><h1 ref={heading} tabIndex={-1}>{subject.name}</h1><p>{subject.kind === 'case' ? 'A summary of this case and what is still open.' : subject.reason}</p></div></header>
    <div className="ai-two">
      <section className="devices-panel" aria-labelledby="ai-panel-title">
        <div className="ai-bar"><h2 id="ai-panel-title" ref={panel} tabIndex={-1}>Veycord AI</h2>
          <div className="ai-toggle" role="group" aria-label="Wording">{(['plain', 'technical'] as const).map(value => <button key={value} type="button" aria-pressed={style === value} disabled={state.waiting} onClick={() => press(ask, value)}>{value === 'plain' ? 'Plain' : 'Technical'}</button>)}</div></div>
        <div aria-live="polite" aria-busy={state.waiting}>
          {state.waiting && <p className="devices-empty">Reading the evidence. This can take up to a minute.</p>}
          {state.answer && <AiAnswer value={state.answer}/>}
          {state.problem && <div className="ai-problem"><p>{state.problem}</p>{state.code === 'AI_OFF' ? <button type="button" className="devices-button" onClick={onTurnOn}>Open Veycord AI</button> : state.code !== 'AI_LIMIT' && state.code !== 'AI_NOT_CONNECTED' && <button type="button" className="devices-button" onClick={() => press(ask, style, true)}>Try again</button>}</div>}
        </div>
        {subject.kind === 'finding' && <div className="ai-ask">{FOLLOW_UPS.filter(([key]) => key !== ask).map(([key, label]) => <button key={key} type="button" disabled={state.waiting} onClick={() => press(key, style)}>{label}</button>)}</div>}
        <p className="ai-limit">AI wrote this and it can be wrong.{subject.kind === 'finding' && <> The {subject.severity} rating{/^T\d{4}/.test(subject.techniqueId) && ` and technique ${subject.techniqueId}`} come from a Veycord rule, and AI cannot change them.</>}</p>
      </section>
      <section className="devices-panel" aria-labelledby="ai-evidence-title">
        <div className="devices-panel-head"><h2 id="ai-evidence-title">Evidence</h2></div>
        {state.answer ? <ol className="ai-evidence">{state.answer.evidence.map(item => <li key={item.number}><span className="ai-ref">{item.number}</span><div><strong>{item.title}</strong>{item.detail && <p>{item.detail}</p>}</div>{item.at && <time dateTime={item.at}>{moment(item.at, now)}</time>}</li>)}</ol>
          : <p className="devices-empty">The records behind the answer appear here.</p>}
      </section>
    </div>
  </div>
}
