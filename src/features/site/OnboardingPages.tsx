import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BookOpen, Check, Copy, Download, ExternalLink, Github, ShieldCheck, Terminal } from 'lucide-react'
import { PageFrame } from './SitePages'
import { appConfig } from '../../config'
import { connectionCheckBatch, connectionCommand, connectionOrigin } from './connection-setup'
import './onboarding.css'

function CommandBlock({ title, value }: { title: string; value: string }) {
  const [status, setStatus] = useState({ value: '', message: '' })
  async function copy() {
    try { await navigator.clipboard.writeText(value); setStatus({ value, message: 'Copied to clipboard.' }) }
    catch { setStatus({ value, message: 'Clipboard unavailable. Select and copy the command below.' }) }
  }
  return <div className="setup-command">
    <div className="setup-command__heading"><h3>{title}</h3><button type="button" onClick={() => void copy()}><Copy size={16} />Copy command</button></div>
    <textarea aria-label={title} readOnly value={value} rows={Math.min(value.split('\n').length + 1, 17)} spellCheck={false} />
    <p className="setup-command__status" role="status">{status.value === value ? status.message : ''}</p>
  </div>
}

export function GetStartedPage() {
  const localCommands = `git clone ${appConfig.githubUrl}.git veycord-sentinel\ncd veycord-sentinel\nnpm ci\nnpm run dev`
  return <PageFrame eyebrow="GET STARTED" title="Learn first. Connect when you’re ready." lead="Try the sample shop and check supported project files in your browser. Monitoring site activity is a separate path that needs a private Veycord workspace and an explicit connection.">
    <div className="onboarding-paths">
      <section className="onboarding-path" aria-labelledby="workspace-path-title">
        <span className="onboarding-status">Start here</span><h2 id="workspace-path-title">Learn and check a sample web app</h2>
        <p>Explore TinyCart, then review a small set of supported project files in your browser. Selected source files stay in the current browser session; these focused checks are not a full security scan.</p>
        <ul><li><Check size={17} />No account needed for the sample</li><li><Check size={17} />Plain-English review prompts</li><li><Check size={17} />No code upload or automatic changes</li></ul>
        <Link className="button button-primary" to="/demo">Open the sample workspace <ArrowRight size={17} /></Link>
        <p className="onboarding-note">Sample computer activity is separate from the TinyCart learning checks.</p>
      </section>
      <section className="onboarding-path" id="self-host" aria-labelledby="self-host-title">
        <span className="onboarding-status">Account required</span><h2 id="self-host-title">Monitor connected activity</h2>
        <p>Send selected server-side events from a supported source to a private Sentinel workspace. Monitoring does not scan or repair your site code.</p>
        <ul><li><Check size={17} />Email confirmation before account access</li><li><Check size={17} />Authenticator setup before workspace access</li><li><Check size={17} />Signup availability is controlled by the installation</li></ul>
        <a className="button button-primary" href="https://app.veycordsentinel.com/account?mode=signup">Sign up or sign in <ArrowRight size={17} /></a>
        <p className="onboarding-note">If sign-up is closed, the account page explains how to request access. New accounts need email confirmation and MFA before workspace data is available.</p>
      </section>
      <section className="onboarding-path onboarding-path--self-host" aria-labelledby="self-host-run-title">
        <span className="onboarding-status">Open-source</span><h2 id="self-host-run-title">Run Veycord yourself</h2>
        <p>Host the application and PostgreSQL on infrastructure you control. Review the deployment guide and security limits before using real data.</p>
        <ul><li><Check size={17} />Apache-2.0 application source</li><li><Check size={17} />PostgreSQL storage and migrations</li><li><Check size={17} />No managed hosting implied</li></ul>
        <div className="onboarding-actions"><a className="button button-primary" href={appConfig.sourceZipUrl}><Download size={17} />Download source ZIP</a><a className="button button-dark-outline" href={appConfig.githubUrl} target="_blank" rel="noreferrer"><Github size={17} />View on GitHub</a></div>
        <p className="onboarding-note">Source code, not a managed SaaS account. Review the deployment and security gates before using real data.</p>
      </section>
    </div>
    <section className="onboarding-install" aria-labelledby="install-title">
      <div><h2 id="install-title">Connect runtime activity</h2><p>When you’re ready to monitor activity, keep the collector key on your application server. Send only selected events, using stable event IDs and a bounded retry queue.</p><ol><li>Ask an administrator to issue a source-bound credential.</li><li>Store it in the hosting platform’s server-side secrets.</li><li>Send a synthetic check, then verify it in the workspace.</li><li>Choose event fields and retention with your team.</li></ol>
        <div className="onboarding-actions"><a href={`${appConfig.githubUrl}/blob/main/docs/PRIVATE-WORKSPACE.md`} target="_blank" rel="noreferrer"><BookOpen size={17} />Private setup guide <ExternalLink size={14} /></a><Link to="/integrations">Browse integrations <ArrowRight size={16} /></Link></div>
      </div><CommandBlock title="Run locally" value={localCommands} />
    </section>
    <aside className="onboarding-boundary"><h2>Before using real security data</h2><p>Veycord is an early single-node service that you can use hosted or run yourself, and it is not yet production-ready. Each installation decides whether people can sign up or must be invited, and an administrator issues each collector credential. <Link to="/security">Read the security status</Link> and <Link to="/roadmap">release roadmap</Link> before onboarding users.</p></aside>
  </PageFrame>
}

const plannedSources = [
  ['WordPress activity', 'Alpha plugin', 'Send a small, privacy-minimized set of sign-in and site administration events to your private collector. This reports activity; it does not scan or repair WordPress.'],
  ['VPN connection activity', 'Candidate', 'A future connector could bring selected sign-in and connection records from a VPN you already use into Sentinel. This would monitor VPN activity; it would not provide a VPN service or route your internet traffic.'],
  ['Linux authentication logs', 'Parser planned', 'Normalize authentication fields into the HTTP event contract. No automatic file collector is included.'],
  ['Windows event logs', 'Collector planned', 'An established collector and reviewed event mappings are needed before automatic collection.'],
  ['Firewall and network logs', 'Parser planned', 'Vendor-specific formats and network-flow mappings need representative fixtures and validation.'],
  ['Cloud and GitHub audit logs', 'Connector planned', 'Provider permissions, revocation, pagination and retry behavior need dedicated adapters.'],
]

export function ConnectionsPage() {
  return <PageFrame eyebrow="INTEGRATIONS" title="Connect your web app to Veycord." lead="Send selected server-side security events into your private workspace. Connections report activity; they do not scan or repair application code.">
    <section className="connection-primary" aria-labelledby="http-connection-title">
      <div className="connection-primary__icon"><Terminal size={25} /></div><div><span className="onboarding-status">Available for self-hosted labs</span><h2 id="http-connection-title">Web app collector API</h2><p>Send selected, server-side event batches to your private Node/PostgreSQL installation. The source-bound credential can ingest only for its configured source; it cannot read events, findings, or cases.</p><p className="connection-contract">Up to 100 events and 256 KiB per batch · 10 requests per minute per credential · keep the key on your server.</p></div>
      <a className="button button-primary" href={`${appConfig.githubUrl}/blob/main/docs/WEB-APP-INTEGRATION.md`} target="_blank" rel="noreferrer">Connect a web app <ExternalLink size={15} /></a>
    </section>
    <section className="connection-primary" aria-labelledby="osv-connection-title">
      <div className="connection-primary__icon"><ShieldCheck size={25} /></div><div><span className="onboarding-status">Available for self-hosted labs</span><h2 id="osv-connection-title">Dependency vulnerability report</h2><p>Run OSV-Scanner on your build runner, then send its bounded JSON report to your workspace. Veycord checks reported CVE IDs against the CISA KEV catalog and keeps the scanner and catalog evidence together.</p><p className="connection-contract">CVE-to-KEV match · 100 vulnerability observations per scan · keep the source key in build-runner secrets.</p></div>
      <a className="button button-primary" href={`${appConfig.githubUrl}/blob/main/docs/OSV-SCANNER-INTEGRATION.md`} target="_blank" rel="noreferrer">Connect OSV-Scanner <ExternalLink size={15} /></a>
    </section>
    <section className="connection-roadmap" aria-labelledby="source-roadmap-title"><h2 id="source-roadmap-title">Application and infrastructure connections</h2><p>Start with the web app API or the lightweight WordPress plugin. Other connectors are planned and are not available yet.</p>
      <ul>{plannedSources.map(([name, status, description]) => <li key={name}><div><h3>{name}</h3><p>{description}</p></div><span className="onboarding-status">{status}</span></li>)}</ul>
    </section>
    <section className="connection-primary" id="wordpress" aria-labelledby="wordpress-connection-title"><div className="connection-primary__icon"><Download size={25}/></div><div><span className="onboarding-status">Plugin version 0.1.0</span><h2 id="wordpress-connection-title">WordPress plugin</h2><p>Keep a capped local activity history or connect this site to a private Sentinel collector. Sending stays off until the WordPress administrator enables it.</p><p className="connection-contract">PHP 7.4+ · WordPress 6.4+ · TLS verified · bounded local queue</p></div><a className="button button-primary" href="/downloads/veycord-sentinel-wordpress-0.1.0.zip" download>Download plugin ZIP <Download size={15}/></a></section>
    <div className="onboarding-actions"><Link to="/get-started#self-host"><Download size={17} />Download Sentinel</Link><a href={`${appConfig.githubUrl}/blob/main/docs/WORDPRESS-INTEGRATION.md`} target="_blank" rel="noreferrer">Read WordPress setup <ExternalLink size={14} /></a><Link to="/connections/http">View server setup guide <ArrowRight size={16} /></Link><a href={`${appConfig.githubUrl}/blob/main/docs/WEB-APP-INTEGRATION.md`} target="_blank" rel="noreferrer">Read the web app API guide <ExternalLink size={14} /></a></div>
  </PageFrame>
}

export function HttpSetupPage() {
  const [input, setInput] = useState('http://127.0.0.1:8787')
  const [origin, setOrigin] = useState('http://127.0.0.1:8787')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Commands use http://127.0.0.1:8787.')
  function configure(event: FormEvent) {
    event.preventDefault()
    const result = connectionOrigin(input.trim())
    if (result.origin === undefined) { setError(result.error); return }
    setOrigin(result.origin); setError(''); setStatus(`Commands updated for ${result.origin}.`)
  }
  function downloadSample() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(connectionCheckBatch(), null, 2) + '\n'], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = 'sentinel-connection-check.json'; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  return <PageFrame eyebrow="OPERATOR API" title="Check your private operator API." lead="This service key has operator access to the configured workspace. Use the source-bound collector credentials for application integrations instead. Generate the check commands here and run them only on your private machine.">
    <div className="connection-setup">
      <aside className="connection-setup__requirements"><h2>Before you start</h2><ul><li>A configured Node/PostgreSQL workspace</li><li>Your private operator key</li><li>Bash and curl on your machine</li></ul><a href={`${appConfig.githubUrl}/blob/main/docs/PRIVATE-WORKSPACE.md`} target="_blank" rel="noreferrer">Follow the private setup guide <ExternalLink size={14} /></a><p>This guide generates commands. Connection results come from your own server, not this public website.</p></aside>
      <div className="connection-setup__steps">
        <section aria-labelledby="origin-title"><h2 id="origin-title">1. Choose your server</h2><p>Use a private HTTPS origin, or loopback HTTP for a local synthetic lab.</p>
          <form onSubmit={configure} noValidate><label htmlFor="connection-origin">Sentinel server origin</label><div className="connection-origin-row"><input id="connection-origin" type="url" maxLength={200} value={input} onChange={event => setInput(event.target.value)} aria-describedby={error ? 'connection-origin-help connection-origin-error' : 'connection-origin-help'} aria-invalid={Boolean(error)} autoComplete="off" spellCheck={false} /><button className="button button-dark-outline" type="submit">Update commands</button></div><p id="connection-origin-help">Example: https://sentinel.example.org. Enter only the origin, without a key or API path.</p>{error && <p id="connection-origin-error" className="connection-error" role="alert">{error}</p>}<p className="connection-origin-status" role="status">{status}</p></form>
        </section>
        <section aria-labelledby="health-title"><h2 id="health-title">2. Check authenticated access</h2><p>Paste the private operator key when Bash prompts. The command keeps it out of the command arguments and shell history.</p><CommandBlock title="Check private API health" value={connectionCommand(origin, 'health')} /><p>A healthy configured store returns <code>{'{"data":{"status":"ok"}}'}</code>. A 401 means the operator key was not accepted.</p></section>
        <section aria-labelledby="check-event-title"><h2 id="check-event-title">3. Send one synthetic event</h2><p>Save the check file in the terminal's working directory. Its fixed event ID makes repeated submissions duplicate-safe.</p><button className="button button-dark-outline" type="button" onClick={downloadSample}><Download size={17} />Download check JSON</button><CommandBlock title="Send the synthetic check event" value={connectionCommand(origin, 'ingest')} /></section>
        <section aria-labelledby="verify-event-title"><h2 id="verify-event-title">4. Inspect the stored record</h2><p>Open <code>{origin}/workspace</code> in your private environment and search for <strong>Synthetic connection check</strong>. Verify its source and timestamp before mapping another event format.</p><p>Start with synthetic events, then review privacy, retention, workspace access, and your server's backup/restore path before using live application data.</p><div className="onboarding-actions"><Link to="/connections">All connection paths</Link><a href={`${appConfig.githubUrl}/blob/main/docs/PRIVATE-API.md`} target="_blank" rel="noreferrer">API contract <ExternalLink size={14} /></a></div></section>
      </div>
    </div>
  </PageFrame>
}
