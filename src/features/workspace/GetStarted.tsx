import { Braces, Code2, Layers, Newspaper, Server, type LucideIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { confirmAuthenticator, scope, send } from './devices'
import { getFindingGuidance } from '../../../server/finding-guidance'
import { APP_KINDS, assistantText, starterFiles, type AppKind } from './starter-code'
import { appConfig } from '../../config'
import './devices.css'
import './get-started.css'

type Finding = { id: string; ruleId: string; source: string; severity: string; name: string; timestamp: string; status: string }
type Source = { source: string; lastReceivedAt: string | null; credentialStatus?: string }
type Connection = { app: string; key: string; expiresAt: string }

const API = '/api/workspace/v1'
/** Separate failed sign-ins raise VC-008. An app that reports a total instead raises VC-002. */
const RULES = ['VC-008', 'VC-002']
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
        const found = findings.ok ? findings.data.find(item => RULES.includes(item.ruleId) && item.source === app && item.status !== 'resolved') : undefined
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

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const previous = useRef(title)
  // Only when the page changes under the reader, so opening it does not steal focus from the menu.
  useEffect(() => { if (previous.current !== title) { previous.current = title; heading.current?.focus(); window.scrollTo({ top: 0, behavior: 'instant' }) } }, [title])
  return <header className="devices-heading"><div><h1 ref={heading} tabIndex={-1}>{title}</h1>{children && <p>{children}</p>}</div></header>
}

function Code({ kind, connection }: { kind: AppKind; connection: Connection }) {
  const files = starterFiles(kind, { origin: window.location.origin, key: connection.key, app: connection.app })
  const [open, setOpen] = useState(0)
  const [copied, setCopied] = useState('')
  const say = (what: string) => setCopied(`${what} copied.`), blocked = () => setCopied('Copying is blocked in this browser. Select the text and copy it instead.')
  const base = useId()
  const file = files[open]
  async function copy(text: string, what: string) { try { await navigator.clipboard.writeText(text); say(what) } catch { blocked() } }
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
      <div className="devices-tools"><button type="button" className="devices-button" onClick={() => void copy(file.code, file.name)}>{file.secret ? 'Copy settings' : 'Copy code'}</button>
        {file.secret && <button type="button" className="devices-button" onClick={() => void copy(connection.key, 'Your key')}>Copy only the key</button>}
        {open < files.length - 1 && <button type="button" className="devices-button" onClick={() => { setOpen(open + 1); setCopied('') }}>Next file</button>}
        {kind === 'wordpress' ? <a className="devices-button" href={`${appConfig.websiteUrl}${appConfig.wordpressPlugin}`} download>Download the plugin</a>
          : <button type="button" className="devices-button" onClick={() => void copy(assistantText(kind), 'Instructions without your key')}>Copy for an AI assistant</button>}</div>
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

type Props = { workspaceId: string; onOpen: (view: 'overview' | 'findings' | 'uptime') => void }
/** Another app starts from an empty page, so nothing of the first one, such as its key or its events, is left in it. */
export default function GetStarted(props: Props) {
  const [round, setRound] = useState(0)
  return <Setup key={round} {...props} again={round > 0} onAgain={() => setRound(value => value + 1)} />
}

function Setup({ workspaceId, onOpen, again, onAgain }: Props & { again: boolean; onAgain: () => void }) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [kind, setKind] = useState<AppKind>('nextjs')
  const [step, setStep] = useState<Step>(1)
  const [app, setApp] = useState('')
  const [code, setCode] = useState('')
  /** Signing in with an authenticator counts for five minutes, and a code works once. So one is asked for only when the server wants it. */
  const [needsCode, setNeedsCode] = useState(false)
  const codeField = useRef<HTMLInputElement>(null)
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
  useEffect(() => { if (needsCode) codeField.current?.focus() }, [needsCode])
  useEffect(() => { if (arrivals.first) setStep(4) }, [arrivals.first])
  // The button that was pressed is gone with the finished page.
  useEffect(() => { if (again) { stageTitle.current?.focus(); window.scrollTo({ top: 0, behavior: 'instant' }) } }, [again])

  async function createKey(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    setPending('key'); setProblem('')
    // Its older events would look like the first ones of this key, so a name is used once here.
    const known = await send<{ sources: Source[] }>(`${API}/source-health`, { headers: scope(workspaceId) }, 'Your connected apps could not be checked.')
    const used = known.ok && known.data.sources.find(item => item.source === app)
    if (!known.ok || used) {
      setProblem(!known.ok ? known.message : used && used.credentialStatus === 'revoked' ? `${app} was disconnected. To connect it again, create its key under Sources, or choose another name.` : `${app} is already connected. Choose another name, or replace its key under Sources.`)
      setPending(''); return
    }
    const refused = needsCode ? await confirmAuthenticator(code) : null
    setCode('')
    if (refused) { setProblem(refused); setPending(''); return }
    setNeedsCode(false)
    const reply = await send<{ source: string; token: string; expiresAt: string }>(`${API}/sources`, { method: 'POST', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify({ source: app, ttlHours: KEY_HOURS }) }, 'The key could not be created.')
    setPending('')
    if (!reply.ok) { if (reply.code === 'FRESH_MFA_REQUIRED' && !needsCode) setNeedsCode(true); else setProblem(reply.message); return }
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
    <Heading title="This is what a finding looks like">A made-up example. Nothing was saved.</Heading>
    <div className="devices-add"><FindingCard finding={practice} practice><button type="button" className="devices-button is-go" onClick={() => setPractice(null)}>Connect my app</button></FindingCard></div>
  </div>

  if (connection && arrivals.finding) return <div className="devices start">
    <Heading title={`${connection.app} is connected`}>Veycord found something worth checking.</Heading>
    <div className="devices-add"><FindingCard finding={arrivals.finding}>
      {!expected && <button type="button" className="devices-button is-go" disabled={pending !== ''} onClick={() => void resolve(arrivals.finding!)}>{pending === 'resolve' ? 'Saving…' : 'This was me testing'}</button>}
      <button type="button" className="devices-button" onClick={() => onOpen('findings')}>Open findings</button>
      <button type="button" className="devices-button" onClick={onAgain}>Connect another app</button>
      <p role="status" className="start-copied">{problem || (expected ? 'Marked as resolved. A later attack will still raise a new finding.' : '')}</p>
    </FindingCard>
      <aside className="start-side"><section className="devices-panel is-padded"><h2>Next</h2><p>Get told when your website goes down.</p><button type="button" className="devices-button" onClick={() => onOpen('uptime')}>Watch a website</button></section></aside></div>
  </div>

  return <div className="devices start">
    <Heading title="Get started" />
    {enabled === false && <p className="devices-problem" role="status">Connecting apps is switched off on this installation. You can still run a practice attack.</p>}
    <Stepper step={step} finished={arrivals.first !== null} details={[step > 1 ? chosen.name : '', connection?.app ?? '']} />
    <section className="devices-panel start-stage" aria-labelledby="start-stage-title">
      {step === 1 && <form onSubmit={event => { event.preventDefault(); setStep(2) }}>
        <div className="start-stage__body"><fieldset><legend><h2 id="start-stage-title" ref={stageTitle} tabIndex={-1}>What do you want to connect?</h2></legend>
          <ul className="start-choices">{APP_KINDS.map(item => { const Icon = ICONS[item.id]; return <li key={item.id}><label className={item.id === kind ? 'is-on' : undefined}><input type="radio" name="app-kind" checked={item.id === kind} onChange={() => setKind(item.id)} /><Icon size={22} strokeWidth={1.6} aria-hidden="true" /><strong>{item.name}</strong><span>{item.effort}</span></label></li> })}</ul></fieldset></div>
        <div className="start-stage__foot"><span /><button type="submit" className="devices-button is-go" disabled={enabled === false}>Continue</button></div>
      </form>}
      {step === 2 && <form onSubmit={createKey}>
        <div className="start-stage__body"><div className="start-key"><h2 id="start-stage-title">Create a key for your {chosen.id === 'other' ? '' : `${chosen.name} `}app</h2>
          <label htmlFor="start-app">Name of the app</label>
          <input ref={nameField} id="start-app" value={app} onChange={event => setApp(event.target.value.toLowerCase().replace(/\s+/g, '-'))} required maxLength={80} pattern="[a-z][a-z0-9._\-]*" title="Start with a letter. Use letters, numbers, dots and dashes." placeholder="shop-production" autoComplete="off" autoCapitalize="none" spellCheck={false} />
          {needsCode && <><label htmlFor="start-code">Current authenticator code</label>
          <input ref={codeField} id="start-code" className="start-code-input" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />
          <p className="devices-hint">You signed in a while ago, so confirm that it’s you.</p></>}
          <p className="devices-hint">The key can only send events. It lasts 90 days.</p>
          <p role="alert" className="devices-problem">{problem}</p></div></div>
        <div className="start-stage__foot"><button type="button" className="devices-button" disabled={pending !== ''} onClick={() => setStep(1)}>Back</button><button type="submit" className="devices-button is-go" disabled={pending !== ''}>{pending === 'key' ? 'Creating…' : 'Create key'}</button></div>
      </form>}
      {connection && <div hidden={step !== 3}>
        <div className="start-stage__body"><h2 id={step === 3 ? 'start-stage-title' : undefined} ref={step === 3 ? stageTitle : undefined} tabIndex={-1}>Add the code to {connection.app}</h2>
          <Code kind={kind} connection={connection} />
          <p className="start-sent">{kind === 'wordpress' ? 'It reports sign-ins and important site changes' : kind === 'nextjs' || kind === 'express' ? 'It reports sign-ins with a one-way code for each account' : 'It reports failed sign-ins only'}, never passwords, names or email addresses. The key works until {day(connection.expiresAt)}.</p></div>
        <div className="start-stage__foot"><span /><button type="button" className="devices-button is-go" onClick={() => setStep(4)}>I’ve added the code</button></div>
      </div>}
      {connection && step === 4 && <>
        <div className="start-stage__body"><div><h2 id="start-stage-title" ref={stageTitle} tabIndex={-1}>{arrivals.first ? `${connection.app} is connected` : 'Try a wrong password'}</h2>
          <p>{arrivals.first ? 'Your first event arrived, so you’re done. Veycord now watches what this app sends and tells you when something needs you.' : 'Start your app and sign in once with a wrong password.'}</p>
          <div className={arrivals.first ? 'sr-only' : 'start-wait'} role="status">{!arrivals.first && <span className="start-dots" aria-hidden="true"><b /><b /><b /></span>}<strong>{arrivals.first ? 'Connected' : 'Waiting for your first event'}</strong></div>
          {arrivals.problem && <p className="devices-problem start-retry">{arrivals.problem} Trying again by itself.</p>}</div>
          {arrivals.first ? <details className="start-help"><summary>Want to see it catch something?</summary><p>Sign in with a wrong password five times within five minutes. The finding opens here by itself. If your app sends events in groups, it appears after the next group.</p></details>
          : <details className="start-help"><summary>Nothing arriving?</summary><ul><li>Restart your app after changing its settings.</li><li>Check that the code runs on your server, not in the browser.</li><li>Look in your app’s log for a line that mentions Veycord.</li><li>401 means the key is wrong or has ended. With 403 or 400, Veycord also says what to change.</li></ul></details>}</div>
        <div className="start-stage__foot"><button type="button" className="devices-button" onClick={() => setStep(3)}>Back to the code</button>{arrivals.first && <><button type="button" className="devices-button" onClick={onAgain}>Connect another app</button><button type="button" className="devices-button is-go" onClick={() => onOpen('overview')}>Go to the dashboard</button></>}</div>
      </>}
    </section>
    {step === 1 && <section className="start-practice" aria-labelledby="start-practice-title"><div><h2 id="start-practice-title">Just looking?</h2><p>See a made-up finding. Nothing is saved.</p>
      <p role="alert" className="devices-problem">{practiceProblem}</p></div>
      <button type="button" className="devices-button" disabled={pending !== ''} onClick={() => void runPractice()}>{pending === 'practice' ? 'Running…' : 'Run a practice attack'}</button></section>}
    {step === 1 && <section className="start-practice" aria-labelledby="start-website-title"><div><h2 id="start-website-title">Only have a website?</h2><p>Get told when it goes down. No code needed.</p></div>
      <button type="button" className="devices-button" onClick={() => onOpen('uptime')}>Watch a website</button></section>}
  </div>
}
