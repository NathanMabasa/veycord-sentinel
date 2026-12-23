import { useCallback, useState, type FormEvent } from 'react'
import { Bug, RefreshCw, ShieldCheck } from 'lucide-react'

type Report = { id: string; createdAt: string; reporterName: string | null; reporterEmail: string | null; workspaceId: string | null; page: string; summary: string; details: string }

const formatted = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

/** Installation owner only. The server checks ownership and asks for a current authenticator code each time. */
export default function BugReports() {
  const [code, setCode] = useState('')
  const [reports, setReports] = useState<Report[] | null>(null)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const response = await fetch('/api/installation/v1/bug-reports', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(15000) })
    const result = await response.json().catch(() => null) as { data?: Report[]; error?: { code?: string; message?: string } } | null
    if (!response.ok) {
      if (result?.error?.code === 'FRESH_MFA_REQUIRED') { setReports(null); setMessage('Enter a current authenticator code to read bug reports.'); return }
      throw new Error(result?.error?.message ?? 'Bug reports could not be loaded.')
    }
    setReports(Array.isArray(result?.data) ? result.data : [])
    setMessage('')
  }, [])

  async function unlock(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    setMessage('')
    try {
      const verified = await fetch('/api/auth/two-factor/verify-totp', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, trustDevice: false }), signal: AbortSignal.timeout(15000) })
      if (!verified.ok) throw new Error('That code was not accepted. Wait for the next code and try again.')
      setCode('')
      await load()
    } catch (error) {
      setMessage(error instanceof Error && error.name !== 'TimeoutError' ? error.message : 'Bug reports could not be loaded.')
    } finally {
      setPending(false)
    }
  }

  async function refresh() {
    setPending(true)
    try { await load() } catch (error) { setMessage(error instanceof Error ? error.message : 'Bug reports could not be loaded.') } finally { setPending(false) }
  }

  return <section className="bug-reports" aria-labelledby="bug-reports-title">
    <header>
      <div><h2 id="bug-reports-title">Bug reports</h2><p>Reports from people using this installation, newest first. Only you, as the installation owner, can read them. Reports are kept for 180 days.</p></div>
      {reports && <button type="button" className="bug-reports__refresh" onClick={() => void refresh()} disabled={pending}><RefreshCw size={15} aria-hidden="true" />Refresh</button>}
    </header>
    {!reports && <form className="bug-reports__unlock" onSubmit={unlock}>
      <ShieldCheck size={20} aria-hidden="true" />
      <div>
        <label htmlFor="bug-reports-code">Current authenticator code</label>
        <p>Reports can include names and email addresses, so this page asks for an authenticator code unless you entered one in the last 5 minutes.</p>
        <div className="bug-reports__unlock-row">
          <input id="bug-reports-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required />
          <button type="submit" disabled={pending || code.length !== 6}>{pending ? 'Checking…' : 'Show reports'}</button>
        </div>
      </div>
    </form>}
    <p className="bug-reports__message" role="status" aria-live="polite">{message}</p>
    {reports && (reports.length ? <ol className="bug-reports__list">
      {reports.map(report => <li key={report.id}>
        <div className="bug-reports__meta"><Bug size={15} aria-hidden="true" /><span>{report.page}</span><time dateTime={report.createdAt}>{formatted(report.createdAt)}</time></div>
        <h3>{report.summary}</h3>
        {report.details && <p className="bug-reports__details">{report.details}</p>}
        <p className="bug-reports__reporter">{report.reporterName ?? 'Deleted account'}{report.reporterEmail ? ` · ${report.reporterEmail}` : ''}{report.workspaceId ? ` · workspace ${report.workspaceId.slice(0, 8)}` : ''}</p>
      </li>)}
    </ol> : <p className="bug-reports__empty">No bug reports yet.</p>)}
  </section>
}
