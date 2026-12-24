import { Link } from 'react-router-dom'
import { appConfig } from '../../config'
import { ArrowRight, BookOpen, Bug, KeyRound, PlugZap, UserRound, Users } from 'lucide-react'
import FailedSignInSetting from './FailedSignInSetting'
import { usePreferences, type WorkspacePreferences } from './preferences'

const RANGES: [WorkspacePreferences['defaultHours'], string][] = [[1, 'Last hour'], [24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']]

export default function SettingsView({ role, workspaceId, onReportBug }: { workspaceId: string; role: 'admin' | 'analyst' | 'viewer' | null; onReportBug?: () => void }) {
  const [preferences, update] = usePreferences()
  const links = [
    { to: '/account', icon: UserRound, title: 'Profile and sign-in', text: 'Your name, email address and password.' },
    { to: '/account', icon: KeyRound, title: 'Two-step verification', text: 'Your authenticator app and recovery codes.' },
    { to: '/account#connections', icon: PlugZap, title: 'Connections', text: 'Connect a source and manage the keys that send events.' },
    ...(role === 'admin' ? [{ to: '/account', icon: Users, title: 'Team and invitations', text: 'Invite a colleague, change access or remove someone.' }] : []),
  ]
  return <div className="settings">
    <section className="settings-card" aria-labelledby="settings-account-title">
      <header><h2 id="settings-account-title">Account</h2></header>
      <ul className="settings-links">
        {links.map(({ to, icon: Icon, title, text }) => <li key={title}><Link to={to}><Icon size={18} aria-hidden="true" /><span><strong>{title}</strong><small>{text}</small></span><ArrowRight size={16} aria-hidden="true" /></Link></li>)}
      </ul>
    </section>

    {role === 'admin' && <FailedSignInSetting workspaceId={workspaceId} />}

    <section className="settings-card" aria-labelledby="settings-display-title">
      <header><h2 id="settings-display-title">This browser</h2><p>Saved on this device only.</p></header>
      <div className="settings-row">
        <div><label htmlFor="settings-range">Default event time range</label><small>Used when Events and Overview first load.</small></div>
        <select id="settings-range" value={preferences.defaultHours} onChange={event => update({ defaultHours: Number(event.target.value) as WorkspacePreferences['defaultHours'] })}>
          {RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="settings-row">
        <div><span id="settings-refresh-label">Refresh the overview every minute</span><small>Starts live refresh when you open Overview. It pauses while the tab is hidden.</small></div>
        <button type="button" role="switch" className="settings-switch" aria-checked={preferences.autoRefresh} aria-labelledby="settings-refresh-label" onClick={() => update({ autoRefresh: !preferences.autoRefresh })}><span /></button>
      </div>
      <div className="settings-row">
        <div><span id="settings-motion-label">Reduce animation</span><small>Turns off the panel entrance. Your device’s reduced motion setting is always respected.</small></div>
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
        <li><a href={`${appConfig.websiteUrl}/docs`}><BookOpen size={18} aria-hidden="true" /><span><strong>Documentation</strong><small>Connect sources, read findings and manage cases.</small></span><ArrowRight size={16} aria-hidden="true" /></a></li>
        {onReportBug && <li><button type="button" onClick={onReportBug}><Bug size={18} aria-hidden="true" /><span><strong>Report a bug</strong><small>Goes to the installation owner. Do not include passwords or keys.</small></span><ArrowRight size={16} aria-hidden="true" /></button></li>}
      </ul>
    </section>
  </div>
}
