import { createHmac, randomInt } from 'node:crypto'
import type { Pool } from 'pg'
import type { createVerificationMailer } from './email.js'

/** Keyed, so a copy of the database cannot be searched for the code, and tied to one address. */
export const hashSignupCode = (secret: string, email: string, code: string) => createHmac('sha256', secret).update(`sign-up code\n${email.toLowerCase()}\n${code}`).digest('hex')

/**
 * Sends a new code to a waiting account whose row is already committed. Callers do not wait for it, because the time it
 * takes would reveal which addresses are waiting. It never rejects: failures are recorded for the operator.
 */
export async function sendSignupCode(pool: Pool, secret: string, mailer: Pick<NonNullable<ReturnType<typeof createVerificationMailer>>, 'sendCode'>, user: { id: string; email: string }) {
  try {
    // One email every 5 minutes and 5 a day for each address. That also limits guesses at the code.
    if (!(await pool.query<{ ok: boolean }>('SELECT sentinel_identity.claim_verification_send($1) AS ok', [user.email])).rows[0]?.ok) return
    const code = String(randomInt(100_000_000)).padStart(8, '0')
    if (!(await pool.query<{ ok: boolean }>('SELECT sentinel_identity.issue_signup_code($1,$2) AS ok', [user.id, hashSignupCode(secret, user.email, code)])).rows[0]?.ok) throw new Error('Code could not be stored')
    await mailer.sendCode(user.email, code)
  } catch {
    await pool.query('INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES($1,$2,false)', ['sign-up.confirmation_email', user.id]).catch(() => undefined)
  }
}
