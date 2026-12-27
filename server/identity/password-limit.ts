import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Pool } from 'pg'

/**
 * Wrong passwords allowed in a day. The per-minute budgets stop a burst; these stop someone who guesses slowly or from
 * many networks. A stranger can use up `account`, so a browser that finished a sign-in before has its own allowance, and
 * a password reset by email clears it.
 */
export const PASSWORD_LIMITS = { account: 50, browser: 20, 'signed-in': 20 } as const
type Kind = keyof typeof PASSWORD_LIMITS
export type PasswordBucket = { key: string; limit: number; address: string | null }

const keyed = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest('hex')
const addressKey = (secret: string, email: string) => keyed(secret, `password failures for\n${email}`)
const bucket = (secret: string, kind: Kind, id: string, email?: string): PasswordBucket => ({ key: keyed(secret, `password failures\n${kind}\n${id}`), limit: PASSWORD_LIMITS[kind], address: email === undefined ? null : addressKey(secret, email) })

export const signedInBucket = (secret: string, userId: string) => bucket(secret, 'signed-in', userId)

/**
 * Each of these sends an email, so one account must not be able to use up the emails of everyone. With an address, a
 * password reset clears the count: someone who got in must not leave the owner unable to replace the authenticator.
 */
export const SIGN_IN_CHANGES_PER_DAY = 10
export const signInChangeBucket = (secret: string, userId: string, what: 'changes' | 'new-browser' | 'recovery-code', email?: string): PasswordBucket => ({ key: keyed(secret, `sign-in changes\n${what}\n${userId}`), limit: SIGN_IN_CHANGES_PER_DAY, address: email === undefined ? null : addressKey(secret, email.toLowerCase()) })

const KNOWN_BROWSER = /^([A-Za-z0-9_-]{22})\.([a-f0-9]{64})$/
const cookieName = (origin: string) => `${origin.startsWith('https:') ? '__Host-' : ''}veycord_known`
const proof = (secret: string, email: string, id: string) => keyed(secret, `known browser\n${email}\n${id}`)

function knownBrowser(request: Request, origin: string, secret: string, email: string): string | null {
  const values = (request.headers.get('cookie') ?? '').split(';').map(pair => pair.trim()).filter(pair => pair.startsWith(`${cookieName(origin)}=`))
  const parts = values.length === 1 ? KNOWN_BROWSER.exec(values[0].slice(cookieName(origin).length + 1)) : null
  return parts && timingSafeEqual(Buffer.from(parts[2]), Buffer.from(proof(secret, email, parts[1]))) ? parts[1] : null
}

/** The cookie never signs anyone in. It only says which allowance this browser uses for this address. */
export function signInBucket(request: Request, origin: string, secret: string, address: string): PasswordBucket {
  const email = address.trim().toLowerCase()
  const browser = knownBrowser(request, origin, secret, email)
  return browser ? bucket(secret, 'browser', `${email}\n${browser}`, email) : bucket(secret, 'account', email, email)
}

/** Set once the authenticator was accepted, so a stolen password alone never makes a browser known. */
export function knownBrowserCookie(request: Request, origin: string, secret: string, email: string): string | null {
  if (knownBrowser(request, origin, secret, email)) return null
  const id = randomBytes(16).toString('base64url')
  return `${cookieName(origin)}=${id}.${proof(secret, email, id)}; Path=/; Max-Age=${90 * 86400}; HttpOnly; SameSite=Strict${origin.startsWith('https:') ? '; Secure' : ''}`
}

/** Counted before the password is checked, so simultaneous guesses cannot slip past the limit. */
export async function claimPasswordAttempt(pool: Pool, { key, limit, address }: PasswordBucket): Promise<boolean> {
  return (await pool.query<{ allowed: boolean }>(`INSERT INTO sentinel_identity.password_failures AS f (bucket,attempts,address_key) VALUES ($1,1,$3)
    ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN f.started_at<now()-interval '1 day' THEN 1 ELSE LEAST(f.attempts+1,$2::int+1) END,
      started_at=CASE WHEN f.started_at<now()-interval '1 day' THEN now() ELSE f.started_at END
    RETURNING attempts<=$2::int AS allowed`, [key, limit, address])).rows[0].allowed
}

/** The password was right, or was never checked, so the attempt does not count. Earlier wrong ones still do. */
export async function returnPasswordAttempt(pool: Pool, { key }: PasswordBucket): Promise<void> {
  await pool.query('UPDATE sentinel_identity.password_failures SET attempts=GREATEST(attempts-1,0) WHERE bucket=$1', [key])
}

/** For every browser that tried this address. */
export async function clearPasswordFailures(pool: Pool, secret: string, email: string): Promise<void> {
  await pool.query('DELETE FROM sentinel_identity.password_failures WHERE address_key=$1', [addressKey(secret, email.toLowerCase())])
}

export async function purgePasswordFailures(pool: Pool): Promise<void> {
  for (let batch = 0; batch < 20; batch++) {
    const deleted = await pool.query("DELETE FROM sentinel_identity.password_failures WHERE bucket IN (SELECT bucket FROM sentinel_identity.password_failures WHERE started_at<now()-interval '1 day' ORDER BY started_at LIMIT 5000 FOR UPDATE SKIP LOCKED)")
    if ((deleted.rowCount ?? 0) < 5000) return
  }
}
