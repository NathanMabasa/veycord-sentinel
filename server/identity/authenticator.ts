import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto'
import type { Pool, PoolClient } from 'pg'

type Key = Parameters<typeof symmetricEncrypt>[0]['key']
type Owner = { userId: string; sessionId: string }
type Change = Owner & { secret: string; codes: string[]; replaces: string; until: number }

const CHANGE_MS = 10 * 60_000
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const random = (length: number) => Array.from({ length }, () => LETTERS[randomInt(LETTERS.length)]).join('')
/** The same shapes Better Auth makes, because it checks these codes when someone signs in. */
const newCodes = () => Array.from({ length: 10 }, () => `${random(5)}-${random(5)}`)
const encryptCodes = (key: Key, codes: string[]) => symmetricEncrypt({ key, data: JSON.stringify(codes) })

function base32(text: string): string {
  const bits = [...Buffer.from(text)].map(byte => byte.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{1,5}/g) ?? []).map(part => BASE32[parseInt(part.padEnd(5, '0'), 2)]).join('')
}

function codeAt(secret: string, counter: number): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', secret).update(message).digest()
  return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
/** One step early or late is allowed, as at sign-in, because clocks differ. */
function matches(secret: string, code: string): boolean {
  if (!/^[0-9]{6}$/.test(code)) return false
  const now = Math.floor(Date.now() / 30_000)
  return [-1, 0, 1].map(step => timingSafeEqual(Buffer.from(codeAt(secret, now + step)), Buffer.from(code))).includes(true)
}

/**
 * Locks the authenticator, then checks again that this session still exists. A request that was already on its way when
 * its session was ended (by a password reset, or by the owner replacing the authenticator) must not change anything.
 */
async function whileSignedIn<T>(pool: Pool, owner: Owner, work: (client: PoolClient) => Promise<T | null>): Promise<T | null> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT 1 FROM sentinel_identity."twoFactor" WHERE "userId"=$1 FOR UPDATE', [owner.userId])
    // A statement of its own, so that it sees what was committed while the lock was awaited. It locks every session of
    // this person at once, because locking one and the rest later could deadlock with a password reset.
    const active = await client.query<{ id: string }>('SELECT id FROM sentinel_identity.session WHERE "userId"=$1 ORDER BY id FOR UPDATE', [owner.userId])
    const result = active.rows.some(row => row.id === owner.sessionId) ? await work(client) : null
    await client.query(result === null ? 'ROLLBACK' : 'COMMIT')
    return result
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error } finally { client.release() }
}

/** Null when the account has no working authenticator or the session has ended. */
export async function replaceRecoveryCodes(pool: Pool, key: Key, owner: Owner): Promise<string[] | null> {
  const codes = newCodes(), encrypted = await encryptCodes(key, codes)
  return whileSignedIn(pool, owner, async client => {
    const saved = await client.query('UPDATE sentinel_identity."twoFactor" SET "backupCodes"=$1 WHERE "userId"=$2 AND verified IS NOT FALSE', [encrypted, owner.userId])
    return saved.rowCount === 1 ? codes : null
  })
}

/**
 * Nothing is stored yet, so a change that is never finished leaves the old authenticator working. What the browser gets
 * to hold is encrypted, and only counts for this session, for ten minutes, and while the same authenticator is in use.
 */
export async function startAuthenticatorChange(pool: Pool, key: Key, owner: Owner, email: string): Promise<{ uri: string; change: string } | null> {
  const replaces = (await pool.query<{ secret: string }>('SELECT secret FROM sentinel_identity."twoFactor" WHERE "userId"=$1 AND verified IS NOT FALSE', [owner.userId])).rows[0]?.secret
  if (!replaces) return null
  const secret = random(32)
  const change: Change = { ...owner, secret, codes: newCodes(), replaces, until: Date.now() + CHANGE_MS }
  const issuer = 'Veycord Sentinel'
  const query = new URLSearchParams({ secret: base32(secret), issuer, digits: '6', period: '30' }).toString().replaceAll('+', '%20')
  return { uri: `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?${query}`, change: await symmetricEncrypt({ key, data: JSON.stringify(change) }) }
}

/** Saves the new authenticator once it has shown a right code, signs every other browser out and returns the new recovery codes. */
export async function finishAuthenticatorChange(pool: Pool, key: Key, owner: Owner, sealed: unknown, code: unknown): Promise<string[] | null> {
  if (typeof sealed !== 'string' || !sealed || sealed.length > 4096 || typeof code !== 'string') return null
  let change: Change
  try { change = JSON.parse(await symmetricDecrypt({ key, data: sealed })) as Change } catch { return null }
  if (change.userId !== owner.userId || change.sessionId !== owner.sessionId || !(change.until > Date.now()) || !matches(change.secret, code)) return null
  const secret = await symmetricEncrypt({ key, data: change.secret }), codes = await encryptCodes(key, change.codes)
  return whileSignedIn(pool, owner, async client => {
    // Matching the replaced secret means a change works once, and an older one can never bring back a lost phone.
    const saved = await client.query('UPDATE sentinel_identity."twoFactor" SET secret=$1,"backupCodes"=$2,"failedVerificationCount"=0,"lockedUntil"=NULL WHERE "userId"=$3 AND secret=$4 AND verified IS NOT FALSE', [secret, codes, owner.userId, change.replaces])
    if (saved.rowCount !== 1 || !(await client.query<{ ok: boolean }>('SELECT sentinel_identity.claim_totp_code($1,$2) AS ok', [owner.userId, code])).rows[0]?.ok) return null
    await client.query('DELETE FROM sentinel_identity.session WHERE "userId"=$1 AND id<>$2', [owner.userId, owner.sessionId])
    await client.query('UPDATE sentinel_identity.session SET "mfaVerifiedAt"=now() WHERE id=$1', [owner.sessionId])
    return change.codes
  })
}
