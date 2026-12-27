import { createHash } from 'node:crypto'

const TIMEOUT_MS = 2_000

/**
 * Asks haveibeenpwned.com whether a password is in a known leak. Only the first five characters of its SHA-1 hash are
 * sent, which hundreds of passwords share, and the answer is padded so that its size says nothing. When the list cannot
 * be reached the password is accepted: a service outside our control must never stop people from signing up or recovering.
 */
export async function isLeakedPassword(password: string): Promise<boolean> {
  const hash = createHash('sha1').update(password).digest('hex').toUpperCase()
  try {
    const response = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { 'Add-Padding': 'true', 'User-Agent': 'veycord-sentinel' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) { await response.body?.cancel(); return false }
    // Padding lines have a count of 0.
    return (await response.text()).split('\n').some(line => { const [end, count] = line.trim().split(':'); return end === hash.slice(5) && Number(count) > 0 })
  } catch { return false }
}
