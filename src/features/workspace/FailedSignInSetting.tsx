import { useEffect, useState } from 'react'
import { scope, send } from './devices'

const PATH = '/api/workspace/v1/detection-settings'
const CHOICES = [5, 10, 15, 25]

export default function FailedSignInSetting({ workspaceId }: { workspaceId: string }) {
  const [saved, setSaved] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => { void send<{ failedSignInThreshold: number }>(PATH, { headers: scope(workspaceId) }, 'This setting could not be loaded.').then(reply => { if (reply.ok) setSaved(reply.data.failedSignInThreshold); else setMessage(reply.message) }) }, [workspaceId])
  async function change(value: number) {
    setPending(true); setMessage('')
    const reply = await send(PATH, { method: 'PATCH', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify({ failedSignInThreshold: value }) }, 'This setting could not be saved.')
    if (reply.ok) setSaved(value)
    setMessage(reply.ok ? 'Saved.' : reply.message); setPending(false)
  }
  return <section className="settings-card" aria-labelledby="settings-detection-title">
    <header><h2 id="settings-detection-title">Findings</h2><p>Applies to everyone in this workspace.</p></header>
    <div className="settings-row"><div><label htmlFor="settings-threshold">Failed sign-ins before a finding</label><small>Counted for each app within five minutes. Raise it if a busy app reports ordinary mistakes.</small><small role="status">{message}</small></div>
      <select id="settings-threshold" value={saved ?? 5} disabled={saved === null || pending} onChange={event => void change(Number(event.target.value))}>
        {[...new Set([...CHOICES, ...(saved === null ? [] : [saved])])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{value}</option>)}</select></div>
  </section>
}
