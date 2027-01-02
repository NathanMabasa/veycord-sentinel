import { useState, type FormEvent } from 'react'
import { accountRequest } from './request'
import { SettingsRow } from './SettingsRow'

export default function LeaveWorkspace({ workspaceId, name, last, onLeft }: { workspaceId: string; name: string; /** The person has no other workspace. */ last: boolean; onLeft: () => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function leave(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    setPending(true); setError('')
    try {
      await accountRequest('/two-factor/verify-totp', { code, trustDevice: false })
      await accountRequest('/workspace/leave', { workspaceId })
      onLeft()
    } catch (caught) {
      setError(caught instanceof Error && caught.name !== 'TimeoutError' ? caught.message : 'We did not get an answer in time. Reload this page to see whether you left.')
      setPending(false)
    } finally { setCode('') }
  }

  return <SettingsRow title={`Leave ${name}`} help="Your account stays." action="Leave">
    <p>You lose access to this workspace at once. Its events, cases and apps stay with the other people in it. To come back, you need a new invitation.{last && ' It is your only workspace, so you will have none until someone invites you.'}</p>
    {error && <p className="account-message account-message--error" role="alert">{error}</p>}
    <form onSubmit={leave}>
      <label htmlFor="leave-code">Current authenticator code</label>
      <input id="leave-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required/>
      <button disabled={pending}>{pending ? 'Leaving…' : 'Leave workspace'}</button>
    </form>
  </SettingsRow>
}
