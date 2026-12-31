import { useEffect, useState } from 'react'
import type { FindingStory, StoredFinding, StoryStep } from '../../../server/data-model'
import { scope, send, type Reply } from './devices'
import { readable } from './readable'
import ShortTime from './ShortTime'

const BY: Record<StoryStep['by'], string> = { both: 'Same account and visitor', person: 'Same account', visitor: 'Same visitor' }

/** What the same account or visitor did around a finding. Most apps do not send who did something, and then nothing is shown. */
export default function Story({ finding, workspaceId }: { finding: StoredFinding; workspaceId: string }) {
  const [reply, setReply] = useState<Reply<FindingStory> | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let wanted = true
    setReply(null)
    void send<FindingStory>(`/api/workspace/v1/findings/${finding.id}/story`, { headers: scope(workspaceId) }, 'The story could not be loaded.').then(answer => { if (wanted) setReply(readable(answer)) })
    return () => { wanted = false }
  }, [finding.id, workspaceId, attempt])
  if (!reply) return null
  if (!reply.ok) return <><h3>The story</h3><p role="status">{reply.message} <button type="button" className="wk-link" onClick={() => setAttempt(count => count + 1)}>Try again</button></p></>
  const { steps, more } = reply.data
  if (steps.length < 2) return null
  return <><h3>The story</h3>
    <p className="wk-panel__hint">Linked by who did it, within a day of this finding. Oldest first.</p>
    <ol className="wk-story">{steps.map((step, index) => <li key={index} className={step.trigger ? 'is-trigger' : undefined}>
      <span className="wk-story__time"><ShortTime value={step.first} seconds /></span>
      <span><strong>{step.what}</strong>{step.count > 1 && <b> {step.count.toLocaleString()} times</b>}
        <small>{BY[step.by]}{step.source !== finding.source && `, in ${step.source}`}{step.trigger && <em> This raised the finding.</em>}</small></span></li>)}</ol>
    {more && <p className="wk-panel__hint">There was more than fits here. Search Events to see all of it.</p>}
  </>
}
