import { useEffect, useState } from 'react'
import { scope, send } from './devices'
import { readAlerts, saveEmailLevel, saveWeekly, type EmailLevel } from './finding-alerts'

const PATH = '/api/workspace/v1/detection-settings'
const CHOICES = [5, 10, 15, 25]
const LEVELS: [EmailLevel, string][] = [['medium', 'Medium and above'], ['high', 'High only'], ['off', 'Off']]

function FindingEmails({ workspaceId }: { workspaceId: string }) {
  const [saved, setSaved] = useState<{ level: EmailLevel; weekly: boolean; emailAlerts: boolean } | null>(null)
  const [message, setMessage] = useState('')
  const [weeklyMessage, setWeeklyMessage] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => { void readAlerts(workspaceId).then(reply => { if (reply.ok) setSaved(reply.data); else setMessage(reply.message) }) }, [workspaceId])
  async function change(level: EmailLevel) {
    setPending(true); setMessage('')
    const reply = await saveEmailLevel(workspaceId, level)
    if (reply.ok) setSaved(current => current && { ...current, level })
    setMessage(reply.ok ? 'Saved.' : reply.message); setPending(false)
  }
  async function changeWeekly() {
    if (!saved) return
    const weekly = !saved.weekly
    setPending(true); setWeeklyMessage('')
    const reply = await saveWeekly(workspaceId, weekly)
    if (reply.ok) setSaved(current => current && { ...current, weekly })
    setWeeklyMessage(reply.ok ? 'Saved.' : reply.message); setPending(false)
  }
  return <><div className="settings-row"><div><label htmlFor="settings-emails">Email administrators about findings and apps that stop</label>
    <small>{saved && !saved.emailAlerts ? 'Email is not set up on this installation. Alerts still appear under the bell.' : 'At most 10 a day, fewer for one app. Repeats wait six hours.'}</small><small role="status">{message}</small></div>
    <select id="settings-emails" value={saved?.level ?? 'medium'} disabled={!saved?.emailAlerts || pending} onChange={event => void change(event.target.value as EmailLevel)}>
      {LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
    <div className="settings-row"><div><span id="settings-weekly-label">Weekly summary for administrators</span>
      <small>By email on Monday morning: what was found, which apps stopped and the space you use.</small><small role="status">{weeklyMessage}</small></div>
      <button type="button" role="switch" className="settings-switch" aria-checked={Boolean(saved?.emailAlerts && saved.weekly)} aria-labelledby="settings-weekly-label" disabled={!saved?.emailAlerts || pending} onClick={() => void changeWeekly()}><span /></button></div></>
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
    <header><h2 id="settings-detection-title">Findings</h2><p>For everyone in this workspace.</p></header>
    <div className="settings-row"><div><label htmlFor="settings-threshold">Failed sign-ins before a finding</label><small>Per app, within five minutes.</small><small role="status">{message}</small></div>
      <select id="settings-threshold" value={saved ?? 5} disabled={saved === null || pending} onChange={event => void change(Number(event.target.value))}>
        {[...new Set([...CHOICES, ...(saved === null ? [] : [saved])])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{value}</option>)}</select></div>
    <FindingEmails workspaceId={workspaceId} />
  </section>
}
