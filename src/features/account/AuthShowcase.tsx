import { useState, type ReactNode } from 'react'
import { Eye, EyeOff, KeyRound, MailCheck, Server, ShieldCheck } from 'lucide-react'

/** Bright lead and muted continuation, the public site's heading pattern. */
export function AuthHeading({ lead, rest }: { lead: string; rest?: string }) {
  return <h2 className="auth-heading">{lead}{rest && <> <span>{rest}</span></>}</h2>
}

const STEPS = ['Account', 'Confirm email', 'Authenticator'] as const

/** Sign-up really is a three-step sequence, so the steps are numbered. */
export function AuthSteps({ current }: { current: 0 | 1 | 2 }) {
  return <ol className="auth-steps" aria-label="Account setup steps">
    {STEPS.map((step, index) => <li key={step} className={index < current ? 'is-done' : index === current ? 'is-current' : undefined} aria-current={index === current ? 'step' : undefined}>
      <span aria-hidden="true">{index + 1}</span>{step}
    </li>)}
  </ol>
}

type PasswordProps = { id: string; value: string; onChange: (value: string) => void; autoComplete: 'current-password' | 'new-password'; minLength?: number; describedBy?: string }

export function PasswordField({ id, value, onChange, autoComplete, minLength, describedBy }: PasswordProps) {
  const [visible, setVisible] = useState(false)
  return <div className="auth-password">
    <input id={id} type={visible ? 'text' : 'password'} minLength={minLength} maxLength={128} autoComplete={autoComplete} required aria-describedby={describedBy} value={value} onChange={event => onChange(event.target.value)} />
    <button type="button" className="auth-password__toggle" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} aria-controls={id} onClick={() => setVisible(current => !current)}>
      {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
    </button>
  </div>
}

// Synthetic rows only: documentation addresses and invented hosts, never real telemetry.
const FEED = [
  { time: '09:41:07', source: 'web', text: 'Sign-in from 203.0.113.24', tone: '' },
  { time: '09:41:12', source: 'web', text: '9 failed sign-ins for admin in 60 s', tone: 'is-flagged' },
  { time: '09:42:30', source: 'wp', text: 'Plugin updated on shop.example.test', tone: '' },
]

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <li><span aria-hidden="true">{icon}</span><p>{children}</p></li>
}

export function AuthShowcase({ openSignup, signupEnabled }: { openSignup: boolean; signupEnabled: boolean }) {
  return <aside className="auth-showcase" aria-label="What you get after signing in">
    <figure className="auth-preview">
      <figcaption><span>What your workspace shows</span></figcaption>
      <ul>
        {FEED.map(row => <li key={row.time} className={row.tone}>
          <time>{row.time}</time><span className="auth-preview__source">{row.source}</span><span>{row.text}</span>
        </li>)}
      </ul>
      <p className="auth-preview__finding"><strong>Possible password guessing.</strong> Matched rule VC-002. Review the account, then open a case if it was not you.</p>
    </figure>
    <ul className="auth-facts">
      <Fact icon={<MailCheck size={18} />}>Every account confirms its email before it can see a workspace.</Fact>
      <Fact icon={<KeyRound size={18} />}>An authenticator app is required. Recovery codes cover a lost phone.</Fact>
      <Fact icon={<Server size={18} />}>Events stay in this installation. Nothing is sent to a third party to look up addresses.</Fact>
      <Fact icon={<ShieldCheck size={18} />}>{openSignup ? 'New users can create their own private workspace, or join one with an invitation.' : signupEnabled ? 'New users join with a private invitation from an administrator.' : 'New accounts are paused until email confirmation and anti-abuse checks are configured.'}</Fact>
    </ul>
  </aside>
}
