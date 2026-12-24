import { useEffect, useState } from 'react'
import { scope, send } from './devices'
import { readAlerts, saveEmailLevel, type EmailLevel } from './finding-alerts'

const PATH = '/api/workspace/v1/detection-settings'
const CHOICES = [5, 10, 15, 25]
const LEVELS: [EmailLevel, string][] = [['medium', 'Medium and above'], ['high', 'High only'], ['off', 'Off']]

function FindingEmails({ workspaceId }: { workspaceId: string }) {
  const [saved, setSaved] = useState<{ level: EmailLevel; emailAlerts: boolean } | null>(null)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => { void readAlerts(workspaceId).then(reply => { if (reply.ok) setSaved(reply.data); else setMessage(reply.message) }) }, [workspaceId])
  async function change(level: EmailLevel) {
    setPending(true); setMessage('')
    const reply = await saveEmailLevel(workspaceId, level)
    if (reply.ok) setSaved(current => current && { ...current, level })
    setMessage(reply.ok ? 'Saved.' : reply.message); setPending(false)
  }
  return <div className="settings-row"><div><label htmlFor="settings-emails">Email administrators about findings</label>
    <small>{saved && !saved.emailAlerts ? 'Email is not set up on this installation. Alerts still appear under the bell.' : 'Sent straight away, then not again for the same rule and app for six hours. At most 10 a day, and 6 for one app. Fewer for medium findings, to keep room for high ones.'}</small><small role="status">{message}</small></div>
    <select id="settings-emails" value={saved?.level ?? 'medium'} disabled={!saved?.emailAlerts || pending} onChange={event => void change(event.target.value as EmailLevel)}>
      {LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
}

export default function FindingSettings({ workspaceId }: { workspaceId: string }) {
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
    <FindingEmails workspaceId={workspaceId} />
  </section>
}
