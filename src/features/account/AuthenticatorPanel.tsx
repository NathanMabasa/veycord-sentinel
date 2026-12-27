import { useState, type FormEvent } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { SettingsRow } from './SettingsRow'

type Request = (path: string, body: Record<string, unknown>) => Promise<unknown>
type Change = { uri: string; change: string }

/** Two rows share these steps: a new authenticator, which also brings new codes, or only new recovery codes.
    The old authenticator keeps working until the new one has shown a right code, so a change left halfway locks nobody out. */
export default function AuthenticatorPanel({ request, verified, onIssued, onlyCodes = false }: { request: Request; verified: boolean; onIssued: () => void; onlyCodes?: boolean }) {
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [newCode, setNewCode] = useState('')
  const [change, setChange] = useState<Change | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [saved, setSaved] = useState(false)
  // A code works once, but the server accepts it for five minutes. A mistyped password must not cost another one.
  const [confirmed, setConfirmed] = useState(verified)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function run(work: () => Promise<void>, unanswered: string) {
    setPending(true); setError(''); setMessage('')
    try { await work() } catch (caught) {
      const code = (caught as { code?: string }).code
      if (code === 'FRESH_MFA_REQUIRED') setConfirmed(false)
      // No clear answer arrived, so the change may have been made.
      setError(code && code !== 'AUTH_UNAVAILABLE' && caught instanceof Error ? caught.message : unanswered)
    } finally { setPending(false); setCode(''); setPassword(''); setNewCode('') }
  }
  function begin(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const typed = code.trim()
      if (!confirmed && typed) {
        await request(/^[0-9]{6}$/.test(typed) ? '/two-factor/verify-totp' : '/two-factor/verify-backup-code', { code: typed, trustDevice: false })
        setConfirmed(true)
      }
      if (onlyCodes) {
        const { data } = await request('/recovery-codes', { password }) as { data: { codes: string[] } }
        setCodes(data.codes); onIssued(); setMessage('You have new recovery codes. The old ones no longer work.')
      } else setChange((await request('/authenticator/start', { password }) as { data: Change }).data)
    }, onlyCodes ? 'We did not get a clear answer, so your old recovery codes may have ended. Try again, and leave the code empty.' : 'We did not get a clear answer. Your authenticator was not changed. Try again, and leave the code empty.')
  }
  function finish(event: FormEvent) {
    event.preventDefault()
    if (!change) return
    void run(async () => {
      const { data } = await request('/authenticator/confirm', { change: change.change, code: newCode }) as { data: { codes: string[] } }
      setChange(null); setCodes(data.codes); onIssued(); setMessage('Your new authenticator is in use. The old one no longer works, and other browsers are signed out.')
    }, 'We did not get a clear answer, so the change may have been saved. Keep both entries in your app. Reload this page, get new recovery codes, and try the new entry first at your next sign-in.')
  }

  const row = onlyCodes ? 'recovery-codes' : 'authenticator'
  return <SettingsRow id={row} title={onlyCodes ? 'Recovery codes' : 'Authenticator'} help={onlyCodes ? 'They let you in if you lose your phone.' : 'New phone? Move your sign-in codes to it.'} action={onlyCodes ? 'Get new codes' : 'Replace'}>
    {message && <p role="status">{message}</p>}
    {error && <p className="account-message account-message--error" role="alert">{error}</p>}
    {codes ? <>
      <h3>Save your new recovery codes</h3>
      <p>They let you in if you lose your phone. You will not see them again.</p>
      <ul className="account-recovery">{codes.map(item => <li key={item}><code>{item}</code></li>)}</ul>
      <label className="account-check"><input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)}/><span>I have saved these recovery codes privately</span></label>
      <button type="button" className="button button-primary" disabled={!saved} onClick={() => { setCodes(null); setSaved(false); setMessage('') }}>Done</button>
    </> : change ? <form onSubmit={finish}>
      <h3>Add Veycord to your new phone</h3>
      <div className="auth-qr"><QRCodeSVG value={change.uri} size={176} marginSize={3} title="New authenticator setup code"/><p>Scan this in your authenticator app. On that phone now? <a href={change.uri}>Open it in your app</a>.</p></div>
      <label htmlFor="new-authenticator-key">Cannot scan it? Type this key</label>
      <input id="new-authenticator-key" className="account-secret" readOnly value={new URL(change.uri).searchParams.get('secret') ?? ''} onFocus={event => event.currentTarget.select()}/>
      <label htmlFor="new-authenticator-code">Code from the new authenticator</label>
      <input id="new-authenticator-code" value={newCode} onChange={event => setNewCode(event.target.value.replace(/\D/g, ''))} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required/>
      <button className="button button-primary" disabled={pending}>{pending ? 'Checking…' : 'Use this authenticator'}</button>
      <button type="button" className="account-link" disabled={pending} onClick={() => { setChange(null); setError('') }}>Keep the old one</button>
      <p className="account-field-help">Your old authenticator works until this code is accepted.</p>
    </form> : <form onSubmit={begin}>
      <p>{onlyCodes ? 'Your old codes stop working when you get new ones.' : 'You also get new recovery codes. Other browsers are signed out.'}</p>
      {!confirmed && <><label htmlFor={`${row}-proof`}>Authenticator code or recovery code</label>
        <input id={`${row}-proof`} value={code} onChange={event => setCode(event.target.value)} maxLength={11} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} aria-describedby={`${row}-proof-help`}/>
        <p id={`${row}-proof-help`} className="account-field-help">Leave this empty if you entered a code in the last five minutes.</p></>}
      <label htmlFor={`${row}-password`}>Password</label>
      <input id={`${row}-password`} type="password" autoComplete="current-password" maxLength={128} value={password} onChange={event => setPassword(event.target.value)} required/>
      <button className="button button-primary" disabled={pending}>{pending ? 'Checking…' : onlyCodes ? 'Get new recovery codes' : 'Replace authenticator'}</button>
    </form>}
  </SettingsRow>
}
