import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Bell } from 'lucide-react'
import { ago } from './devices'
import { addMonitor, availability, daysLeft, duration, isStale, lastThirtyDays, markRead, moment, removeMonitor, shortAddress, why, withScheme, type Alert, type Monitor, type Uptime } from './uptime'
import './devices.css'
import './uptime.css'

const SETUP = 'https://github.com/NathanMabasa/veycord-sentinel/blob/main/docs/UPTIME.md'

function status(monitor: Monitor, now: number): [string, string] {
  if (isStale(monitor, now)) return ['Not checked', 'is-warn']
  return { waiting: ['First check soon', 'is-new'], up: ['Up', 'is-ok'], failing: ['Checking again', 'is-warn'], down: ['Down', 'is-down'] }[monitor.state] as [string, string]
}

function Dialog({ title, action, danger, pending, problem, onSubmit, onClose, children }: { title: string; action: string; danger?: boolean; pending: boolean; problem: string; onSubmit: () => void; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const opener = document.activeElement, element = dialog.current
    element?.showModal()
    return () => { element?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus() }
  }, [])
  return <dialog ref={dialog} className="devices-dialog" aria-labelledby="uptime-dialog-title" onCancel={event => { event.preventDefault(); if (!pending) onClose() }}>
    <form onSubmit={(event: FormEvent) => { event.preventDefault(); onSubmit() }}>
      <h2 id="uptime-dialog-title">{title}</h2>
      {children}
      <p role="alert" className="devices-problem">{problem}</p>
      <footer><button type="button" className="devices-button" disabled={pending} onClick={onClose}>Cancel</button><button type="submit" className={`devices-button ${danger ? 'is-stop' : 'is-go'}`} disabled={pending}>{pending ? 'Working…' : action}</button></footer>
    </form>
  </dialog>
}

function AddWebsite({ workspaceId, onClose, onAdded }: { workspaceId: string; onClose: () => void; onAdded: () => void }) {
  const [address, setAddress] = useState('')
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState('')
  async function submit() {
    setPending(true); setProblem('')
    const reply = await addMonitor(workspaceId, withScheme(address))
    setPending(false)
    if (reply.ok) { onClose(); onAdded() } else setProblem(reply.message)
  }
  return <Dialog title="Add a website" action="Add website" pending={pending} problem={problem} onSubmit={() => void submit()} onClose={onClose}>
    <label htmlFor="uptime-address">Website address</label>
    <input id="uptime-address" className="uptime-address" autoFocus required maxLength={500} inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="https://example.com" value={address} onChange={event => setAddress(event.target.value)} aria-describedby="uptime-address-hint" />
    <p id="uptime-address-hint" className="devices-hint">It is visited every 5 minutes. Everyone in this workspace can see the address, so leave out passwords and private links.</p>
  </Dialog>
}

function RemoveWebsite({ monitor, workspaceId, onClose, onRemoved }: { monitor: Monitor; workspaceId: string; onClose: () => void; onRemoved: () => void }) {
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState('')
  async function submit() {
    setPending(true); setProblem('')
    const reply = await removeMonitor(workspaceId, monitor.id)
    setPending(false)
    if (reply.ok || reply.code === 'NOT_FOUND') { onClose(); onRemoved() } else setProblem(reply.message)
  }
  return <Dialog title={`Remove ${monitor.host}?`} action="Remove website" danger pending={pending} problem={problem} onSubmit={() => void submit()} onClose={onClose}>
    <p>Checks and alerts stop, and its history is deleted. This cannot be undone.</p>
  </Dialog>
}

function Down({ monitor, alerts, now }: { monitor: Monitor; alerts: Alert[]; now: number }) {
  const outage = monitor.outages.find(item => !item.endedAt)
  if (!outage) return null
  const alert = alerts.find(item => item.monitorId === monitor.id && item.kind === 'down' && item.outage?.startedAt === outage.startedAt)
  return <section className="uptime-down" aria-label={`${monitor.host} is down`}>
    <h2>{shortAddress(monitor)} is down</h2>
    <p>Not working since {moment(outage.startedAt, now)}, for {duration(outage.startedAt, now)}. Two checks in a row failed: {why(outage)}.{alert?.emailedAt ? ` Emailed ${alert.emailCount} ${alert.emailCount === 1 ? 'person' : 'people'} at ${moment(alert.emailedAt, now)}.` : ''}</p>
  </section>
}

function History({ monitor, now }: { monitor: Monitor; now: number }) {
  const days = lastThirtyDays(monitor, now), known = days.filter(day => day.checks).length, bad = days.filter(day => day.downChecks).length
  return <div className="uptime-bars" role="img" aria-label={`${known} of the last 30 days checked, ${bad} with an outage`}>
    {days.map(day => <span key={day.day} className={day.downChecks ? 'is-bad' : day.checks ? 'is-good' : undefined} title={`${day.day} (UTC): ${day.downChecks ? 'outage' : day.checks ? 'no outage' : 'not checked'}`} />)}
  </div>
}

function Website({ monitor, now, onRemove }: { monitor: Monitor; now: number; onRemove?: () => void }) {
  const [label, tone] = status(monitor, now)
  const left = monitor.certificateExpiresAt ? daysLeft(monitor.certificateExpiresAt, now) : null
  return <li className="uptime-site">
    <div className="uptime-site__name"><strong>{shortAddress(monitor)}</strong>
      <small>{monitor.lastCheckedAt ? `Checked ${ago(monitor.lastCheckedAt, now)}` : 'Not checked yet'}</small>
      {left !== null && left < 14 && <small className="uptime-warn">{left < 0 ? 'Certificate has ended' : left === 0 ? 'Certificate ends today' : `Certificate ends in ${left} ${left === 1 ? 'day' : 'days'}`}</small>}</div>
    <span className={`devices-status ${tone}`}>{label}</span>
    <History monitor={monitor} now={now} />
    <dl><div><dt>Uptime</dt><dd>{availability(monitor) ?? '–'}</dd></div><div><dt>Response</dt><dd>{monitor.lastMs === null ? '–' : `${monitor.lastMs} ms`}</dd></div></dl>
    {onRemove && <button type="button" className="devices-button is-small" aria-label={`Remove ${shortAddress(monitor)}`} onClick={onRemove}>Remove</button>}
  </li>
}

export default function UptimeView({ uptime, role, workspaceId }: { uptime: Uptime; role: 'admin' | 'analyst' | 'viewer'; workspaceId: string }) {
  const { data, problem, loadedAt, refresh } = uptime
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<Monitor | null>(null)
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer) }, [])
  useEffect(() => setNow(Date.now()), [loadedAt])
  const admin = role === 'admin', monitors = data?.monitors ?? []
  const past = monitors.flatMap(monitor => monitor.outages.filter(outage => outage.endedAt).map(outage => ({ monitor, outage }))).sort((a, b) => b.outage.startedAt.localeCompare(a.outage.startedAt)).slice(0, 8)
  const add = admin && data?.enabled && <button type="button" className="devices-button is-go" onClick={() => setAdding(true)}>Add a website</button>
  return <div className="devices uptime">
    <header className="devices-heading"><div><h1>Uptime</h1><p>Your websites, checked every 5 minutes. You hear about it when one stops working and again when it is back.</p></div>{add && monitors.length > 0 && <div className="devices-tools">{add}</div>}</header>
    <p className="devices-problem" role="status">{problem ? data ? `${problem} This list is from ${moment(new Date(loadedAt).toISOString(), now)}.` : problem : data ? '' : 'Loading websites…'}</p>
    {data && !data.enabled && <section className="devices-panel is-padded"><h2>Website checks are off</h2><p>{monitors.length ? 'The websites below are not being checked. ' : ''}The person who runs this installation can switch checks on. They run in a separate, locked-down program on the server.</p><div className="devices-tools"><a className="devices-button" href={SETUP} target="_blank" rel="noreferrer">Read the setup guide</a></div></section>}
    {data?.enabled && !monitors.length && <section className="devices-panel is-padded"><h2>No websites yet</h2><p>{admin ? 'Add the address of a website you run. The first check happens straight away.' : 'An administrator can add the websites you run.'}</p>{add && <div className="devices-tools">{add}</div>}</section>}
    {data?.enabled && monitors.filter(monitor => monitor.state === 'down').map(monitor => <Down key={monitor.id} monitor={monitor} alerts={data.alerts} now={now} />)}
    {monitors.length > 0 && <section className="devices-panel" aria-label="Websites"><ul className="uptime-list">{monitors.map(monitor => <Website key={monitor.id} monitor={monitor} now={now} onRemove={admin ? () => setRemoving(monitor) : undefined} />)}</ul>
      <div className="devices-panel-foot"><span>Bars show the last 30 days. Orange means an outage, dark means not checked.</span></div></section>}
    {past.length > 0 && <section className="devices-panel" aria-labelledby="uptime-past"><div className="devices-panel-head"><h2 id="uptime-past">Past outages</h2></div>
      <ul className="uptime-past">{past.map(({ monitor, outage }) => <li key={`${monitor.id}-${outage.startedAt}`}><time dateTime={outage.startedAt}>{moment(outage.startedAt, now)}</time><strong>{shortAddress(monitor)}</strong><span>{duration(outage.startedAt, Date.parse(outage.endedAt!))}</span><p>{why(outage)}</p></li>)}</ul></section>}
    {data?.enabled && monitors.length > 0 && <p className="devices-note">{data.emailAlerts ? 'Alerts appear under the bell and are emailed to this workspace’s administrators.' : 'Alerts appear under the bell. Email is not set up on this installation.'} Checks run from the same server as this app, so an outage of that server is not reported here.</p>}
    {adding && <AddWebsite workspaceId={workspaceId} onClose={() => setAdding(false)} onAdded={() => void refresh()} />}
    {removing && <RemoveWebsite monitor={removing} workspaceId={workspaceId} onClose={() => setRemoving(null)} onRemoved={() => void refresh()} />}
  </div>
}

function news(alert: Alert, now: number): [string, string] {
  if (alert.kind === 'certificate') return [`Certificate for ${alert.host} ends soon`, alert.certificateExpiresAt ? `Renew it before ${moment(alert.certificateExpiresAt, now)}.` : '']
  if (alert.kind === 'up') return [`${alert.host} is back up`, alert.outage?.endedAt ? `It was down for ${duration(alert.outage.startedAt, Date.parse(alert.outage.endedAt))}.` : '']
  return [`${alert.host} went down`, alert.outage ? `Two checks failed: ${why(alert.outage)}.` : '']
}

export function AlertBell({ uptime, workspaceId, onOpen }: { uptime: Uptime; workspaceId: string | null; onOpen: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null)
  const { data, refresh } = uptime
  // Kept while the list is open, so opening it does not wipe the marks that show what is new.
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  if (!data || !workspaceId || (!data.enabled && !data.alerts.length)) return null
  const now = Date.now(), alerts = data.alerts.slice(0, 6), count = data.unread > 9 ? '9+' : String(data.unread)
  function toggle() {
    if (open) { setOpen(false); return }
    setOpen(true); setFresh(new Set(data!.alerts.filter(alert => alert.unread).map(alert => alert.id)))
    if (data!.unread && data!.alerts[0]) void markRead(workspaceId!, data!.alerts[0].id).then(reply => { if (reply.ok) void refresh() })
  }
  return <div className="alert-bell" ref={root}>
    <button ref={button} type="button" className="alert-bell__button" aria-expanded={open} aria-controls="alert-bell-list" aria-label={data.unread ? `Alerts, ${data.unread} new` : 'Alerts'} onClick={toggle}><Bell size={18} aria-hidden="true" />{data.unread > 0 && <b aria-hidden="true">{count}</b>}</button>
    <span className="devices-visually-hidden" role="status">{data.unread > 0 ? `${data.unread} new ${data.unread === 1 ? 'alert' : 'alerts'}` : ''}</span>
    {open && <section id="alert-bell-list" className="alert-bell__list" aria-label="Alerts">
      {alerts.length ? <ul>{alerts.map(alert => { const [title, text] = news(alert, now); return <li key={alert.id} className={`is-${alert.kind}${fresh.has(alert.id) ? ' is-fresh' : ''}`}><strong>{title}{fresh.has(alert.id) && <span className="devices-visually-hidden"> (new)</span>}</strong><p>{text}</p><time dateTime={alert.createdAt}>{moment(alert.createdAt, now)}</time></li> })}</ul>
        : <p className="alert-bell__empty">No alerts yet. You will see one here when a website stops working.</p>}
      <button type="button" className="alert-bell__all" onClick={() => { setOpen(false); button.current?.focus(); onOpen() }}>Open Uptime</button>
    </section>}
  </div>
}
