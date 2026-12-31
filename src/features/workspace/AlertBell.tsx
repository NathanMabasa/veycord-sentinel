import { useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { visible } from './devices'
import { markFindingsRead, type FindingAlert, type FindingAlerts } from './finding-alerts'
import { duration, markRead, moment, why, type Alert, type Uptime } from './uptime'
import './devices.css'
import './uptime.css'

const PLAIN: Record<string, string> = {
  'VC-STORAGE-FULL': 'Some events were refused and not checked. An administrator can see the space in Operations.',
  'VC-STORAGE-SHARE': 'It filled the 80% of the space that one app may use, so some of its events were refused and not checked.',
  'VC-STORAGE-LOW': 'The oldest failed sign-ins are removed first when the space runs out.',
}
const CONNECTION: Record<string, (app: string) => [string, string]> = {
  'VC-APP-QUIET': app => [`${app} went quiet`, 'It has sent nothing for longer than usual. Check that it is running and still connected.'],
  'VC-KEY-ENDING': app => [`The key for ${app} ends soon`, 'An administrator can replace it under Sources.'],
  'VC-KEY-ENDED': app => [`The key for ${app} has ended`, 'Its events are refused until an administrator replaces the key under Sources.'],
}
type Row = { id: string; kind: string; title: string; text: string; createdAt: string; unread: boolean; high?: boolean }

function website(alert: Alert, now: number): [string, string] {
  if (alert.kind === 'certificate') return [`Certificate for ${alert.host} ends soon`, alert.certificateExpiresAt ? `Renew it before ${moment(alert.certificateExpiresAt, now)}.` : '']
  if (alert.kind === 'up') return [`${alert.host} is back up`, alert.outage?.endedAt ? `It was down for ${duration(alert.outage.startedAt, Date.parse(alert.outage.endedAt))}.` : '']
  return [`${alert.host} went down`, alert.outage ? `Two checks failed: ${why(alert.outage)}.` : '']
}
const finding = (alert: FindingAlert): [string, string] => Object.hasOwn(PLAIN, alert.ruleId) ? [alert.name, PLAIN[alert.ruleId]] : Object.hasOwn(CONNECTION, alert.ruleId) ? CONNECTION[alert.ruleId](alert.source) : [`${alert.severity === 'high' ? 'High' : 'Medium'}: ${alert.name}`,
  `${visible(alert.source)}${alert.count > 1 ? `, ${alert.count.toLocaleString()} findings` : ''}.${alert.emailedAt ? ` Emailed to ${alert.emailCount} ${alert.emailCount === 1 ? 'administrator' : 'administrators'}.` : ''}`]

export default function AlertBell({ uptime, findings, workspaceId, onFindings, onUptime }: { uptime: Uptime; findings: FindingAlerts; workspaceId: string | null; onFindings: () => void; onUptime: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null)
  // Kept while the list is open, so opening it does not wipe the marks that show what is new.
  const [fresh, setFresh] = useState<Map<string, Row>>(new Map())
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  const sites = uptime.data && (uptime.data.enabled || uptime.data.alerts.length) ? uptime.data : null
  if (!workspaceId || (!sites && !findings.data)) return null
  const now = Date.now(), unread = (sites?.unread ?? 0) + (findings.data?.unread ?? 0)
  // New high ones come first and everything new is listed, because opening the list marks all of it as read.
  const first = (row: Row) => Number(isNew(row) && row.high === true)
  const isNew = (row: Row) => row.unread || fresh.has(row.id)
  const current: Row[] = [
    ...(findings.data?.alerts ?? []).map(alert => { const [title, text] = finding(alert); return { id: alert.id, kind: 'finding', title, text, createdAt: alert.lastSeenAt, unread: alert.unread, high: alert.severity === 'high' } }),
    ...(sites?.alerts ?? []).map(alert => { const [title, text] = website(alert, now); return { id: alert.id, kind: alert.kind, title, text, createdAt: alert.createdAt, unread: alert.unread } }),
  ]
  // Reading them all changes which ones the server sends first, so what was new is kept while the list is open.
  const listed = new Set(current.map(row => row.id))
  const rows = [...current, ...(open ? [...fresh.values()].filter(row => !listed.has(row.id)) : [])].sort((a, b) => first(b) - first(a) || b.createdAt.localeCompare(a.createdAt))
  function toggle() {
    if (open) { setOpen(false); return }
    setOpen(true); setFresh(new Map(rows.filter(row => row.unread).map(row => [row.id, row])))
    if (findings.data?.unread) void markFindingsRead(workspaceId!, findings.data.alerts.map(alert => alert.lastSeenAt).sort().at(-1)!).then(reply => { if (reply.ok) void findings.refresh() })
    if (sites?.unread) void markRead(workspaceId!, sites.alerts[0].id).then(reply => { if (reply.ok) void uptime.refresh() })
  }
  const leave = (go: () => void) => { setOpen(false); button.current?.focus(); go() }
  return <div className="alert-bell" ref={root}>
    <button ref={button} type="button" className="alert-bell__button" aria-expanded={open} aria-controls="alert-bell-list" aria-label={unread ? `Alerts, ${unread} new` : 'Alerts'} onClick={toggle}><Bell size={18} aria-hidden="true" />{unread > 0 && <b aria-hidden="true">{unread > 9 ? '9+' : unread}</b>}</button>
    <span className="devices-visually-hidden" role="status">{unread > 0 ? `${unread} new ${unread === 1 ? 'alert' : 'alerts'}` : ''}</span>
    {open && <section id="alert-bell-list" className="alert-bell__list" aria-label="Alerts">
      {rows.length ? <ul>{rows.filter((row, index) => index < 6 || isNew(row)).map(row => <li key={row.id} className={`is-${row.kind}${fresh.has(row.id) ? ' is-fresh' : ''}`}><strong>{row.title}{fresh.has(row.id) && <span className="devices-visually-hidden"> (new)</span>}</strong><p>{row.text}</p><time dateTime={row.createdAt}>{moment(row.createdAt, now)}</time></li>)}</ul>
        : <p className="alert-bell__empty">No alerts yet. You will see one here when a finding needs a look, or an app or website stops working.</p>}
      <button type="button" className="alert-bell__all" onClick={() => leave(onFindings)}>Open Findings</button>
      {sites && <button type="button" className="alert-bell__all" onClick={() => leave(onUptime)}>Open Uptime</button>}
    </section>}
  </div>
}
