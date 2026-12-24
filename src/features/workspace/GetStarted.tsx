import { Braces, Code2, Layers, Newspaper, Server, type LucideIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { confirmAuthenticator, scope, send } from './devices'
import { getFindingGuidance } from '../../../server/finding-guidance'
import { APP_KINDS, starterFiles, type AppKind } from './starter-code'
import './devices.css'
import './get-started.css'

type Finding = { id: string; ruleId: string; source: string; severity: string; name: string; timestamp: string; status: string }
type Source = { source: string; lastReceivedAt: string | null }
type Connection = { app: string; key: string; expiresAt: string }

const API = '/api/workspace/v1'
const RULE = 'VC-008'
const KEY_HOURS = 2160
const time = (value: string) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
const day = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))

/** Checks every five seconds at first, then every fifteen, and stops while the page is hidden. */
function useArrivals(workspaceId: string, app: string | null) {
  const [first, setFirst] = useState<string | null>(null)
  const [finding, setFinding] = useState<Finding | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    if (!app) return
    let stopped = false, timer = 0, checks = 0
    const check = async () => {
      if (document.visibilityState === 'visible') {
        checks++
        const [health, findings] = await Promise.all([
          send<{ sources: Source[] }>(`${API}/source-health`, { headers: scope(workspaceId) }, 'New events could not be checked.'),
          send<Finding[]>(`${API}/findings`, { headers: scope(workspaceId) }, 'New findings could not be checked.'),
        ])
        if (stopped) return
        const failed = [health, findings].find(reply => !reply.ok)
        setProblem(failed && !failed.ok ? failed.message : '')
        if (health.ok) { const arrived = health.data.sources.find(item => item.source === app)?.lastReceivedAt; if (arrived) setFirst(current => current ?? arrived) }
        const found = findings.ok ? findings.data.find(item => item.ruleId === RULE && item.source === app && item.status !== 'resolved') : undefined
        if (found) { setFinding(found); return }
      }
      timer = window.setTimeout(check, checks < 60 ? 5_000 : 15_000)
    }
    void check()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [workspaceId, app])
  return { first, finding, problem }
}

type Step = 1 | 2 | 3 | 4
const STEPS = ['Choose your app', 'Create its key', 'Add the code', 'See your first event']
const ICONS: Record<AppKind, LucideIcon> = { nextjs: Layers, express: Server, laravel: Braces, wordpress: Newspaper, other: Code2 }

function Stepper({ step, finished, details }: { step: Step; finished: boolean; details: string[] }) {
  return <ol className="start-stepper" aria-label="Steps">{STEPS.map((name, index) => {
    const done = index + 1 < step || (finished && index === 3)
    return <li key={name} className={done ? 'is-done' : undefined} aria-current={index + 1 === step ? 'step' : undefined}>
      <span className="start-stepper__mark" aria-hidden="true">{done ? '✓' : index + 1}</span>
      <span className="start-stepper__text"><strong>{name}</strong>{details[index] && <small>{details[index]}</small>}{done && <span className="start-stepper__done">, done</span>}</span></li>
  })}</ol>
}

function Heading({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const previous = useRef(title)
  // Only when the page changes under the reader, so opening it does not steal focus from the menu.
  useEffect(() => { if (previous.current !== title) { previous.current = title; heading.current?.focus(); window.scrollTo({ top: 0, behavior: 'instant' }) } }, [title])
  return <header className="devices-heading"><div><h1 ref={heading} tabIndex={-1}>{title}</h1><p>{children}</p></div></header>
}

function Code({ kind, connection }: { kind: AppKind; connection: Connection }) {
  const files = starterFiles(kind, { origin: window.location.origin, key: connection.key, app: connection.app })
  const [open, setOpen] = useState(0)
  const [copied, setCopied] = useState('')
  const base = useId()
  const file = files[open]
  async function copy() {
    try { await navigator.clipboard.writeText(file.code); setCopied(`${file.name} copied.`) } catch { setCopied('Copying is blocked in this browser. Select the text and copy it instead.') }
  }
  return <>
    <div className="start-files" role="tablist" aria-label="Files to add">{files.map((item, index) => <button key={item.name} type="button" role="tab" id={`${base}-${index}`} aria-selected={index === open} aria-controls={`${base}-panel`} tabIndex={index === open ? 0 : -1}
      onClick={() => { setOpen(index); setCopied('') }}
      onKeyDown={event => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
        if (!step) return
        event.preventDefault()
        const next = (open + step + files.length) % files.length
        setOpen(next); setCopied(''); document.getElementById(`${base}-${next}`)?.focus()
      }}>{item.name}</button>)}</div>
    <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${open}`}>
      <p>{file.hint}</p>
      {file.secret && <p className="start-secret">This holds your key, which is shown only now. Copy it before you leave this page, and never add it to GitHub.</p>}
      <pre className="start-code" tabIndex={0} aria-label={file.name}><code>{file.code}</code></pre>
      <div className="devices-tools"><button type="button" className="devices-button" onClick={() => void copy()}>{file.secret ? 'Copy settings' : 'Copy code'}</button>
        {open < files.length - 1 && <button type="button" className="devices-button" onClick={() => { setOpen(open + 1); setCopied('') }}>Next file</button>}</div>
      <p role="status" className="start-copied">{copied}</p>
    </div>
  </>
}

function FindingCard({ finding, practice, children }: { finding: Finding; practice?: boolean; children: ReactNode }) {
  const guide = getFindingGuidance(finding.ruleId)
  return <section className="devices-panel is-padded start-finding" aria-labelledby="start-finding-title">
    <div className="start-finding__top"><span className="devices-status is-warn">{practice ? 'Practice, medium' : 'Medium'}</span><time dateTime={finding.timestamp}>{time(finding.timestamp)}</time></div>
    <h2 id="start-finding-title">{finding.name}</h2>
    {guide && <><p>{guide.meaning}</p><h3>Why it matters</h3><p>{guide.whyItMatters}</p><h3>What to do next</h3><ul>{guide.nextSteps.map(step => <li key={step}>{step}</li>)}</ul></>}
    <div className="devices-tools">{children}</div>
  </section>
}

export default function GetStarted({ workspaceId, onOpen }: { workspaceId: string; onOpen: (view: 'overview' | 'findings' | 'uptime') => void }) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [kind, setKind] = useState<AppKind>('nextjs')
  const [step, setStep] = useState<Step>(1)
  const [app, setApp] = useState('')
  const [code, setCode] = useState('')
  const [connection, setConnection] = useState<Connection | null>(null)
  const [practice, setPractice] = useState<Finding | null>(null)
  const [pending, setPending] = useState<'' | 'key' | 'practice' | 'resolve'>('')
  const [problem, setProblem] = useState('')
  const [practiceProblem, setPracticeProblem] = useState('')
  const [expected, setExpected] = useState(false)
  const arrivals = useArrivals(workspaceId, connection?.app ?? null)
  const nameField = useRef<HTMLInputElement>(null)
  const stageTitle = useRef<HTMLHeadingElement>(null)
  const shown = useRef<Step>(1)
  const chosen = APP_KINDS.find(item => item.id === kind)!

  useEffect(() => { void send<{ enabled: boolean }>(`${API}/source-health`, { headers: scope(workspaceId) }, '').then(reply => setEnabled(reply.ok ? reply.data.enabled : true)) }, [workspaceId])
  // Opening the page leaves the focus in the menu. Moving between steps takes it along.
  useEffect(() => { if (shown.current === step) return; shown.current = step; (step === 2 ? nameField : stageTitle).current?.focus() }, [step])
  useEffect(() => { if (arrivals.first) setStep(4) }, [arrivals.first])

  async function createKey(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    setPending('key'); setProblem('')
    // Its older events would look like the first ones of this key, so a name is used once here.
    const known = await send<{ sources: Source[] }>(`${API}/source-health`, { headers: scope(workspaceId) }, 'Your connected apps could not be checked.')
    if (!known.ok || known.data.sources.some(item => item.source === app)) { setProblem(known.ok ? `${app} is already connected. Choose another name, or replace its key on the Account page.` : known.message); setPending(''); return }
    const refused = await confirmAuthenticator(code)
    setCode('')
    if (refused) { setProblem(refused); setPending(''); return }
    const reply = await send<{ source: string; token: string; expiresAt: string }>(`${API}/sources`, { method: 'POST', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify({ source: app, ttlHours: KEY_HOURS }) }, 'The key could not be created.')
    setPending('')
    if (!reply.ok) { setProblem(reply.message); return }
    setConnection({ app: reply.data.source, key: reply.data.token, expiresAt: reply.data.expiresAt }); setStep(3)
  }
  async function runPractice() {
    setPending('practice'); setPracticeProblem('')
    const reply = await send<Finding>(`${API}/practice-attack`, { method: 'POST', headers: scope(workspaceId) }, 'The practice attack could not run.')
    setPending('')
    if (reply.ok) setPractice(reply.data); else setPracticeProblem(reply.message)
  }
  async function resolve(finding: Finding) {
    setPending('resolve'); setProblem('')
    const reply = await send(`${API}/findings/${finding.id}`, { method: 'PATCH', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'resolved' }) }, 'The finding could not be updated.')
    setPending('')
    if (reply.ok) setExpected(true); else setProblem(reply.message)
  }

  if (practice) return <div className="devices start">
    <Heading title="This is what a finding looks like">Veycord made up a few failed sign-ins and ran them through the real check. Nothing was saved.</Heading>
    <div className="devices-add"><FindingCard finding={practice} practice><button type="button" className="devices-button is-go" onClick={() => setPractice(null)}>Connect my app</button></FindingCard>
      <aside className="start-side"><section className="devices-panel is-padded"><h2>About practice</h2><p>It is not in your findings, reports or alerts, and no website was contacted.</p></section></aside></div>
  </div>

  if (connection && arrivals.finding) return <div className="devices start">
    <Heading title={`${connection.app} is connected`}>Your events are arriving, and Veycord found something worth checking.</Heading>
    <div className="devices-add"><FindingCard finding={arrivals.finding}>
      {!expected && <button type="button" className="devices-button is-go" disabled={pending !== ''} onClick={() => void resolve(arrivals.finding!)}>{pending === 'resolve' ? 'Saving…' : 'This was me testing'}</button>}
      <button type="button" className="devices-button" onClick={() => onOpen('findings')}>Open findings</button>
      <p role="status" className="start-copied">{problem || (expected ? 'Marked as resolved. A later attack will still raise a new finding.' : '')}</p>
    </FindingCard>
      <aside className="start-side"><section className="devices-panel is-padded"><h2>Next</h2><p>Have Veycord check that your website is up, or invite a colleague from Account.</p><button type="button" className="devices-button" onClick={() => onOpen('uptime')}>Watch a website</button></section></aside></div>
  </div>

  return <div className="devices start">
    <Heading title="Get started">Connect an app and see what Veycord tells you about it. It should take about ten minutes.</Heading>
    {enabled === false && <p className="devices-problem" role="status">This installation is not receiving events yet. The person who runs it must switch that on before you can connect an app. You can still run a practice attack.</p>}
    <Stepper step={step} finished={arrivals.first !== null} details={[step > 1 ? chosen.name : '', connection?.app ?? '']} />
    <section className="devices-panel start-stage" aria-labelledby="start-stage-title">
      {step === 1 && <form onSubmit={event => { event.preventDefault(); setStep(2) }}>
        <div className="start-stage__body"><fieldset><legend><h2 id="start-stage-title" ref={stageTitle} tabIndex={-1}>What do you want to connect?</h2></legend>
          <p>Choose what your app is built with. You get code that is ready to paste.</p>
          <ul className="start-choices">{APP_KINDS.map(item => { const Icon = ICONS[item.id]; return <li key={item.id}><label className={item.id === kind ? 'is-on' : undefined}><input type="radio" name="app-kind" checked={item.id === kind} onChange={() => setKind(item.id)} /><Icon size={22} strokeWidth={1.6} aria-hidden="true" /><strong>{item.name}</strong><span>{item.effort}</span></label></li> })}</ul></fieldset></div>
        <div className="start-stage__foot"><span /><button type="submit" className="devices-button is-go" disabled={enabled === false}>Continue</button></div>
      </form>}
      {step === 2 && <form onSubmit={createKey}>
        <div className="start-stage__body start-split"><div className="start-key"><h2 id="start-stage-title">Create a key for your {chosen.id === 'other' ? '' : `${chosen.name} `}app</h2>
          <label htmlFor="start-app">Name of the app</label>
          <input ref={nameField} id="start-app" value={app} onChange={event => setApp(event.target.value.toLowerCase().replace(/\s+/g, '-'))} required maxLength={80} pattern="[a-z][a-z0-9._\-]*" title="Start with a letter. Use letters, numbers, dots and dashes." placeholder="shop-production" autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <label htmlFor="start-code">Current authenticator code</label>
          <input id="start-code" className="start-code-input" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
          <p role="alert" className="devices-problem">{problem}</p></div>
          <div className="start-aside"><h3>What the key can do</h3><p>It lets this one app send events to your workspace. It cannot read anything.</p><h3>How long it lasts</h3><p>90 days. Veycord reminds you in the last week.</p></div></div>
        <div className="start-stage__foot"><button type="button" className="devices-button" disabled={pending !== ''} onClick={() => setStep(1)}>Back</button><button type="submit" className="devices-button is-go" disabled={pending !== ''}>{pending === 'key' ? 'Creating…' : 'Create key'}</button></div>
      </form>}
      {connection && <div hidden={step !== 3}>
        <div className="start-stage__body"><h2 id={step === 3 ? 'start-stage-title' : undefined} ref={step === 3 ? stageTitle : undefined} tabIndex={-1}>Add the code to {connection.app}</h2>
          <Code kind={kind} connection={connection} />
          <p className="start-sent">Your app reports that a sign-in failed, when, and in which app. It never sends passwords, names or email addresses. The key works until {day(connection.expiresAt)}.</p></div>
        <div className="start-stage__foot"><span /><button type="button" className="devices-button is-go" onClick={() => setStep(4)}>I’ve added the code</button></div>
      </div>}
      {connection && step === 4 && <>
        <div className="start-stage__body start-split"><div><h2 id="start-stage-title" ref={stageTitle} tabIndex={-1}>{arrivals.first ? 'Your first event arrived' : 'Try a wrong password'}</h2>
          <p>{arrivals.first ? 'Now sign in with a wrong password five times within five minutes. Veycord groups them into one finding.' : 'Start your app and sign in once with a wrong password.'}</p>
          <div className="start-wait" role="status"><span className="start-dots" aria-hidden="true"><b /><b /><b /></span><strong>{arrivals.first ? 'Connected. Waiting for a finding' : 'Waiting for your first event'}</strong></div>
          {arrivals.problem && <p className="devices-problem start-retry">{arrivals.problem} Trying again by itself.</p>}</div>
          <div className="start-aside"><h3>Nothing arriving?</h3><ul><li>Restart your app after changing its settings.</li><li>Check that the code runs on your server, not in the browser.</li><li>Look in your app’s log for a line that mentions Veycord.</li></ul></div></div>
        <div className="start-stage__foot"><button type="button" className="devices-button" onClick={() => setStep(3)}>Back to the code</button>{arrivals.first && <button type="button" className="devices-button" onClick={() => onOpen('overview')}>Go to the dashboard</button>}</div>
      </>}
    </section>
    {!connection && <section className="start-practice" aria-labelledby="start-practice-title"><div><h2 id="start-practice-title">Rather look around first?</h2><p>Veycord makes up a few failed sign-ins and shows you the finding. Nothing is saved, and no website is contacted.</p>
      <p role="alert" className="devices-problem">{practiceProblem}</p></div>
      <button type="button" className="devices-button" disabled={pending !== ''} onClick={() => void runPractice()}>{pending === 'practice' ? 'Running…' : 'Run a practice attack'}</button></section>}
    {!connection && <section className="start-practice" aria-labelledby="start-website-title"><div><h2 id="start-website-title">Only have a website, and no code to change?</h2><p>Give Veycord its address. It checks every 5 minutes and tells you when the website stops working.</p></div>
      <button type="button" className="devices-button" onClick={() => onOpen('uptime')}>Watch a website</button></section>}
  </div>
}
