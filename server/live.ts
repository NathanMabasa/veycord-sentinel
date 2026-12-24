/** `events` counts what was stored since this process started. `work` moves when a finding or case changed. */
export type LiveState = { version: string; events: number; work: number }
type Workspace = { events: number; work: number; waiting: Set<() => void> }

const HOLD_MS = 45_000
export const LIVE_LIMITS = { person: 8, workspace: 60, installation: 600 } as const
export const LIVE_VERSION = /^[0-9a-f]{8}\.\d{1,15}\.\d{1,15}$/

/**
 * Tells open screens that something changed, never what. The screen then reads it the ordinary way, so a mistake here
 * cannot show anyone data. Kept in memory, because one process both stores events and answers screens. A second process
 * would need a shared channel here, such as PostgreSQL NOTIFY.
 */
export function createLiveSignals(holdMs = HOLD_MS) {
  // The start time, so a screen notices a restart and can tell which of two answers is newer.
  const started = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0')
  const workspaces = new Map<string, Workspace>()
  const people = new Map<string, number>()
  let waiting = 0, closed = false
  const of = (id: string) => {
    let item = workspaces.get(id)
    if (!item) workspaces.set(id, item = { events: 0, work: 0, waiting: new Set() })
    return item
  }
  const state = ({ events, work }: Workspace): LiveState => ({ version: `${started}.${events}.${work}`, events, work })
  return {
    changed(workspaceId: string, change: { events?: number; work?: boolean }) {
      const item = of(workspaceId)
      item.events += change.events ?? 0
      if (change.work) item.work += 1
      for (const wake of [...item.waiting]) wake()
    },
    now: (workspaceId: string): string => state(of(workspaceId)).version,
    /** Answers at once when the screen is behind, otherwise at the next change or after the hold. Null: too many are waiting. */
    async wait(workspaceId: string, userId: string, seen: string | null, signal: AbortSignal): Promise<LiveState | null> {
      const item = of(workspaceId), theirs = people.get(userId) ?? 0
      if (closed || signal.aborted || seen !== state(item).version) return state(item)
      if (theirs >= LIVE_LIMITS.person || item.waiting.size >= LIVE_LIMITS.workspace || waiting >= LIVE_LIMITS.installation) return null
      people.set(userId, theirs + 1); waiting += 1
      await new Promise<void>(resolve => {
        const wake = () => {
          clearTimeout(timer); signal.removeEventListener('abort', wake)
          if (!item.waiting.delete(wake)) return
          waiting -= 1
          const left = (people.get(userId) ?? 1) - 1
          if (left > 0) people.set(userId, left); else people.delete(userId)
          resolve()
        }
        const timer = setTimeout(wake, holdMs)
        timer.unref()
        item.waiting.add(wake)
        signal.addEventListener('abort', wake)
      })
      return state(item)
    },
    /** Lets every waiting screen go, so a restart is not held up. */
    close() { closed = true; for (const item of workspaces.values()) for (const wake of [...item.waiting]) wake() },
  }
}
export type LiveSignals = ReturnType<typeof createLiveSignals>
