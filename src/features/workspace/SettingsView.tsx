import { Link } from 'react-router-dom'
import { appConfig } from '../../config'
import { ArrowRight, BookOpen, Bug, KeyRound, PlugZap, ShieldCheck, Users } from 'lucide-react'
import FindingSettings from './FindingSettings'
import { usePreferences, type WorkspacePreferences } from './preferences'

const RANGES: [WorkspacePreferences['defaultHours'], string][] = [[1, 'Last hour'], [24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']]

export default function SettingsView({ role, workspaceId, onReportBug }: { workspaceId: string; role: 'admin' | 'analyst' | 'viewer' | null; onReportBug?: () => void }) {
  const [preferences, update] = usePreferences()
  const links = [
    { to: '/workspace#sources', icon: PlugZap, title: 'Connected apps and keys' },
    ...(role === 'admin' ? [{ to: '/account#team', icon: Users, title: 'Team' }] : []),
    { to: '/account#security', icon: KeyRound, title: 'Password and sign-in' },
  ]
  return <div className="settings">
    <section className="settings-card" aria-labelledby="settings-account-title">
      <header><h2 id="settings-account-title">Account</h2></header>
      <ul className="settings-links">
        {links.map(({ to, icon: Icon, title }) => <li key={title}><Link to={to}><Icon size={18} aria-hidden="true" /><strong>{title}</strong><ArrowRight size={16} aria-hidden="true" /></Link></li>)}
      </ul>
    </section>

    {role === 'admin' && <FindingSettings workspaceId={workspaceId} />}

    <section className="settings-card" aria-labelledby="settings-display-title">
      <header><h2 id="settings-display-title">This browser</h2></header>
      <div className="settings-row">
        <div><label htmlFor="settings-range">Events shown at first</label></div>
        <select id="settings-range" value={preferences.defaultHours} onChange={event => update({ defaultHours: Number(event.target.value) as WorkspacePreferences['defaultHours'] })}>
          {RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="settings-row">
        <div><span id="settings-live-label">Live updates</span></div>
        <button type="button" role="switch" className="settings-switch" aria-checked={preferences.liveUpdates} aria-labelledby="settings-live-label" onClick={() => update({ liveUpdates: !preferences.liveUpdates })}><span /></button>
      </div>
      <div className="settings-row">
        <div><span id="settings-motion-label">Reduce animation</span></div>
        <button type="button" role="switch" className="settings-switch" aria-checked={preferences.reduceMotion} aria-labelledby="settings-motion-label" onClick={() => update({ reduceMotion: !preferences.reduceMotion })}><span /></button>
      </div>
      <div className="settings-row">
        <div><span>Recent searches</span><small>{preferences.recentSearches.length ? `${preferences.recentSearches.length} kept in this tab until you close it or sign out.` : 'None kept.'}</small></div>
        <button type="button" className="settings-button" disabled={!preferences.recentSearches.length} onClick={() => update({ recentSearches: [] })}>Clear</button>
      </div>
    </section>

    <section className="settings-card" aria-labelledby="settings-help-title">
      <header><h2 id="settings-help-title">Help</h2></header>
      <ul className="settings-links">
        <li><a href={`${appConfig.websiteUrl}/docs`}><BookOpen size={18} aria-hidden="true" /><strong>Documentation</strong><ArrowRight size={16} aria-hidden="true" /></a></li>
        <li><a href={`${appConfig.websiteUrl}/security`}><ShieldCheck size={18} aria-hidden="true" /><strong>Security and limitations</strong><ArrowRight size={16} aria-hidden="true" /></a></li>
        {onReportBug && <li><button type="button" onClick={onReportBug}><Bug size={18} aria-hidden="true" /><strong>Report a bug</strong><ArrowRight size={16} aria-hidden="true" /></button></li>}
      </ul>
    </section>
  </div>
}
