# Connect a web application (self-hosted alpha)

Send selected server-side security events from your application to your private Veycord Sentinel collector. The collector is ingest-only and uses a source-bound credential; keep the credential on the application server. Never put it in browser JavaScript, a mobile app, a page builder, or public source control.

This provides event monitoring, not code review. Sentinel does not currently scan your repository, test your deployed routes, find every vulnerability, or apply fixes. See [WordPress integration](WORDPRESS-INTEGRATION.md) for the WordPress adapter.

The quickest way is **Get started** in your workspace: it creates the key and shows the finished code for Next.js, Express, Laravel or WordPress with your own values filled in. The same files are in [`integrations/`](../integrations). The Next.js and Express files never hold up a sign-in: the first event goes at once, later ones go together at most every seven seconds, 100 wait in memory at most, and after a problem they rest for a minute. Events still in memory are lost if your app stops. A host that pauses your app between visitors, such as Vercel, must know that work is left: give `reportFailedSignIn(email)` and `reportSignIn(email)` to `after()` (Next.js 15.1 or newer) or `waitUntil()`. The app then stays awake until the events have arrived, usually seven seconds at most, or until two tries have failed, about two minutes. Allow the function at least 15 seconds, or 130 seconds if a failed first try must not lose events. Files copied before January 2027 do not do this, so copy the file again if your app runs on such a host. If your sign-in code has `await reportFailedSignIn()`, replace that too, because it would now make your visitor wait.

Give both functions the same text for the same account: the email address your app has stored for it, or what was typed when no account matches. Otherwise guesses at a user name and a sign-in by email address look like two people. The text never leaves your server: the file sends the first 32 characters of an HMAC-SHA256 made with your Veycord key, as `personCode`. Veycord keeps only a hash of that key, so its database alone cannot turn a code back into an address. Whoever runs the Veycord server receives the key with every request, so they could test whether a code belongs to an address they already suspect. The code can still count as personal information, so mention it in your own privacy notice. With it, a sign-in that works after repeated failures raises VC-009 (see [the detection rules](DETECTION-RULES.md)). Files copied before this change keep working but report failures only: copy the file again and add `reportSignIn`. Every sign-in that works is then one stored event. A new key gives new codes, so failures before it are not linked to sign-ins after it.

The steps below are for everything else.

## Setup

1. Install the private self-hosted Sentinel workspace and enable the collector as described in [collector setup](COLLECTORS.md).
2. Issue a collector credential for a source slug such as `webapp-production`. Store the one-time credential in the hosting platform's server-side secret manager or environment configuration.
3. Send only security events you have chosen to collect to `POST https://<your-sentinel-host>/api/collector/v1/events` using `Authorization: Bearer <collector-token>` and `Content-Type: application/json`.
4. On a server from 27 December 2026 or newer you can leave `source` and `host` out: the key already says which app is sending. Older servers refuse events without them, so update the server before you copy the newer files. A refusal says which field to change.
5. Keep event IDs stable across retries. Search the accepted event in your private Sentinel workspace.

## Node.js example

Run this only on a trusted server process. Adapt the hook to your application's own authentication or security event handlers. Do not forward every request or the full application log by default.

```js
import { randomUUID } from 'node:crypto'

const sentinelOrigin = process.env.VEYCORD_SENTINEL_ORIGIN
const sentinelToken = process.env.VEYCORD_SENTINEL_TOKEN

export async function reportFailedSignIn({ eventId = randomUUID(), occurredAt = new Date() } = {}) {
  if (!sentinelOrigin || !sentinelToken) throw new Error('Sentinel collector is not configured')
  const endpoint = new URL('/api/collector/v1/events', sentinelOrigin)
  if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname)) {
    throw new Error('Use HTTPS except for local loopback development')
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      authorization: `Bearer ${sentinelToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      events: [{
        eventId,
        timestamp: occurredAt.toISOString(),
        event: 'A sign-in attempt failed',
        source: 'webapp-production',
        host: 'app.example.org',
        severity: 'medium',
        outcome: 'failure',
        attributes: {
          application: 'webapp',
          category: 'authentication',
          action: 'login_failed',
        },
      }],
    }),
  })

  if (response.status === 202) return
  if (response.status === 429 || response.status >= 500) {
    // Queue for bounded retry with the same eventId and honor Retry-After.
    throw new Error(`Temporary Sentinel response: ${response.status}`)
  }
  throw new Error(`Sentinel rejected the event: ${response.status}`)
}
```

## Limits and data handling

- One request can contain 1–100 events and no more than 256 KiB of UTF-8 JSON. Do not gzip requests.
- Collector credentials are source-bound and cannot read alerts or cases. Workspace identity comes from Sentinel's server configuration.
- Authentication/authorization failures, login names, email addresses, IP addresses, session IDs, cookies, request bodies, tokens, passwords, and full URLs can contain personal or secret data. Exclude them by default; add fields only after deciding why they are needed and setting retention/access controls.
- The current receiver has a per-credential allowance of 10 requests per minute. Batch events and use bounded backoff; keep IDs stable to make retries duplicate-safe. Event IDs are scoped by workspace and source.
- A `202` means the database transaction committed the batch. It does not mean an independent queue, HA, or external alert notification is configured.
- The private API resolves each collector credential to one workspace and enforces that scope in PostgreSQL. Issue a separate credential for each workspace. This is locally tested; hosted deployment, limits, privacy/operations controls and independent review remain gated.

Never let a web page or mobile client call this endpoint directly. Those environments cannot keep the credential secret, and public event producers can fill or poison the workspace. Send events from your server through a reviewed, bounded queue or job path.
