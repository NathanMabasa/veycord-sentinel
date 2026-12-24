import { useCallback, useEffect, useRef, useState } from 'react'
import { backgroundMark } from './activity'

export type Device = {
  id: string; hostName: string; platform: 'macos' | 'windows' | 'linux'; osVersion: string; agentVersion: string
  enrolledAt: string; approvedAt: string | null; revokedAt: string | null; lastSeenAt: string | null; lastRecordAt: string | null
  recordsLastDay: number; droppedEvents: number
  condition: 'waiting' | 'starting' | 'reporting' | 'no_records' | 'quiet' | 'revoked'; cause: 'full_disk_access' | 'daily_limit' | null
}
export type ProgramStart = { id: string; startedAt: string; path: string; commandLine: string; userName: string | null }
export type Reply<T> = { ok: true; data: T; page?: { nextCursor: string | null; from: string; to: string } } | { ok: false; code: string; message: string; denied?: boolean }

const UNREACHABLE = 'The server could not be reached. Check your connection and try again.'

/** Shorter than the time between refreshes. Otherwise the next one starts first and hides that a server has stopped answering. */
const READ_TIMEOUT_MS = 10_000

export async function send<T>(url: string, init: RequestInit, fallback: string, timeout = init.method ? 15_000 : READ_TIMEOUT_MS): Promise<Reply<T>> {
  try {
    const response = await fetch(url, { ...init, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(timeout) })
    const body = await response.json().catch(() => null) as { data?: T; page?: { nextCursor: string | null; from: string; to: string }; error?: { code?: string; message?: string } } | null
    if (response.ok && body && 'data' in body) return { ok: true, data: body.data as T, page: body.page }
    return { ok: false, denied: response.status === 401 || response.status === 403, code: body?.error?.code ?? '', message: response.status === 429 && !body?.error?.code?.startsWith('AI_') ? 'Too many requests. Wait a minute, then try again.' : body?.error?.message ?? fallback }
  } catch { return { ok: false, code: '', message: UNREACHABLE } }
}
export const scope = (workspaceId: string) => ({ Accept: 'application/json', 'x-veycord-workspace-id': workspaceId, ...backgroundMark() })

export const readDevices = <T,>(workspaceId: string, path = '') => send<T>(`/api/workspace/v1/endpoints${path}`, { headers: scope(workspaceId) }, 'Devices could not be loaded.')
export const changeDevices = <T,>(workspaceId: string, path: string) => send<T>(`/api/workspace/v1/endpoints${path}`, { method: 'POST', headers: scope(workspaceId) }, 'The change could not be made.')
export async function confirmAuthenticator(code: string): Promise<string | null> {
  const result = await fetch('/api/auth/two-factor/verify-totp', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, trustDevice: false }), signal: AbortSignal.timeout(15000) }).catch(() => null)
  if (!result) return UNREACHABLE
  if (result.status === 429) return 'Too many attempts. Wait a minute, then try again.'
  return result.ok ? null : 'That code was not accepted. Wait for the next code and try again.'
}

export const recordCount = (device: Device) => device.recordsLastDay > 10_000 ? 'Over 10,000' : device.recordsLastDay.toLocaleString()
const comparable = (name: string) => name.normalize('NFKC').replace(/[\s\p{C}]/gu, '').toLowerCase()
export const nameTaken = (device: Device, devices: Device[]) => devices.some(other => other.id !== device.id && other.condition !== 'revoked' && comparable(other.hostName) === comparable(device.hostName))

export const needsAttention = (device: Device) => device.condition === 'waiting' || device.condition === 'no_records' || device.condition === 'quiet'

/** Text from a device can hold invisible characters that reorder or hide what is shown, so they are spelled out. */
export const visible = (text: string) => text.replace(/\p{C}/gu, character => `\\u{${character.codePointAt(0)!.toString(16)}}`)

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1]]
export function ago(value: string | null, now: number) {
  if (!value) return 'Never'
  const seconds = Math.max(0, Math.round((now - Date.parse(value)) / 1000))
  const [unit, size] = UNITS.find(([, length]) => seconds >= length) ?? UNITS[3]
  return seconds < 5 ? 'just now' : new Intl.RelativeTimeFormat('en').format(-Math.floor(seconds / size), unit)
}

export type DeviceList = { state: 'loading' | 'ready' | 'failed'; enabled: boolean; devices: Device[]; loadedAt: number; problem: string; /** How often the server said this person may not read it. */ refused: number }

/** Kept fresh while the page is open, and slowly otherwise so the menu can show how many devices need someone. */
export function useDevices(workspaceId: string | null, open: boolean) {
  const [list, setList] = useState<DeviceList>({ state: 'loading', enabled: false, devices: [], loadedAt: Date.now(), problem: '', refused: 0 })
  const latest = useRef(0)
  const refresh = useCallback(async () => {
    if (!workspaceId) return
    const request = ++latest.current
    const reply = await readDevices<{ enabled: boolean; endpoints: Device[] }>(workspaceId)
    if (request !== latest.current) return
    // A failed refresh keeps the last list and says so. It must never look like an empty, healthy list.
    // When access has ended, the names must leave the screen.
    setList(current => reply.ok
      ? { ...current, state: 'ready', enabled: reply.data.enabled, devices: reply.data.endpoints, loadedAt: Date.now(), problem: '' }
      : { ...current, devices: reply.denied ? [] : current.devices, state: current.state === 'ready' && !reply.denied ? 'ready' : 'failed', problem: reply.message, refused: current.refused + (reply.denied ? 1 : 0) })
  }, [workspaceId])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, open ? 15_000 : 120_000)
    return () => clearInterval(timer)
  }, [refresh, open])
  return { list, refresh }
}
