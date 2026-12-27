import { useState, type FormEvent } from 'react'
import { PasswordField } from './AuthFrame'
import { accountRequest } from './request'
import { SettingsRow } from './SettingsRow'

/** Both changes need a fresh authenticator code, so the code is asked for in the same form. */
function useProof() {
  const [code, setCode] = useState('')
  // A code works once, but the server accepts it for five minutes. A mistyped password must not cost another one.
  const [confirmed, setConfirmed] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  async function run(action: () => Promise<unknown>, done: string) {
    setPending(true); setMessage(''); setFailed(false)
    try {
      if (!confirmed) { await accountRequest('/two-factor/verify-totp', { code, trustDevice: false }); setConfirmed(true) }
      await action()
      setConfirmed(false); setMessage(done)
    } catch (caught) {
      setFailed(true)
      if ((caught as { code?: string }).code === 'FRESH_MFA_REQUIRED') setConfirmed(false)
      setMessage(caught instanceof Error ? caught.message : 'The change could not be saved. Try again.')
    } finally { setCode(''); setPending(false) }
  }
  const field = (id: string) => !confirmed && <><label htmlFor={id}>Current authenticator code</label>
    <input id={id} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required /></>
  return { run, field, pending, result: <p role={failed ? 'alert' : 'status'}>{message}</p> }
}

export function PasswordRow() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const { run, field, pending, result } = useProof()
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(() => accountRequest('/change-password', { currentPassword: current, newPassword: next, revokeOtherSessions: true }), 'Password changed. Other browsers are signed out.').finally(() => { setCurrent(''); setNext('') })
  }
  return <SettingsRow id="security" title="Password" help="Changing it signs out your other browsers." action="Change">
    <form onSubmit={submit}>
      {field('security-code')}
      <label htmlFor="current-password">Current password</label>
      <input id="current-password" type="password" autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} maxLength={128} required />
      <label htmlFor="new-password">New password</label>
      <PasswordField id="new-password" autoComplete="new-password" minLength={14} describedBy="new-password-help" value={next} onChange={setNext} />
      <p id="new-password-help" className="account-field-help">At least 14 characters.</p>
      <button className="button button-primary" disabled={pending}>{pending ? 'Saving…' : 'Change password'}</button>
    </form>
    {result}
  </SettingsRow>
}

export function OtherBrowsersRow() {
  const { run, field, pending, result } = useProof()
  return <SettingsRow id="sessions" title="Other browsers" help="Sign out everywhere except here." action="Sign out">
    <form onSubmit={event => { event.preventDefault(); void run(() => accountRequest('/revoke-other-sessions', {}), 'Other browsers are signed out.') }}>
      {field('sessions-code')}
      <button className="button button-primary" disabled={pending}>{pending ? 'Signing out…' : 'Sign out other browsers'}</button>
    </form>
    {result}
  </SettingsRow>
}
