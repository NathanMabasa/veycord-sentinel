type TurnstileResponse = { success?: boolean; hostname?: string; action?: string }

export async function verifySignupChallenge(token: unknown, secret: string, hostname: string, action = 'signup', fetcher: typeof fetch = fetch): Promise<boolean> {
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) return false
  try {
    const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return false
    const result = await response.json() as TurnstileResponse
    return result.success === true && result.hostname === hostname && result.action === action
  } catch { return false }
}
