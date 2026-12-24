import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Bug, X } from 'lucide-react'

export type BugReportPage = 'overview' | 'url' | 'sources' | 'events' | 'findings' | 'cases' | 'operations' | 'account' | 'other'
const PAGES: [BugReportPage, string][] = [['overview', 'Dashboard'], ['url', 'Review a URL'], ['sources', 'Sources'], ['events', 'Events'], ['findings', 'Findings'], ['cases', 'Cases'], ['operations', 'Operations'], ['account', 'Account'], ['other', 'Something else']]

/**
 * Sends only the three fields the person typed or chose. No address, query string, token, storage or console
 * output is attached, and the server refuses text that looks like a credential.
 */
export default function BugReportDialog({ page, workspaceId, openRequest = 0 }: { page: BugReportPage; workspaceId?: string | null; openRequest?: number }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<BugReportPage>(page)
  const [summary, setSummary] = useState('')
  const [details, setDetails] = useState('')
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState<{ kind: 'error' | 'sent'; text: string } | null>(null)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  useEffect(() => {
    if (openRequest > 0) { setStatus(null); setOpen(true) }
  }, [openRequest])

  function show() {
    setSelected(page)
    setStatus(null)
    setOpen(true)
  }
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    setStatus(null)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (workspaceId) headers['x-veycord-workspace-id'] = workspaceId
      const response = await fetch('/api/feedback/v1/bug-reports', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers,
        body: JSON.stringify({ page: selected, summary, details }), signal: AbortSignal.timeout(15000),
      })
      const result = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(result?.error?.message ?? 'The report could not be sent. Try again later.')
      setSummary('')
      setDetails('')
      setStatus({ kind: 'sent', text: 'Thank you. Your report was sent to the installation owner.' })
    } catch (error) {
      setStatus({ kind: 'error', text: error instanceof Error && error.name !== 'TimeoutError' ? error.message : 'The report could not be sent. Try again later.' })
    } finally {
      setPending(false)
    }
  }

  return <>
    <button ref={trigger} type="button" className="workspace-app__report" onClick={show} aria-haspopup="dialog" aria-label="Report a bug"><Bug size={15} aria-hidden="true" /><span>Report a bug</span></button>
    <dialog ref={dialog} className="bug-report" aria-labelledby="bug-report-title" onClose={() => setOpen(false)} onCancel={event => { event.preventDefault(); close() }}>
      <form onSubmit={submit}>
        <header>
          <div><h2 id="bug-report-title">Report a bug</h2><p>Tell us what went wrong. The installation owner reads these reports.</p></div>
          <button type="button" className="bug-report__close" aria-label="Close bug report" onClick={close}><X size={18} /></button>
        </header>
        <label htmlFor="bug-report-page">Where did it happen?</label>
        <select id="bug-report-page" value={selected} onChange={event => setSelected(event.target.value as BugReportPage)}>
          {PAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label htmlFor="bug-report-summary">Short summary</label>
        <input id="bug-report-summary" value={summary} onChange={event => setSummary(event.target.value)} minLength={3} maxLength={120} required autoComplete="off" />
        <label htmlFor="bug-report-details">What happened, and what did you expect? <span>(optional)</span></label>
        <textarea id="bug-report-details" value={details} onChange={event => setDetails(event.target.value)} maxLength={2000} rows={6} aria-describedby="bug-report-hint" />
        <p id="bug-report-hint" className="bug-report__hint">{details.length.toLocaleString()} of 2,000 characters. Do not include passwords, keys, tokens or other people’s personal information.</p>
        <p className="bug-report__status" role="status" aria-live="polite">{status && <span className={`is-${status.kind}`}>{status.text}</span>}</p>
        <footer>
          <button type="button" className="bug-report__secondary" onClick={close}>{status?.kind === 'sent' ? 'Close' : 'Cancel'}</button>
          <button type="submit" className="bug-report__primary" disabled={pending || summary.trim().length < 3}>{pending ? 'Sending…' : 'Send report'}</button>
        </footer>
      </form>
    </dialog>
  </>
}
