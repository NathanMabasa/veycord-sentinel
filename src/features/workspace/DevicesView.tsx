import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ago, changeDevices, confirmAuthenticator, nameTaken, needsAttention, readDevices, recordCount, visible, type Device, type DeviceList, type ProgramStart, type Reply } from './devices'
import './devices.css'

type Role = 'admin' | 'analyst' | 'viewer'
type Screen = { name: 'list'; returned?: boolean } | { name: 'add' } | { name: 'device'; id: string }
type Change = { path: string; title: string; text: string; label: string; facts?: [string, string][]; warning?: string; danger?: boolean; done: (data: unknown) => void }
type StartChange = (change: Change) => void

const DOCS = 'https://github.com/NathanMabasa/veycord-sentinel/blob/main/docs/ENDPOINTS.md'
const SETTINGS_FILES = 'https://github.com/NathanMabasa/veycord-sentinel/tree/main/infra/endpoint'
const LABELS: Record<Device['condition'], [string, string]> = {
  waiting: ['Waiting', 'is-new'], starting: ['Starting', 'is-new'], reporting: ['Reporting', 'is-ok'], no_records: ['No records', 'is-warn'], quiet: ['Quiet', 'is-warn'], revoked: ['Revoked', 'is-gone'],
}
const dateTime = (value: string | null) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Not yet'
const system = (device: Device) => visible(device.osVersion) || { macos: 'macOS', windows: 'Windows', linux: 'Linux' }[device.platform]

function Status({ device }: { device: Device }) {
  const [label, tone] = LABELS[device.condition]
  return <span className={`devices-status ${tone}`}>{label}</span>
}

function Heading({ title, lead, actions, onBack, focus = Boolean(onBack) }: { title: string; lead: ReactNode; actions?: ReactNode; onBack?: () => void; focus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (focus) { heading.current?.focus(); window.scrollTo({ top: 0, behavior: 'instant' }) } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    {onBack && <button type="button" className="devices-back" onClick={onBack}>All devices</button>}
    <header className="devices-heading"><div><h1 ref={heading} tabIndex={-1}>{title}</h1><p>{lead}</p></div>{actions && <div className="devices-tools">{actions}</div>}</header>
  </>
}

/** Asks for a yes, an authenticator code, or both, and stays open until the server has answered. */
function ChangeDialog({ change, workspaceId, askCode, onClose }: { change: Change; workspaceId: string; askCode: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [needsCode, setNeedsCode] = useState(askCode)
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    const opener = document.activeElement
    const element = dialog.current
    element?.showModal()
    // React has already removed the dialog here, so the browser cannot return focus by itself.
    return () => { element?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus() }
  }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    setPending(true); setProblem('')
    const refused = needsCode ? await confirmAuthenticator(code) : null
    if (refused) { setProblem(refused); setCode(''); setPending(false); return }
    const reply = await changeDevices(workspaceId, change.path)
    setPending(false); setCode('')
    if (reply.ok) { onClose(); change.done(reply.data) }
    else if (reply.code === 'FRESH_MFA_REQUIRED' && !needsCode) setNeedsCode(true)
    else setProblem(reply.message)
  }
  return <dialog ref={dialog} className="devices-dialog" aria-labelledby="devices-dialog-title" onCancel={event => { event.preventDefault(); if (!pending) onClose() }}
    onClose={event => { if (event.currentTarget.open) return; if (pending) event.currentTarget.showModal(); else onClose() }}>
    <form onSubmit={submit}>
      <h2 id="devices-dialog-title">{change.title}</h2>
      <p>{change.text}</p>
      {change.facts && <dl>{change.facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
      {change.warning && <p className="devices-problem">{change.warning}</p>}
      {needsCode && <><label htmlFor="devices-code">Current authenticator code</label>
        <input id="devices-code" autoFocus value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required aria-describedby="devices-code-hint" />
        <p id="devices-code-hint" className="devices-hint">Changing devices needs a code from the last 5 minutes.</p></>}
      <p role="alert" className="devices-problem">{problem}</p>
      <footer><button type="button" className="devices-button" disabled={pending} onClick={onClose}>Cancel</button><button type="submit" className={`devices-button ${change.danger ? 'is-stop' : 'is-go'}`} disabled={pending || (needsCode && code.length !== 6)}>{pending ? 'Working…' : change.label}</button></footer>
    </form>
  </dialog>
}

function Command({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const full = visible(text), long = full.length > 240
  const shown = open || !long ? full : `${full.slice(0, 240)}…`
  return <>{shown.split('[redacted]').map((part, index) => <span key={index}>{index > 0 && <span className="devices-mask">[hidden]</span>}{part}</span>)}
    {long && <button type="button" className="devices-more" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Show less' : 'Show all'}</button>}</>
}

function Activity({ device, workspaceId }: { device: Device; workspaceId: string }) {
  const [hours, setHours] = useState(24)
  const [rows, setRows] = useState<ProgramStart[] | null>(null)
  const [page, setPage] = useState<{ nextCursor: string | null; from: string; to: string } | null>(null)
  const [pending, setPending] = useState(true)
  const [problem, setProblem] = useState('')
  const latest = useRef(0)
  const load = useCallback(async (older: typeof page) => {
    const request = ++latest.current
    setPending(true); setProblem('')
    const to = older?.to ?? new Date().toISOString()
    const query = new URLSearchParams({ from: older?.from ?? new Date(Date.parse(to) - hours * 3_600_000).toISOString(), to, limit: '50', ...(older?.nextCursor ? { cursor: older.nextCursor } : {}) })
    const reply = await readDevices<ProgramStart[]>(workspaceId, `/${device.id}/processes?${query}`)
    if (request !== latest.current) return
    setPending(false)
    if (!reply.ok) { setProblem(reply.message); return }
    setRows(current => older ? [...(current ?? []), ...reply.data] : reply.data)
    setPage(reply.page ?? null)
  }, [device.id, hours, workspaceId])
  const empty = rows?.length === 0
  useEffect(() => { if (empty) void load(null) }, [device.lastRecordAt]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(null); setPage(null); void load(null); return () => { latest.current++ } }, [load])
  return <section className="devices-panel" aria-labelledby="devices-activity">
    <div className="devices-panel-head"><h2 id="devices-activity">Program activity</h2>
      <div className="devices-tools"><label className="devices-visually-hidden" htmlFor="devices-range">Time range</label>
        <select id="devices-range" value={hours} onChange={event => setHours(Number(event.target.value))}><option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option><option value={336}>Last 14 days</option></select>
        <button type="button" className="devices-button is-small" disabled={pending} onClick={() => void load(null)}>Refresh</button></div></div>
    {rows && rows.length > 0 && <table className="devices-table is-activity"><thead><tr><th scope="col">Started</th><th scope="col">Program</th><th scope="col">Command</th><th scope="col">User</th></tr></thead>
      <tbody>{rows.map(row => { const path = visible(row.path); return <tr key={row.id}>
        <td className="devices-mono"><time dateTime={row.startedAt} title={dateTime(row.startedAt)}>{new Intl.DateTimeFormat(undefined, hours === 24 ? { timeStyle: 'medium' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(row.startedAt))}</time></td>
        <td><strong>{path.split('/').pop() || path}</strong><small>{path}</small></td>
        <td className="devices-mono"><Command text={row.commandLine} /></td>
        <td className="devices-muted">{row.userName ? visible(row.userName) : 'Unknown'}</td></tr> })}</tbody></table>}
    {rows?.length === 0 && <p className="devices-empty">No records in this period. An empty list does not mean the computer is safe.</p>}
    <p className="devices-problem is-inset" role="status">{problem || (pending && !rows ? 'Loading program activity…' : '')}</p>
    {rows && rows.length > 0 && <div className="devices-panel-foot"><span>Newest first. Times are local.</span>{page?.nextCursor && <button type="button" className="devices-button is-small" disabled={pending} onClick={() => void load(page)}>Show older</button>}</div>}
  </section>
}

function Cause({ device }: { device: Device }) {
  const blocked = device.cause === 'full_disk_access'
  if (device.cause === 'daily_limit') return <section className="devices-cause" aria-labelledby="devices-cause-title">
    <h2 id="devices-cause-title">The daily limit was reached</h2>
    <p>This device, or this workspace, used its storage for today, so newer records were discarded. Recording restarts at midnight UTC. If this is unusual for this computer, look at what it has been running.</p>
  </section>
  return <section className="devices-cause" aria-labelledby="devices-cause-title">
    <h2 id="devices-cause-title">{blocked ? 'macOS is blocking osquery' : 'No program records are arriving'}</h2>
    <p>{blocked ? 'The device reported that osquery does not have Full Disk Access. Until that changes, Veycord cannot see any program activity on this Mac.'
      : device.platform === 'macos' ? 'The device is connected but has sent no program records for a while, and it did not say why. Check Full Disk Access first.' : 'The device is connected but has sent no program records for a while. There is no tested setup for this system yet.'}</p>
    {device.platform === 'macos' && <ol><li>On the Mac, open System Settings, then Privacy &amp; Security, then Full Disk Access.</li><li>Switch on osquery. If it is not listed, add osquery from /opt/osquery/lib.</li><li>Restart the Mac. This page updates when the first record arrives.</li></ol>}
  </section>
}

function DeviceDetail({ device, role, workspaceId, now, onBack, onRevoke, onApprove, notice }: { device: Device; role: Role; workspaceId: string; now: number; onBack: () => void; onRevoke: () => void; onApprove: () => void; notice: ReactNode }) {
  const lead = { waiting: 'Waiting for approval', starting: 'Approved, waiting for the first record', reporting: 'Reporting', no_records: device.cause === 'daily_limit' ? 'Connected, but records are being discarded' : 'Connected, but sending no records', quiet: 'Quiet', revoked: 'Revoked' }[device.condition]
  const facts: [string, ReactNode][] = [
    ['Last contact', ago(device.lastSeenAt, now)], ['Last record', ago(device.lastRecordAt, now)], ['Records, 24 h', recordCount(device)], ['Dropped, all time', device.droppedEvents.toLocaleString()],
    [device.revokedAt ? 'Revoked' : 'Approved', dateTime(device.revokedAt ?? device.approvedAt)], ['System', system(device)], ['osquery', visible(device.agentVersion) || 'Unknown'], ['Device ID', <span className="devices-mono">{device.id.slice(0, 8)}</span>],
  ]
  return <>
    <Heading title={visible(device.hostName)} lead={<span className={`devices-status ${LABELS[device.condition][1]}`}>{lead}</span>} onBack={onBack}
      actions={role === 'admin' && device.condition !== 'revoked' && <>{device.condition === 'waiting' && <button type="button" className="devices-button is-go" onClick={onApprove}>Approve</button>}<button type="button" className="devices-button is-stop" onClick={onRevoke}>{device.condition === 'waiting' ? 'Refuse' : 'Revoke device'}</button></>} />
    {notice}
    {device.condition === 'no_records' && <Cause device={device} />}
    <section className="devices-panel" aria-label="Device facts"><dl className="devices-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></section>
    {device.condition !== 'waiting' && (role === 'viewer' ? <section className="devices-panel is-padded"><h2>Program activity</h2><p>Commands can contain personal details, so only analysts and administrators can read them.</p></section> : <Activity device={device} workspaceId={workspaceId} />)}
    <p className="devices-note">Starting a program is not a sign of an attack on its own. Veycord does not raise findings from device activity yet.</p>
  </>
}

function AddDevice({ devices, now, onBack, onOpen, startChange, approve, notice }: { devices: Device[]; now: number; onBack: () => void; onOpen: (id: string) => void; startChange: StartChange; approve: (device: Device) => void; notice: ReactNode }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string; known: Set<string> } | null>(null)
  const [copied, setCopied] = useState('')
  const minutes = code ? Math.ceil((Date.parse(code.expiresAt) - now) / 60_000) : 0
  const joined = code ? devices.filter(device => !code.known.has(device.id)) : []
  const create = () => startChange({ path: '/enrolments', title: 'Create a code', text: 'Confirm that it is you before adding a device.', label: 'Create code', done: data => { setCopied(''); setCode({ ...(data as { code: string; expiresAt: string }), known: new Set(devices.map(device => device.id)) }) } })
  async function copy() {
    try { await navigator.clipboard.writeText(code!.code); setCopied('Copied') } catch { setCopied('Copying is blocked by this browser. Select the code and copy it.') }
  }
  return <>
    <Heading title="Add a device" lead="You need administrator access to the Mac and about ten minutes." onBack={onBack} />
    {notice}
    <div className="devices-add"><ol className="devices-panel devices-steps">
      <li><h2>Install osquery on the Mac</h2><p>Use the signed installer from osquery.io, then add the two Veycord settings files. The setup guide says where each one goes.</p><div className="devices-tools"><a className="devices-button is-small" href="https://osquery.io/downloads/official" target="_blank" rel="noreferrer">Open osquery.io</a><a className="devices-button is-small" href={SETTINGS_FILES} target="_blank" rel="noreferrer">Get the settings files</a><a className="devices-button is-small" href={`${DOCS}#macos-device`} target="_blank" rel="noreferrer">Setup guide</a></div></li>
      <li><h2>Allow Full Disk Access</h2><p>In System Settings, open Privacy &amp; Security, then Full Disk Access, and switch on osquery. Without it the Mac connects but records nothing.</p></li>
      <li><h2>Use a one-time code on the Mac</h2>
        {!code ? <><p>The code works once and lasts an hour, so create it when the Mac is ready.</p><div className="devices-tools"><button type="button" className="devices-button is-go" onClick={create}>Create code</button></div></>
          : minutes <= 0 ? <><p>That code has expired.</p><div className="devices-tools"><button type="button" className="devices-button" onClick={create}>Create another code</button></div></>
          : <><p>It works once and stops working in {minutes} {minutes === 1 ? 'minute' : 'minutes'}. We cannot show it again after you leave this page.</p><div className="devices-code"><code>{code.code}</code><button type="button" autoFocus className="devices-button is-small" onClick={() => void copy()}>Copy code</button></div><p role="status">{copied}</p></>}</li>
      <li><h2>Approve it here</h2><div role="status">{!joined.length ? <p>{code ? 'Waiting for the Mac to connect. When it does, its name appears here and you approve it.' : 'When the Mac connects, its name appears here and you approve it.'}</p>
        : joined.map(device => <div className="devices-joined" key={device.id}><p><strong>{visible(device.hostName)}</strong> {device.condition === 'waiting' ? `connected ${ago(device.enrolledAt, now)}, ${system(device)}` : 'is approved.'}</p>{device.condition === 'waiting' ? <button type="button" className="devices-button is-go" onClick={() => approve(device)}>Approve</button> : <button type="button" className="devices-button" onClick={() => onOpen(device.id)}>Open device</button>}</div>)}</div></li>
    </ol>
    <div><section className="devices-panel is-padded"><h2>What Veycord will see</h2><ul className="devices-points"><li><b>Recorded:</b> the program, its command line, who ran it and when.</li><li><b>Never recorded:</b> file contents, screens, typing or environment variables.</li><li><b>Kept for</b> 14 days. Common passwords and keys in commands are hidden first, but not every one can be recognised.</li><li>Tell the person who uses this Mac before you add it.</li></ul></section><p className="devices-note">Windows and Linux are not ready yet. We will add them once they are tested.</p></div></div>
  </>
}

function SwitchedOff() {
  return <><section className="devices-panel is-padded"><h2>Device collection is switched off</h2><p>The person who runs this Veycord server needs to switch it on first. It runs as a separate service with its own web address, so a break-in there cannot read your workspace.</p><div className="devices-tools"><a className="devices-button" href={DOCS} target="_blank" rel="noreferrer">Read the setup guide</a></div></section>
    <section className="devices-panel is-padded"><h2>What to expect</h2><ul className="devices-points"><li><b>You approve every device.</b> A new computer stores nothing until an administrator accepts it.</li><li><b>Veycord only listens.</b> It has no way to run commands on a device.</li><li><b>macOS first.</b> Windows and Linux are not ready yet.</li></ul></section></>
}

export default function DevicesView({ list, refresh, role, workspaceId }: { list: DeviceList; refresh: () => Promise<void>; role: Role; workspaceId: string }) {
  const [screen, setScreen] = useState<Screen>({ name: 'list' })
  const [dialog, setDialog] = useState<{ change: Change; askCode: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(timer) }, [])
  const { devices } = list
  const clock = Math.max(now, list.loadedAt)
  const admin = role === 'admin'
  const open = (next: Screen) => { setProblem(''); setScreen(next) }

  // Creating a code skips the dialog while the last authenticator check is still fresh.
  const startChange: StartChange = async change => {
    if (busy) return
    setBusy(true); setProblem('')
    const reply: Reply<unknown> = await changeDevices(workspaceId, change.path)
    setBusy(false)
    if (reply.ok) change.done(reply.data)
    else if (reply.code === 'FRESH_MFA_REQUIRED') setDialog({ change, askCode: true })
    else setProblem(reply.message)
  }
  // The button that was used disappears with the change, so keyboard focus needs somewhere to go.
  const changed = () => void refresh().then(() => document.querySelector<HTMLElement>('.devices h1')?.focus())
  const details = (device: Device): Pick<Change, 'facts' | 'warning'> => ({
    facts: [['System', system(device)], ['Joined', ago(device.enrolledAt, clock)], ['Device ID', device.id.slice(0, 8)]],
    warning: nameTaken(device, devices) ? 'Another device already uses this name. Be sure which one this is.' : undefined,
  })
  // Always asks first: the name is the device's own claim, and the list can move while someone is pointing at it.
  const approve = (device: Device) => setDialog({ askCode: false, change: { path: `/${device.id}/approve`, title: `Approve ${visible(device.hostName)}?`, text: 'Approve only a computer you were expecting. Veycord then stores which programs run on it.', label: 'Approve', ...details(device), done: changed } })
  const revoke = (device: Device) => {
    const waiting = device.condition === 'waiting'
    setDialog({ askCode: false, change: { path: `/${device.id}/revoke`, danger: true, ...details(device), title: `${waiting ? 'Refuse' : 'Revoke'} ${visible(device.hostName)}?`, label: waiting ? 'Refuse' : 'Revoke device', text: waiting ? 'It cannot send anything. To add it later, it needs a new code.' : 'Veycord stops accepting its records at once. Records already stored stay until they are 14 days old. To add it back, it needs a new code.', done: changed } })
  }

  const message = problem || (list.problem && list.state === 'ready' ? `${list.problem} Showing the list from ${ago(new Date(list.loadedAt).toISOString(), clock)}.` : '')
  const notice = <p className="devices-problem" role="alert">{message}</p>
  const attention = devices.filter(needsAttention), others = devices.filter(device => !needsAttention(device))
  const selected = screen.name === 'device' ? devices.find(device => device.id === screen.id) : undefined
  const sentence = (device: Device) => device.condition === 'waiting' ? `Joined ${ago(device.enrolledAt, clock)}. ${nameTaken(device, devices) ? 'Another device already uses this name, so be sure which one this is.' : 'Check that you recognise it.'} Nothing is stored until ${admin ? 'you approve' : 'an administrator approves it'}.`
    : device.condition === 'quiet' ? (device.lastSeenAt && !(device.approvedAt && device.lastSeenAt < device.approvedAt) ? `Last heard from ${ago(device.lastSeenAt, clock)}. Laptops go quiet when they sleep or lose their connection.` : 'It has not connected since it was approved.')
    : device.cause === 'daily_limit' ? 'It reached the daily limit, so newer records are being discarded.'
    : device.cause ? `Connected ${ago(device.lastSeenAt, clock)}, but macOS is blocking osquery. It needs Full Disk Access.` : `Connected ${ago(device.lastSeenAt, clock)}, but ${device.lastRecordAt ? `the last record came ${ago(device.lastRecordAt, clock)}` : 'no records have arrived'}.`

  return <div className="devices" aria-busy={busy}>
    {selected ? <DeviceDetail key={selected.id} device={selected} role={role} workspaceId={workspaceId} now={clock} notice={notice} onBack={() => open({ name: 'list', returned: true })} onApprove={() => approve(selected)} onRevoke={() => revoke(selected)} />
      : screen.name === 'add' ? <AddDevice devices={devices} now={clock} notice={notice} onBack={() => open({ name: 'list', returned: true })} onOpen={id => open({ name: 'device', id })} startChange={startChange} approve={approve} />
      : <><Heading title="Devices" focus={screen.name === 'list' && screen.returned === true} lead={devices.length ? `Computers that record which programs start. ${attention.length ? `${attention.length} of ${devices.length} ${attention.length === 1 ? 'needs' : 'need'} ${admin ? 'you' : 'an administrator'}.` : 'None need attention right now.'}` : 'Record which programs start on your computers, and look back when something seems wrong.'}
          actions={admin && list.enabled && <button type="button" className="devices-button is-go" onClick={() => open({ name: 'add' })}>Add a device</button>} />
        {notice}
        {list.state === 'loading' && <p role="status" className="devices-note">Loading devices…</p>}
        {list.state === 'failed' && <section className="devices-panel is-padded" role="alert"><h2>Devices could not be loaded</h2><p>{list.problem}</p><div className="devices-tools"><button type="button" className="devices-button" onClick={() => void refresh()}>Try again</button></div></section>}
        {list.state === 'ready' && !list.enabled && (devices.length ? <section className="devices-cause"><h2>Device collection is switched off</h2><p>New devices cannot be added. You can still read past activity and revoke devices. To stop devices that are already approved, revoke them or stop the receiver on the server.</p></section> : <SwitchedOff />)}
        {list.state === 'ready' && list.enabled && !devices.length && <section className="devices-panel is-padded"><h2>No devices yet</h2><p>{admin ? 'Add a Mac to start recording which programs run on it.' : 'An administrator can add the first one.'}</p></section>}
        {attention.length > 0 && <section className="devices-panel" aria-labelledby="devices-attention"><div className="devices-panel-head"><h2 id="devices-attention">Needs attention</h2></div><ul className="devices-attention">{attention.map(device => { const name = visible(device.hostName); return <li key={device.id}><Status device={device} /><div><strong>{name}</strong><p>{sentence(device)}</p></div><div className="devices-tools">
          {device.condition === 'waiting' && admin ? <><button type="button" className="devices-button is-small" aria-label={`Approve ${name}`} onClick={() => approve(device)}>Approve</button><button type="button" className="devices-button is-small is-stop" aria-label={`Refuse ${name}`} onClick={() => revoke(device)}>Refuse</button></>
            : <button type="button" className="devices-button is-small" aria-label={`${device.condition === 'no_records' ? device.cause === 'daily_limit' ? 'Show why for' : 'Show the fix for' : 'Open'} ${name}`} onClick={() => open({ name: 'device', id: device.id })}>{device.condition === 'no_records' ? device.cause === 'daily_limit' ? 'Show why' : 'Show the fix' : 'Open'}</button>}</div></li> })}</ul></section>}
        {others.length > 0 && <section className="devices-panel" aria-labelledby="devices-others"><div className="devices-panel-head"><h2 id="devices-others">{attention.length ? 'Other devices' : 'All devices'}</h2><span>{others.length} of {devices.length}</span></div>
          <table className="devices-table"><thead><tr><th scope="col">Device</th><th scope="col">System</th><th scope="col">Status</th><th scope="col">Last record</th><th scope="col" className="is-number">Records, 24 h</th></tr></thead><tbody>{others.map(device => <tr key={device.id}><td><button type="button" className="devices-link" onClick={() => open({ name: 'device', id: device.id })}>{visible(device.hostName)}</button></td><td>{system(device)}</td><td><Status device={device} /></td><td className="devices-muted">{ago(device.lastRecordAt, clock)}</td><td className="is-number">{recordCount(device)}</td></tr>)}</tbody></table></section>}
        {devices.length > 0 && <p className="devices-note">A device reports about itself, so treat its records as evidence to check. Veycord cannot run anything on it.</p>}</>}
    {dialog && <ChangeDialog {...dialog} workspaceId={workspaceId} onClose={() => setDialog(null)} />}
  </div>
}
