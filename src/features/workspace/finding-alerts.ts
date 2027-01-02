import { useCallback, useEffect, useRef, useState } from 'react'
import { scope, send } from './devices'

export type EmailLevel = 'medium' | 'high' | 'off'
export type FindingAlert = { id: string; ruleId: string; name: string; severity: 'high' | 'medium'; source: string; firstSeenAt: string; lastSeenAt: string; count: number; unread: boolean; emailedAt: string | null; emailCount: number }
export type FindingAlertData = { emailAlerts: boolean; level: EmailLevel; weekly: boolean; alerts: FindingAlert[]; unread: number }
export type FindingAlerts = { data: FindingAlertData | null; refresh: () => Promise<void> }

const API = '/api/workspace/v1/finding-alerts'
const json = (workspaceId: string) => ({ ...scope(workspaceId), 'Content-Type': 'application/json' })
export const readAlerts = (workspaceId: string) => send<FindingAlertData>(API, { headers: scope(workspaceId) }, 'This setting could not be loaded.')
export const saveEmailLevel = (workspaceId: string, level: EmailLevel) => send<{ level: EmailLevel }>(API, { method: 'PATCH', headers: json(workspaceId), body: JSON.stringify({ level }) }, 'This setting could not be saved.')
export const saveWeekly = (workspaceId: string, weekly: boolean) => send<{ weekly: boolean }>(API, { method: 'PATCH', headers: json(workspaceId), body: JSON.stringify({ weekly }) }, 'This setting could not be saved.')
export const markFindingsRead = (workspaceId: string, until: string) => send<{ read: boolean }>(`${API}/read`, { method: 'POST', headers: json(workspaceId), body: JSON.stringify({ until }) }, 'Alerts could not be marked as read.')

/** Asks again when `changed` does, and every minute in case the live connection is down. */
export function useFindingAlerts(workspaceId: string | null, changed: string | null): FindingAlerts {
  const [data, setData] = useState<FindingAlertData | null>(null)
  const latest = useRef(0)
  const refresh = useCallback(async () => {
    if (!workspaceId) return
    const request = ++latest.current
    const reply = await readAlerts(workspaceId)
    if (request !== latest.current) return
    if (reply.ok) setData(reply.data)
    else if (reply.denied) setData(null)
  }, [workspaceId])
  useEffect(() => { void refresh() }, [refresh, changed])
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 60_000)
    return () => clearInterval(timer)
  }, [refresh])
  return { data, refresh }
}
