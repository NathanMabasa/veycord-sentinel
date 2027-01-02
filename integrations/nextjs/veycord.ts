/**
 * Tells Veycord that a sign-in failed or worked. Your key says which app it is.
 * Give both functions the same text for the same account, so Veycord can notice a guessed password: the email address
 * your app has stored for it, or what was typed when no account matches. It never leaves your server, only a one-way code
 * made with your key does. Without it, failed sign-ins are still counted.
 * If you run your own Veycord server, it must be from 31 December 2026 or newer.
 * Call these on your server only, and do not make your visitor wait for them. They never throw.
 * They finish when the event has arrived or two tries have failed. A host that pauses your app between visitors,
 * such as Vercel, must know that: give them to after() or waitUntil(), or the last events can be lost.
 * The first event is sent at once. More that follow within seconds go together in one request, so an attack
 * on your app does not make it send a flood. At most 100 wait in memory.
 */
const SECONDS_BETWEEN = 7
const SECONDS_AFTER_A_PROBLEM = 60
const MOST_WAITING = 100
/** As many failures as the highest limit a workspace can set for a finding. */
const MOST_ALIKE = 25
const TRIES_TO_STAY_FOR = 2
const state = { waiting: new Array(), resting: false }

export async function reportFailedSignIn(account?: string): Promise<void> {
  await report({ event: 'A sign-in attempt failed', severity: 'medium', outcome: 'failure' }, 'login_failed', account)
}

/** Call it when the whole sign-in has worked, after any second step. Without an account it sends nothing. */
export async function reportSignIn(account: string): Promise<void> {
  if (typeof account !== 'string' || !account.trim()) return
  await report({ event: 'A sign-in succeeded', severity: 'low', outcome: 'success' }, 'login_succeeded', account)
}

async function report(what: { event: string; severity: string; outcome: string }, action: string, account?: string): Promise<void> {
  const { VEYCORD_URL, VEYCORD_KEY } = process.env
  if (!VEYCORD_URL || !VEYCORD_KEY) return
  const timestamp = new Date().toISOString()
  let person = {}
  if (typeof account === 'string' && account.trim()) {
    try { person = { personCode: await codeFor(account, VEYCORD_KEY) } } catch { /* The event still counts without a code. */ }
  }
  const event = { eventId: crypto.randomUUID(), timestamp, ...what, attributes: { category: 'authentication', action, ...person } }
  const finished = new Promise(done => state.waiting.push({ event, tries: 0, done }))
  makeRoom()
  if (!state.resting) void send()
  await finished
}

/** The same account always gives the same code. Only someone who holds your key can test a guess against it. */
async function codeFor(account: string, secret: string): Promise<string> {
  const text = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const code = await crypto.subtle.sign('HMAC', key, text.encode(account.trim().toLowerCase()))
  return Array.from(new Uint8Array(code), byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 32)
}

/**
 * The newest repeats make room first, then accounts that failed least. Otherwise a flood of made-up names could push out
 * the failures of the one account that is really being guessed, or the sign-in that worked.
 */
function makeRoom(): void {
  while (state.waiting.length > MOST_WAITING) {
    const names = state.waiting.map(item => `${item.event.outcome} ${item.event.attributes.personCode}`)
    const seen = new Map()
    for (const name of names) seen.set(name, (seen.get(name) ?? 0) + 1)
    const failures = names.filter(name => name.startsWith('failure'))
    const fewest = Math.min(...failures.map(name => seen.get(name)))
    let going = names.map(name => seen.get(name) > MOST_ALIKE).lastIndexOf(true)
    if (going < 0) going = names.findIndex(name => name.startsWith('failure') && seen.get(name) === fewest)
    state.waiting.splice(Math.max(going, 0), 1)[0].done()
  }
}

async function send(): Promise<void> {
  state.resting = true
  const sending = state.waiting.splice(0)
  let seconds = SECONDS_AFTER_A_PROBLEM
  let tryAgain = false
  let full = false
  try {
    const address = String(process.env.VEYCORD_URL)
    const url = URL.canParse(address) ? new URL('/api/collector/v1/events', address) : null
    // The key travels with the request, so it must be encrypted. Only your own computer may use plain HTTP.
    if (!url || (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname))) {
      console.warn('Nothing was sent to Veycord: VEYCORD_URL must start with https://')
    } else {
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
        headers: { authorization: `Bearer ${process.env.VEYCORD_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ events: sending.map(item => item.event) }),
      })
      if (response.ok) {
        seconds = SECONDS_BETWEEN
        // An unread answer can keep its connection open.
        response.body?.cancel().catch(() => {})
      } else {
        // 409 means that your workspace is full. It may make room, so at most 100 are kept.
        full = response.status === 409
        tryAgain = full || response.status === 408 || response.status === 429 || response.status >= 500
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
  if (tryAgain) {
    state.waiting = [...sending, ...state.waiting]
    makeRoom()
  }
  for (const item of sending) {
    item.tries += 1
    // An event that is still kept goes out later if your app is running then, but nothing stays awake for it.
    if (full || item.tries === TRIES_TO_STAY_FOR || !state.waiting.includes(item)) item.done()
  }
  const timer = setTimeout(() => {
    state.resting = false
    if (state.waiting.length > 0) void send()
  }, seconds * 1000)
  // Your app may still stop whenever it wants to.
  timer.unref?.()
}
