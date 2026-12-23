import { useCallback, useSyncExternalStore } from 'react'

export type WorkspacePreferences = { defaultHours: 1 | 24 | 168 | 720; autoRefresh: boolean; reduceMotion: boolean; recentSearches: string[] }
type DisplayPreferences = Omit<WorkspacePreferences, 'recentSearches'>

const KEY = 'veycord.workspace.preferences.v1'
// Recent searches can name hosts, users and addresses, so they live in this tab only (sessionStorage) and
// belong to one signed-in person in one workspace. A different scope reads as empty and is overwritten.
const RECENT_KEY = 'veycord.workspace.recent.v1'
const EVENT = 'veycord:preferences'
const DEFAULTS: WorkspacePreferences = { defaultHours: 24, autoRefresh: false, reduceMotion: false, recentSearches: [] }
let scope = ''
// Used when the browser refuses storage (private browsing), so a choice still lasts for this page.
let memoryDisplay: DisplayPreferences | null = null
let cached: { raw: string | null; recentRaw: string | null; scope: string; value: WorkspacePreferences } | null = null

/** Browser-local display choices only. Nothing here is sent to the server or trusted for access decisions. */
export function parsePreferences(raw: string | null): DisplayPreferences {
  const { recentSearches: _ignored, ...defaults } = DEFAULTS
  if (!raw || raw.length > 4096) return defaults
  try {
    const value = JSON.parse(raw) as Partial<WorkspacePreferences>
    return {
      defaultHours: [1, 24, 168, 720].includes(value.defaultHours as number) ? value.defaultHours as WorkspacePreferences['defaultHours'] : defaults.defaultHours,
      autoRefresh: value.autoRefresh === true,
      reduceMotion: value.reduceMotion === true,
    }
  } catch {
    return defaults
  }
}

export function parseRecentSearches(raw: string | null, expectedScope: string): string[] {
  if (!raw || !expectedScope || raw.length > 4096) return []
  try {
    const value = JSON.parse(raw) as { scope?: unknown; items?: unknown }
    if (value.scope !== expectedScope || !Array.isArray(value.items)) return []
    return value.items.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 200).slice(0, 6)
  } catch {
    return []
  }
}

/** A short non-reversible tag for "this person in this workspace", so the raw email is never written to storage. */
export function searchScopeFor(email: string, workspaceId: string): string {
  let hash = 0x811c9dc5
  for (const char of `${email.toLowerCase()}|${workspaceId}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0
  return hash.toString(36)
}

function storage(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try { return window[kind] } catch { return null }
}

function read(): WorkspacePreferences {
  let raw: string | null = null, recentRaw: string | null = null
  try { raw = storage('localStorage')?.getItem(KEY) ?? null } catch { raw = null }
  try { recentRaw = storage('sessionStorage')?.getItem(RECENT_KEY) ?? null } catch { recentRaw = null }
  if (!cached || cached.raw !== raw || cached.recentRaw !== recentRaw || cached.scope !== scope) {
    cached = { raw, recentRaw, scope, value: { ...(memoryDisplay ?? parsePreferences(raw)), recentSearches: parseRecentSearches(recentRaw, scope) } }
  }
  return cached.value
}

function subscribe(listener: () => void) {
  window.addEventListener(EVENT, listener)
  window.addEventListener('storage', listener)
  return () => { window.removeEventListener(EVENT, listener); window.removeEventListener('storage', listener) }
}

export function readPreferences() { return typeof window === 'undefined' ? DEFAULTS : read() }

export function updatePreferences(patch: Partial<WorkspacePreferences>) {
  const { recentSearches, ...display } = { ...read(), ...patch }
  try { storage('localStorage')?.setItem(KEY, JSON.stringify(display)); memoryDisplay = null } catch { memoryDisplay = display }
  if (patch.recentSearches !== undefined && scope) {
    try { storage('sessionStorage')?.setItem(RECENT_KEY, JSON.stringify({ scope, items: recentSearches })) } catch { /* Storage refused: searches are simply not remembered. */ }
  }
  cached = null
  window.dispatchEvent(new Event(EVENT))
}

/** Called when the signed-in person or workspace is known; an empty scope means nobody is signed in. */
export function setSearchScope(next: string) {
  if (next === scope) return
  scope = next
  if (!next) clearRecentSearches()
  cached = null
  window.dispatchEvent(new Event(EVENT))
}

export function clearRecentSearches() {
  try { storage('sessionStorage')?.removeItem(RECENT_KEY) } catch { /* Nothing stored. */ }
  cached = null
  window.dispatchEvent(new Event(EVENT))
}

export function rememberSearch(query: string) {
  const value = query.trim()
  if (!value || !scope) return
  updatePreferences({ recentSearches: [value, ...read().recentSearches.filter(item => item !== value)].slice(0, 6) })
}

export function usePreferences(): [WorkspacePreferences, (patch: Partial<WorkspacePreferences>) => void] {
  const value = useSyncExternalStore(subscribe, readPreferences, () => DEFAULTS)
  return [value, useCallback((patch: Partial<WorkspacePreferences>) => updatePreferences(patch), [])]
}
