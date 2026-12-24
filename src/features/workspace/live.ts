import { useEffect, useRef, useState } from 'react'

export type LiveState = { version: string; events: number; work: number }
export type Live = { state: LiveState | null; /** How often the server said this person may not read it. */ refused: number }

const GAP_MS = 3_000
/** Longer than the server holds a request, so only a broken connection reaches it. */
const TIMEOUT_MS = 60_000

const start = (version: string) => version.slice(0, version.indexOf('.'))
/** Events stored since a list was read. After a restart the server counts from zero, and all of those are newer than the list. */
export function newEvents(readAt: string | null, live: LiveState | null): number {
  if (!readAt || !live) return 0
  if (start(readAt) === start(live.version)) return Math.max(0, live.events - Number(readAt.split('.')[1]))
  return start(readAt) > start(live.version) ? 0 : live.events
}
/** Whether a key says more than one already shown. A list can be read after the last signal, so it may be the newer of the two. */
export function isAhead(key: string | null, shown: string | null): boolean {
  if (!key) return false
  if (!shown) return true
  return start(key) === start(shown) ? Number(key.split('.')[1]) > Number(shown.split('.')[1]) : start(key) > start(shown)
}
/** Changes when a finding or case did, and when the server restarted, because then a change may have been missed. */
export const workKey = (version: string | null | undefined) => version ? `${start(version)}.${version.split('.')[2]}` : null
export const eventsKey = (version: string | null | undefined) => version ? `${start(version)}.${version.split('.')[1]}` : null

export const retryAfterFailure = (failures: number, spread = Math.random()) => Math.min(60_000, 5_000 * 2 ** Math.min(failures - 1, 4)) + Math.round(spread * 3_000)

async function ask(workspaceId: string, seen: string | null, stop: AbortSignal): Promise<LiveState | 'refused' | null> {
  const request = new AbortController(), end = () => request.abort()
  const timer = setTimeout(end, TIMEOUT_MS)
  stop.addEventListener('abort', end)
  try {
    const response = await fetch(`/api/workspace/v1/live${seen ? `?since=${seen}` : ''}`, {
      // Always marked as background: a waiting screen is not a person at work, so it never keeps a sign-in alive.
      headers: { Accept: 'application/json', 'x-veycord-workspace-id': workspaceId, 'x-veycord-background': '1' }, cache: 'no-store', credentials: 'same-origin', signal: request.signal,
    })
    if (response.status === 401 || response.status === 403) return 'refused'
    return response.ok ? (await response.json() as { data: LiveState }).data : null
  } catch { return null } finally { clearTimeout(timer); stop.removeEventListener('abort', end) }
}

const pause = (ms: number, stop: AbortSignal) => new Promise<void>(resolve => {
  const end = () => { clearTimeout(timer); stop.removeEventListener('abort', end); resolve() }
  const timer = setTimeout(end, ms)
  stop.addEventListener('abort', end)
})
const visible = (stop: AbortSignal) => new Promise<void>(resolve => {
  const look = () => {
    if (document.visibilityState !== 'visible' && !stop.aborted) return
    document.removeEventListener('visibilitychange', look); stop.removeEventListener('abort', look); resolve()
  }
  document.addEventListener('visibilitychange', look); stop.addEventListener('abort', look); look()
})

/** Waits for the server to say that something changed. A hidden tab stops asking, so many open tabs cost nothing. */
export function useLive(workspaceId: string | null): Live {
  const [live, setLive] = useState<Live>({ state: null, refused: 0 })
  useEffect(() => {
    if (!workspaceId) return
    const controller = new AbortController(), stop = controller.signal
    void (async () => {
      let seen: string | null = null, failures = 0
      while (!stop.aborted) {
        await visible(stop)
        const reply = await ask(workspaceId, seen, stop)
        if (stop.aborted) return
        if (reply === 'refused') { setLive(current => ({ ...current, refused: current.refused + 1 })); await pause(60_000, stop); continue }
        if (!reply) { await pause(retryAfterFailure(++failures), stop); continue }
        failures = 0
        if (reply.version !== seen) { seen = reply.version; setLive(current => ({ ...current, state: reply })) }
        await pause(GAP_MS, stop)
      }
    })()
    return () => controller.abort()
  }, [workspaceId])
  return live
}

/** Follows a value straight away, then at most once per gap, so a busy hour cannot use up someone's reading limit. */
export function usePaced<T>(value: T, gapMs: number): T {
  const [shown, setShown] = useState(value)
  const last = useRef(0)
  useEffect(() => {
    if (Object.is(value, shown)) return
    const timer = setTimeout(() => { last.current = performance.now(); setShown(value) }, Math.max(0, last.current ? last.current + gapMs - performance.now() : 0))
    return () => clearTimeout(timer)
  }, [value, shown, gapMs])
  return shown
}
