const KEY = 'veycord.signup.waiting.v1'
const HOUR = 3_600_000

/**
 * The address of a sign-up that still waits for its code. Phones often reload a page after a visit to the mail app,
 * which would lose the code screen. Only this tab keeps it, for an hour, and never the password.
 */
export function rememberSignup(email: string | null) {
  try { if (email) sessionStorage.setItem(KEY, JSON.stringify({ email, at: Date.now() })); else sessionStorage.removeItem(KEY) } catch { /* Storage can be blocked. The code screen can still be opened by hand. */ }
}
export function pendingSignup(): string | null {
  try {
    const { email, at } = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as { email?: unknown; at?: unknown }
    if (typeof email === 'string' && email.length <= 254 && typeof at === 'number' && Date.now() - at < HOUR) return email
  } catch { /* Something else wrote it. */ }
  rememberSignup(null)
  return null
}
