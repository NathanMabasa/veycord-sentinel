import { isPasswordCompromised } from 'better-auth/plugins/haveibeenpwned'

const TIMEOUT_MS = 2_000

/**
 * Asks haveibeenpwned.com whether a password is in a known leak. Only the first five characters of its SHA-1 hash are
 * sent, which hundreds of passwords share, and the answer is padded so that its size says nothing. When the list cannot
 * be reached the password is accepted: a service outside our control must never stop people from signing up or recovering.
 */
export async function isLeakedPassword(password: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  // The library sets no time limit of its own.
  const tooSlow = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), TIMEOUT_MS) })
  try {
    return await Promise.race([isPasswordCompromised(password), tooSlow])
  } catch { return false } finally { clearTimeout(timer) }
}
