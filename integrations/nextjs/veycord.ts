/**
 * Tells Veycord that a sign-in failed. It sends the time and your app's name, never who tried to sign in.
 * Call it on your server only. It never throws, and it gives up after three seconds, so it cannot break a sign-in.
 */
export async function reportFailedSignIn(): Promise<void> {
  const { VEYCORD_URL, VEYCORD_KEY, VEYCORD_APP } = process.env
  if (!VEYCORD_URL || !VEYCORD_KEY || !VEYCORD_APP) return
  try {
    const url = new URL('/api/collector/v1/events', VEYCORD_URL)
    // The key travels with the request, so it must be encrypted. Only your own computer may use plain HTTP.
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      console.warn('Nothing was sent to Veycord: VEYCORD_URL must start with https://')
      return
    }
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
      headers: { authorization: `Bearer ${VEYCORD_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        events: [{
          eventId: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          event: 'A sign-in attempt failed',
          source: VEYCORD_APP,
          host: VEYCORD_APP,
          severity: 'medium',
          outcome: 'failure',
          attributes: { category: 'authentication', action: 'login_failed' },
        }],
      }),
    })
    if (!response.ok) console.warn(`Veycord did not accept the event (${response.status})`)
  } catch (error) {
    // Only the kind of error: its text could repeat a mistyped key.
    console.warn('Veycord could not be reached:', error instanceof Error ? error.name : 'unknown error')
  }
}
