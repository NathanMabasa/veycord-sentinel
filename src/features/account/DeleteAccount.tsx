import { useState, type FormEvent } from 'react'
import { SettingsRow } from './SettingsRow'

type Workspace = { workspaceId: string; name: string; deletes: boolean; members: number; events: number; cases: number }
type Request = (path: string, body: Record<string, unknown>, timeout?: number) => Promise<unknown>

const count = (value: number, one: string, many: string) => `${value.toLocaleString('en-ZA')} ${value === 1 ? one : many}`

/** Two steps: an authenticator code shows exactly what would go, then the password deletes exactly that. */
export default function DeleteAccount({ request, onDeleted }: { request: Request; onDeleted: () => void }) {
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [sure, setSure] = useState(false)
  const [plan, setPlan] = useState<Workspace[] | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  function startAgain() { setPlan(null); setPassword(''); setSure(false); setCode('') }
  async function run(work: () => Promise<void>) {
    setPending(true); setError('')
    try { await work() } catch (caught) {
      setError(caught instanceof Error && caught.name !== 'TimeoutError' ? caught.message : 'We did not get an answer in time. Reload this page to see whether the account is still there.')
      // A wrong password can be tried again; for anything else the list may no longer be right.
      if ((caught as { code?: string }).code !== 'PASSWORD_REJECTED') startAgain()
    } finally { setPending(false) }
  }
  function preview(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await request('/two-factor/verify-totp', { code, trustDevice: false })
      const { data } = await request('/delete-account/preview', {}) as { data: { workspaces: Workspace[] } }
      setPlan(data.workspaces); setCode('')
    })
  }
  function remove(event: FormEvent) {
    event.preventDefault()
    if (!plan) return
    void run(async () => {
      await request('/delete-account', { password, workspaces: plan.filter(item => item.deletes).map(item => item.workspaceId) }, 75_000)
      onDeleted()
    })
  }

  return <SettingsRow className="account-delete" title="Delete my account" help="You see exactly what goes before anything is deleted." action="Delete">
    <p>This removes your account for good, with every workspace that only you use. A workspace that other people use stays with them.</p>
    {error && <p className="account-message account-message--error" role="alert">{error}</p>}
    {!plan ? <form onSubmit={preview}>
      <label htmlFor="delete-code">Current authenticator code</label>
      <input id="delete-code" value={code} onChange={event => setCode(event.target.value)} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required/>
      <button disabled={pending}>{pending ? 'Checking…' : 'Show what will be deleted'}</button>
      <p className="account-field-help">Nothing is deleted yet. The next step asks for your password.</p>
    </form> : <form onSubmit={remove}>
      <h3>What happens</h3>
      <ul>
        <li>Your account, sign-ins and bug reports are deleted.</li>
        {plan.map(item => <li key={item.workspaceId}>{item.deletes
          ? <><strong>{item.name}</strong> is deleted, with {count(item.events, 'event', 'events')} and {count(item.cases, 'case', 'cases')}. Its connection keys stop working.</>
          : <><strong>{item.name}</strong> stays, because {count(item.members, 'other person uses it', 'other people use it')}.</>}</li>)}
        <li>Encrypted backups keep a copy for about 90 days.</li>
      </ul>
      <label htmlFor="delete-password">Password</label>
      <input id="delete-password" type="password" autoComplete="current-password" maxLength={128} value={password} onChange={event => setPassword(event.target.value)} required/>
      <label className="account-check"><input type="checkbox" checked={sure} onChange={event => setSure(event.target.checked)} required/><span>I understand that this cannot be undone</span></label>
      <button className="account-delete-button" disabled={pending || !sure}>{pending ? 'Deleting…' : 'Delete my account'}</button>
      <button type="button" className="account-link" disabled={pending} onClick={startAgain}>Keep my account</button>
    </form>}
  </SettingsRow>
}
