import { useEffect, useState, type FormEvent } from 'react'
import { accountRequest } from './request'
import { ROLES } from './TeamPanel'

type Found = { workspaceName: string; invitedBy: string | null; role: keyof typeof ROLES; member: boolean; codeNeeded: boolean }

/** For someone who already has an account: what the invitation is for, and nothing happens until they say yes. */
export default function JoinWorkspace({ inviteToken, onJoined, onClose }: { inviteToken: string; onJoined: (workspaceId: string, name: string) => void; onClose: () => void }) {
  const [found, setFound] = useState<Found | null>(null)
  const [refused, setRefused] = useState('')
  const [unchecked, setUnchecked] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [codeNeeded, setCodeNeeded] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    let left = false
    setFound(null); setRefused(''); setUnchecked(''); setError('')
    accountRequest('/invitation/preview', { inviteToken }).then(result => {
      if (left) return
      const { data } = result as unknown as { data: Found }
      setFound(data); setCodeNeeded(data.codeNeeded)
    }).catch(caught => {
      if (left) return
      if ((caught as { code?: string }).code === 'INVITE_INVALID') setRefused((caught as Error).message)
      else setUnchecked((caught as { code?: string }).code ? (caught as Error).message : 'We did not get an answer. Check your connection and try again.')
    })
    return () => { left = true }
  }, [inviteToken, attempt])

  async function join(event: FormEvent) {
    event.preventDefault()
    if (!found || pending) return
    setPending(true); setError('')
    try {
      if (codeNeeded) {
        await accountRequest('/two-factor/verify-totp', { code, trustDevice: false })
        // Each code works once, and this one now counts for five minutes, so a second try must not ask for it again.
        setCodeNeeded(false)
      }
      const { data } = await accountRequest('/invitation/accept', { inviteToken }) as unknown as { data: { workspaceId: string } }
      onJoined(data.workspaceId, found.workspaceName)
    } catch (caught) {
      const reason = (caught as { code?: string }).code
      if (reason === 'FRESH_MFA_REQUIRED') setCodeNeeded(true)
      if (reason === 'INVITE_INVALID') setRefused((caught as Error).message)
      else if (reason === 'ALREADY_MEMBER') setFound({ ...found, member: true })
      else setError(caught instanceof Error && caught.name !== 'TimeoutError' ? caught.message : 'We did not get an answer in time. Reload this page to see whether you joined.')
      setPending(false)
    } finally { setCode('') }
  }

  return <section className="account-join" aria-labelledby="join-title">
    <h2 id="join-title">{found && !refused ? found.member ? `You are already in ${found.workspaceName}` : `Join ${found.workspaceName}?` : refused ? 'This invitation does not work' : unchecked ? 'Your invitation could not be checked' : 'Checking your invitation…'}</h2>
    {refused ? <><p role="alert">{refused}</p><button type="button" onClick={onClose}>Close</button></>
      : unchecked ? <><p role="alert">{unchecked}</p><div className="account-join__actions"><button type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button><button type="button" onClick={onClose}>Not now</button></div></>
      : found?.member ? <><p>Nothing needs to change.</p><button type="button" onClick={onClose}>Close</button></>
      : found && <form onSubmit={join}>
        <p>{found.invitedBy ? <><strong>{found.invitedBy}</strong> invited you</> : 'You were invited'} as {found.role === 'viewer' ? 'a' : 'an'} <strong>{ROLES[found.role].toLowerCase()}</strong>. The administrators of that workspace can see what you do in it. Your other workspaces stay as they are, and nobody there sees them.</p>
        {codeNeeded && <><label htmlFor="join-code">Current authenticator code</label><input id="join-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required/></>}
        {error && <p role="alert">{error}</p>}
        <div className="account-join__actions"><button className="button button-primary" disabled={pending}>{pending ? 'Joining…' : 'Join workspace'}</button><button type="button" disabled={pending} onClick={onClose}>Not now</button></div>
      </form>}
  </section>
}
