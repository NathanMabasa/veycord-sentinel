import type { Answer } from './ai'

/** Everything here came from a model and is shown as plain text only. */
export default function AiAnswer({ value }: { value: Answer }) {
  const refs = (numbers: number[]) => numbers.map(number => <span className="ai-ref" key={number} aria-label={`evidence ${number}`}>{number}</span>)
  const { lead, what, why, next } = value.answer
  return <div className="ai-answer">
    <p className="ai-lead">{lead}</p>
    <h3>What happened</h3>{what.map((point, index) => <p key={index}>{point.text} {refs(point.evidence)}</p>)}
    {why.length > 0 && <><h3>Why it matters</h3>{why.map((point, index) => <p key={index}>{point.text} {refs(point.evidence)}</p>)}</>}
    {next.length > 0 && <><h3>What to do next</h3><ol>{next.map((step, index) => <li key={index}>{step}</li>)}</ol></>}
  </div>
}
