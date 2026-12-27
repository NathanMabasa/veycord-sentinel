import { plainDate } from './plain-date'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { confirmAuthenticator, scope, send } from '../workspace/devices'

type Role = 'admin' | 'analyst' | 'viewer'
type Team = { members: { id: string; name: string; email: string; role: Role | 'removed'; you: boolean }[]; invitations: { email: string; role: Role; expiresAt: string }[] }
type Change = { about: string; question: string; button: string; path: string; body: Record<string, string>; done: string }
export const ROLES: Record<Role, string> = { admin: 'Administrator', analyst: 'Analyst', viewer: 'Viewer' }
const API = '/api/workspace/v1/team'

export default function TeamPanel({ workspaceId, refresh, children }: { workspaceId: string; refresh: number; children?: ReactNode }) {
  const [team, setTeam] = useState<Team | null>(null)
  const [change, setChange] = useState<Change | null>(null)
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const load = useCallback(async () => {
    const reply = await send<Team>(API, { headers: scope(workspaceId) }, 'The team could not be loaded.')
    if (reply.ok) setTeam(reply.data); else setMessage(reply.message)
  }, [workspaceId])
  useEffect(() => { void load() }, [load, refresh])

  function ask(next: Change) { setChange(next); setCode(''); setMessage('') }
  async function confirm(event: FormEvent) {
    event.preventDefault()
    if (!change || pending) return
    setPending(true); setMessage('')
    const refused = await confirmAuthenticator(code)
    setCode('')
    const reply = refused ? null : await send(`${API}/${change.path}`, { method: 'POST', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify(change.body) }, 'The change could not be saved.')
    if (reply?.ok) { setChange(null); setMessage(change.done); await load() } else setMessage(refused || (reply && !reply.ok ? reply.message : ''))
    setPending(false)
  }

  const question = (about: string) => change?.about === about && <form onSubmit={confirm} aria-label={change.question}><p><strong>{change.question}</strong></p>
    <label htmlFor="team-code">Current authenticator code</label>
    <input id="team-code" autoFocus value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
    {message && <p role="alert">{message}</p>}
    <div className="team__actions"><button className="button button-primary" disabled={pending}>{pending ? 'Saving…' : change.button}</button><button type="button" disabled={pending} onClick={() => { setChange(null); setMessage('') }}>Keep as it is</button></div></form>

  return <div className="account-panel team">
    {team && <ul className="team__list">{team.members.map(person => <li key={person.id}>
      <div><strong>{person.name}{person.you && ' (you)'}</strong><span>{person.email}</span></div>
      {person.role === 'removed' ? <><span>No access</span><button type="button" disabled={pending} aria-label={`Give access to ${person.name}`} onClick={() => ask({ about: person.id, question: `Give ${person.name} access again, as a viewer?`, button: 'Give access', path: 'members', body: { memberId: person.id, role: 'viewer' }, done: `${person.name} can view this workspace again.` })}>Give access</button></> : person.you ? <span>{ROLES[person.role]}</span> : <>
        <select aria-label={`Access for ${person.name}`} value={person.role} disabled={pending} onChange={event => { const role = event.target.value as Role; ask({ about: person.id, question: `Change ${person.name} to ${ROLES[role].toLowerCase()}?${person.role === 'admin' ? ' Also replace any connection keys they may have copied.' : ''}`, button: 'Change access', path: 'members', body: { memberId: person.id, role }, done: `${person.name} is now ${role === 'admin' || role === 'analyst' ? 'an' : 'a'} ${ROLES[role].toLowerCase()}.` }) }}>
          {(Object.keys(ROLES) as Role[]).map(role => <option key={role} value={role}>{ROLES[role]}</option>)}</select>
        <button type="button" disabled={pending} aria-label={`Remove ${person.name}`} onClick={() => ask({ about: person.id, question: `Remove ${person.name} from this workspace?${person.role === 'admin' ? ' Open invitations they sent stop working. Also replace any connection keys they may have copied.' : ''}`, button: 'Remove person', path: 'members', body: { memberId: person.id, role: 'removed' }, done: `${person.name} was removed.` })}>Remove</button></>}
      {question(person.id)}
    </li>)}</ul>}
    {team && team.invitations.length > 0 && <><h3>Open invitations</h3><ul className="team__list">{team.invitations.map(item => <li key={`${item.email} ${item.role}`}>
      <div><strong>{item.email}</strong><span>{ROLES[item.role]}, ends {plainDate(item.expiresAt)}</span></div>
      <button type="button" disabled={pending} aria-label={`Cancel the invitation for ${item.email}`} onClick={() => ask({ about: `${item.email} ${item.role}`, question: `Cancel every open invitation for ${item.email}? The links stop working.`, button: 'Cancel invitation', path: 'invitations/cancel', body: { email: item.email }, done: `The invitation for ${item.email} was cancelled.` })}>Cancel</button>
      {question(`${item.email} ${item.role}`)}
    </li>)}</ul></>}
    <p role="status">{change ? '' : message}</p>
    {children}
  </div>
}
