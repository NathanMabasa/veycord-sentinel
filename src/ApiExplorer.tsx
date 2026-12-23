import { useState } from 'react'
import { Play, ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import './api-explorer.css'

type Endpoint = 'health' | 'events' | 'detections'
export default function ApiExplorer() {
  const [endpoint, setEndpoint] = useState<Endpoint>('events')
  const [query, setQuery] = useState('')
  const [response, setResponse] = useState('Run a request to inspect its JSON response.')
  const [status, setStatus] = useState<string>('Not requested')
  const [loading, setLoading] = useState(false)
  const params = new URLSearchParams({ limit: '5' })
  if (query.trim()) params.set('q', query.trim())
  const path = `/api/v1/${endpoint}${endpoint === 'events' ? `?${params}` : ''}`

  async function runRequest() {
    setLoading(true)
    setStatus('Loading…')
    try {
      // The public site is static files with no API behind it, so the sample API itself runs here, in the browser.
      const { app } = await import('../server/app')
      const result = await app.fetch(new Request(new URL(path, window.location.origin)))
      setResponse(JSON.stringify(await result.json(), null, 2))
      setStatus(`HTTP ${result.status} · ${result.ok ? 'Success' : 'Request rejected'}`)
    } catch {
      setStatus('Request unavailable')
      setResponse('The sample API could not be loaded. Check your connection, reload the page and try again.')
    } finally {
      setLoading(false)
    }
  }

  return <div className="api-explorer">
    <Link to="/docs" className="api-back"><ArrowLeft size={16} /> Back to documentation</Link>
    <div className="notice-block"><p><b>Sample data, read only</b><br />Requests on this page run inside your browser against fixed sample events. Nothing is sent to a server, and no logs are read. To call the same routes over HTTP, run Veycord on your computer.</p></div>
    <form className="api-request-form" onSubmit={event => { event.preventDefault(); void runRequest() }}>
      <label htmlFor="api-endpoint">Endpoint<select id="api-endpoint" value={endpoint} disabled={loading} onChange={event => setEndpoint(event.target.value as Endpoint)}><option value="events">Search sample events</option><option value="detections">List starter detections</option><option value="health">Check demo API status</option></select></label>
      <label htmlFor="api-query">Event search<input id="api-query" value={query} onChange={event => setQuery(event.target.value)} disabled={loading || endpoint !== 'events'} maxLength={120} placeholder="Try PowerShell or FIN-WS-042" /></label>
      <button className="button button-primary" type="submit" disabled={loading}><Play size={16} />{loading ? 'Running…' : 'Run request'}</button>
    </form>
    <div className="api-request-path"><b>GET</b><code>{path}</code></div>
    <div className="api-response-title"><h2>Response</h2><span role="status" aria-live="polite">{status}</span></div>
    <pre tabIndex={0} aria-label="API response"><code>{response}</code></pre>
    <details className="api-contract"><summary>Contract and limits</summary><p>Event search supports q, source, severity, from, to, limit, and cursor. The default page contains up to 50 events, with a maximum of 100. Search text is limited to 120 characters, and a paired time range to 31 days. Unknown or repeated parameters are rejected. Responses use no-store and nosniff headers. There are eight fixed events and four detection examples.</p><p>This sample API cannot receive events, change alerts or save cases, and it has no sign-in. Those belong to the private workspace. Demo cases and preferences are kept in this browser.</p></details>
  </div>
}
