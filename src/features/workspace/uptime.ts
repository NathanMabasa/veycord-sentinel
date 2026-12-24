import { useCallback, useEffect, useRef, useState } from 'react'
import { CHECK_REASONS, isCheckReason } from '../../../server/uptime/reasons'
import { scope, send } from './devices'

export type Outage = { startedAt: string; endedAt: string | null; reason: string; status: number | null }
export type Monitor = {
  id: string; url: string; host: string; state: 'waiting' | 'up' | 'failing' | 'down'; createdAt: string; lastCheckedAt: string | null; lastMs: number | null
  certificateExpiresAt: string | null; days: { day: string; checks: number; downChecks: number }[]; outages: Outage[]
}
export type Alert = { id: string; monitorId: string; host: string; kind: 'down' | 'up' | 'certificate'; createdAt: string; unread: boolean; outage: Outage | null; certificateExpiresAt: string | null; emailedAt: string | null; emailCount: number }
type UptimeData = { enabled: boolean; emailAlerts: boolean; monitors: Monitor[]; alerts: Alert[]; unread: number }
export type Uptime = { data: UptimeData | null; loadedAt: number; problem: string; refused: number; refresh: () => Promise<void> }

const API = '/api/workspace/v1/uptime'
export const addMonitor = (workspaceId: string, url: string) => send<{ id: string }>(`${API}/monitors`, { method: 'POST', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }, 'The website could not be added.')
export const removeMonitor = (workspaceId: string, id: string) => send<{ removed: boolean }>(`${API}/monitors/${id}`, { method: 'DELETE', headers: scope(workspaceId) }, 'The website could not be removed.')
export const markRead = (workspaceId: string, newest: string) => send<{ read: boolean }>(`${API}/alerts/read`, { method: 'POST', headers: { ...scope(workspaceId), 'Content-Type': 'application/json' }, body: JSON.stringify({ newest }) }, 'Alerts could not be marked as read.')

/** Runs on every page, because the bell has to notice an outage wherever someone is working. */
export function useUptime(workspaceId: string | null, open: boolean): Uptime {
  const [state, setState] = useState<{ data: UptimeData | null; loadedAt: number; problem: string; refused: number }>({ data: null, loadedAt: Date.now(), problem: '', refused: 0 })
  const latest = useRef(0)
  const refresh = useCallback(async () => {
    if (!workspaceId) return
    const request = ++latest.current
    const reply = await send<UptimeData>(API, { headers: scope(workspaceId) }, 'Websites could not be loaded.')
    if (request !== latest.current) return
    setState(current => reply.ok ? { ...current, data: reply.data, loadedAt: Date.now(), problem: '' } : { ...current, data: reply.denied ? null : current.data, problem: reply.message, refused: current.refused + (reply.denied ? 1 : 0) })
  }, [workspaceId])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, open ? 30_000 : 60_000)
    return () => clearInterval(timer)
  }, [refresh, open])
  return { ...state, refresh }
}

const DAY = 86_400_000
/** Websites are checked every five minutes. Much longer than that, and an old "Up" would be a guess. */
export const isStale = (monitor: Monitor, now: number) => now - Date.parse(monitor.lastCheckedAt ?? monitor.createdAt) > 15 * 60_000
export const why = (outage: Outage) => `${isCheckReason(outage.reason) ? CHECK_REASONS[outage.reason] : CHECK_REASONS.connection}${outage.status ? ` (HTTP ${outage.status})` : ''}`
export const daysLeft = (value: string, now: number) => Math.floor((Date.parse(value) - now) / DAY)
export function availability(monitor: Monitor): string | null {
  const checks = monitor.days.reduce((sum, day) => sum + day.checks, 0), down = monitor.days.reduce((sum, day) => sum + day.downChecks, 0)
  // Rounded down, so any outage at all keeps the figure below 100%.
  return checks ? `${(Math.floor((1 - down / checks) * 10_000) / 100).toFixed(down ? 2 : 0)}%` : null
}
export function lastThirtyDays(monitor: Monitor, now: number) {
  const known = new Map(monitor.days.map(day => [day.day, day]))
  return Array.from({ length: 30 }, (_, index) => {
    const day = new Date(now - (29 - index) * DAY).toISOString().slice(0, 10)
    return { day, checks: known.get(day)?.checks ?? 0, downChecks: known.get(day)?.downChecks ?? 0 }
  })
}
export function duration(from: string, to: number): string {
  const minutes = Math.max(1, Math.round((to - Date.parse(from)) / 60_000))
  const parts: [number, string][] = [[Math.floor(minutes / 1440), 'd'], [Math.floor(minutes / 60) % 24, 'h'], [minutes % 60, 'min']]
  return parts.filter(([count]) => count > 0).slice(0, 2).map(([count, unit]) => `${count} ${unit}`).join(' ')
}
export function moment(value: string, now: number): string {
  const date = new Date(value), today = new Date(now).toDateString() === date.toDateString()
  return new Intl.DateTimeFormat(undefined, today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date)
}
/** People type "example.com". Assume the secure address, as browsers do. */
export const withScheme = (typed: string) => /^[a-z][a-z0-9+.-]*:/i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`
export const shortAddress = (monitor: Monitor) => { const url = new URL(monitor.url); return url.pathname === '/' && !url.search ? monitor.host : `${monitor.host}${url.pathname}${url.search}` }
