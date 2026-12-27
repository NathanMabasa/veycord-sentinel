/**
 * Tells Veycord that a sign-in failed. It sends the time, never who tried to sign in. Your key says which app it is.
 * If you run your own Veycord server, it must be from 27 December 2026 or newer.
 * Call it on your server only, and do not wait for it: it never throws and never holds up a sign-in.
 * The first one is sent at once. More that follow within seconds go together in one request, so an attack
 * on your app does not make it send a flood. At most 100 wait in memory, and the oldest make room.
 */
const SECONDS_BETWEEN = 7
const SECONDS_AFTER_A_PROBLEM = 60
const MOST_WAITING = 100
const state = { waiting: new Array(), resting: false }

export async function reportFailedSignIn(): Promise<void> {
  const { VEYCORD_URL, VEYCORD_KEY } = process.env
  if (!VEYCORD_URL || !VEYCORD_KEY) return
  state.waiting.push({
    eventId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    event: 'A sign-in attempt failed',
    severity: 'medium',
    outcome: 'failure',
    attributes: { category: 'authentication', action: 'login_failed' },
  })
  if (state.waiting.length > MOST_WAITING) state.waiting.shift()
  if (!state.resting) await send()
}

async function send(): Promise<void> {
  state.resting = true
  const events = state.waiting.splice(0)
  let seconds = SECONDS_AFTER_A_PROBLEM
  let tryAgain = false
  try {
    const url = new URL('/api/collector/v1/events', process.env.VEYCORD_URL)
    // The key travels with the request, so it must be encrypted. Only your own computer may use plain HTTP.
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      console.warn('Nothing was sent to Veycord: VEYCORD_URL must start with https://')
    } else {
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
        headers: { authorization: `Bearer ${process.env.VEYCORD_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ events }),
      })
      if (response.ok) {
        seconds = SECONDS_BETWEEN
        // An unread answer can keep its connection open.
        response.body?.cancel().catch(() => {})
      } else {
        // 409 means that your workspace is full. It may make room, so the newest 100 are kept.
        tryAgain = response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500
        const answer = await response.json().catch(() => null)
        console.warn(`Veycord did not accept the events (${response.status}). ${answer?.error?.message ?? ''}`)
      }
    }
  } catch (error) {
    tryAgain = true
    // Only the kind of error: its text could repeat a mistyped key.
    console.warn('Veycord could not be reached:', error instanceof Error ? error.name : 'unknown error')
  }
  // The same events keep their eventId, so Veycord never counts one twice.
  if (tryAgain) state.waiting = [...events, ...state.waiting].slice(-MOST_WAITING)
  const timer = setTimeout(() => {
    state.resting = false
    if (state.waiting.length > 0) void send()
  }, seconds * 1000)
  // Your app may still stop whenever it wants to.
  timer.unref?.()
}
