import { Link } from 'react-router-dom'
import { appConfig } from '../../config'
import { ArrowRight, BookOpen, Bug, HardDrive, KeyRound, PlugZap, ShieldCheck, Sparkles, UserRound, Users } from 'lucide-react'
import FailedSignInSetting from './FailedSignInSetting'
import { usePreferences, type WorkspacePreferences } from './preferences'

const RANGES: [WorkspacePreferences['defaultHours'], string][] = [[1, 'Last hour'], [24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']]

type Place = 'ai' | 'firewall' | 'operations' | 'reports'

export default function SettingsView({ role, workspaceId, owner, onOpen, onReportBug }: { workspaceId: string; owner: boolean; onOpen: (view: Place) => void; role: 'admin' | 'analyst' | 'viewer' | null; onReportBug?: () => void }) {
  const [preferences, update] = usePreferences()
  const links = [
    { to: '/account', icon: UserRound, title: 'Profile and sign-in', text: 'Your name, email address and password.' },
    { to: '/account', icon: KeyRound, title: 'Two-step verification', text: 'Your authenticator app and recovery codes.' },
    { to: '/account#connections', icon: PlugZap, title: 'Connections', text: 'Connect a source and manage the keys that send events.' },
    ...(role === 'admin' ? [{ to: '/account', icon: Users, title: 'Team and invitations', text: 'Invite a colleague, change access or remove someone.' }] : []),
  ]
  const places: { open: Place; icon: typeof Bug; title: string; text: string }[] = [
    { open: 'ai', icon: Sparkles, title: 'Veycord AI', text: 'Plain-language explanations and a morning briefing. Off until an administrator turns it on.' },
    { open: 'firewall', icon: ShieldCheck, title: 'AI Firewall', text: 'See what was sent to the AI and what was hidden first.' },
    ...(role === 'admin' ? [{ open: 'operations' as const, icon: HardDrive, title: 'Operations', text: 'Storage, limits and the record of who did what.' }] : []),
    ...(owner ? [{ open: 'reports' as const, icon: Bug, title: 'Bug reports', text: 'Problems reported by the people who use this installation.' }] : []),
  ]
  return <div className="settings">
    <section className="settings-card" aria-labelledby="settings-account-title">
      <header><h2 id="settings-account-title">Account</h2></header>
      <ul className="settings-links">
        {links.map(({ to, icon: Icon, title, text }) => <li key={title}><Link to={to}><Icon size={18} aria-hidden="true" /><span><strong>{title}</strong><small>{text}</small></span><ArrowRight size={16} aria-hidden="true" /></Link></li>)}
      </ul>
    </section>

    <section className="settings-card" aria-labelledby="settings-workspace-title">
      <header><h2 id="settings-workspace-title">This workspace</h2></header>
      <ul className="settings-links">
        {places.map(({ open, icon: Icon, title, text }) => <li key={open}><button type="button" onClick={() => onOpen(open)}><Icon size={18} aria-hidden="true" /><span><strong>{title}</strong><small>{text}</small></span><ArrowRight size={16} aria-hidden="true" /></button></li>)}
      </ul>
    </section>

    {role === 'admin' && <FailedSignInSetting workspaceId={workspaceId} />}

    <section className="settings-card" aria-labelledby="settings-display-title">
      <header><h2 id="settings-display-title">This browser</h2><p>Saved on this device only.</p></header>
      <div className="settings-row">
        <div><label htmlFor="settings-range">Default event time range</label><small>Used when Events first loads.</small></div>
        <select id="settings-range" value={preferences.defaultHours} onChange={event => update({ defaultHours: Number(event.target.value) as WorkspacePreferences['defaultHours'] })}>
          {RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="settings-row">
        <div><span id="settings-refresh-label">Refresh the dashboard every minute</span><small>It pauses while the tab is hidden.</small></div>
        <button type="button" role="switch" className="settings-switch" aria-checked={preferences.autoRefresh} aria-labelledby="settings-refresh-label" onClick={() => update({ autoRefresh: !preferences.autoRefresh })}><span /></button>
      </div>
      <div className="settings-row">
        <div><span id="settings-motion-label">Reduce animation</span><small>Turns off the entrance on the attack map. Your device’s reduced motion setting is always respected.</small></div>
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
