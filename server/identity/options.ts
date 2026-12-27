import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { hashPassword } from 'better-auth/crypto'
import { twoFactor } from 'better-auth/plugins/two-factor'
import type { Pool } from 'pg'
import type { IdentityConfig } from './config.js'
import type { createVerificationMailer } from './email.js'
import { clearPasswordFailures } from './password-limit.js'
import { sendSignupCode } from './signup-code.js'

type VerificationMailer = NonNullable<ReturnType<typeof createVerificationMailer>>
export type IdentityOptions = { allowSignup?: boolean; requireEmailVerification?: boolean; selfService?: boolean; mailer?: VerificationMailer | null; onExistingUser?: (user: { id: string; email: string; name: string }) => Promise<void>; confirmation?: { password?: string; reached: boolean; decline?: boolean; declined?: boolean; invitation?: { workspace: string; invitedBy: string | null } } }

/** Within what NIST SP 800-63B-4 suggests for sign-ins with an authenticator: at most an hour away and a day in all. */
export const SESSION_HOURS = 12
export const SESSION_IDLE = '1 hour'

/** Shared with the offline schema/bootstrap tool. Signup policy is explicit at each call site. */
export function makeIdentity(config: IdentityConfig, pool: Pool, options: IdentityOptions = {}) {
  const verify = options.requireEmailVerification ?? true
  // Without a nonce, "allowed" is false only for a self-service account that is still waiting for confirmation.
  const isWaitingSelfService = async (email: string) => (await pool.query<{ waiting: boolean }>('SELECT NOT sentinel_identity.open_signup_confirmation_allowed($1,NULL) AS waiting', [email])).rows[0].waiting
  const emailVerification = options.mailer ? {
    // Better Auth calls this before it commits the new account, so a code could not be stored yet. The service sends the
    // first code itself, once the account is recorded.
    sendOnSignUp: !options.selfService,
    // Safe to keep on: every send, from any path, goes through the per-address throttle below.
    sendOnSignIn: true,
    expiresIn: 60 * 60,
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url: verificationURL }: { user: { id: string; email: string; name: string; createdAt: Date }; url: string }) => {
      // Only invited people get a link: they may open it on another device, and choose their password there.
      if (await isWaitingSelfService(user.email)) return void sendSignupCode(pool, config.secret, options.mailer!, user)
      // A resend can arrive in the moment between saving an account and recording what kind it is. The sign-up in progress
      // sends the first message itself, so a new account with no invitation and no workspace gets nothing here.
      if (!options.allowSignup && Date.now() - new Date(user.createdAt).getTime() < 10_000
        && !(await pool.query('SELECT 1 FROM sentinel_identity.pending_invitation($1) UNION ALL SELECT 1 FROM sentinel_identity.memberships WHERE user_id=$1', [user.id])).rowCount) return
      // Resends cannot flood an inbox: one every 5 minutes and 5 a day per account.
      if (!(await pool.query<{ ok: boolean }>('SELECT sentinel_identity.claim_verification_send($1) AS ok', [user.email])).rows[0]?.ok) return
      const token = new URL(verificationURL).searchParams.get('token')
      if (!token) throw new Error('Verification link could not be created')
      const url = new URL('/account', config.origin)
      url.hash = new URLSearchParams({ 'confirm-email': token }).toString()
      // Not awaited: a slow or failing mail service would otherwise answer differently for an address that has a sign-up
      // waiting, which reveals it. The failure is recorded for the operator instead.
      void options.mailer!.send(user.email, url.toString()).catch(() => pool.query('INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES($1,$2,false)', ['sign-up.confirmation_email', user.id])).catch(() => undefined)
    },
    // Runs once the link's signature is valid and before the address is marked confirmed. The person who received the
    // email sets the password, because someone else may have filled in the form.
    beforeEmailVerification: async (user: { id: string; email: string }) => {
      if (options.confirmation) options.confirmation.reached = true
      // Never sent a link, and a link would skip the check that the same browser signed up.
      if (await isWaitingSelfService(user.email)) throw new APIError('BAD_REQUEST', { message: 'This account is confirmed with a code' })
      if (options.confirmation?.decline) {
        options.confirmation.declined = (await pool.query<{ ok: boolean }>('SELECT sentinel_identity.remove_unconfirmed_invitee($1) AS ok', [user.id])).rows[0]?.ok === true
        throw new APIError('BAD_REQUEST', { message: 'The invitation was declined' })
      }
      if (options.confirmation && !options.confirmation.password) {
        const invitation = (await pool.query<{ workspace_name: string; invited_by: string | null }>('SELECT workspace_name,invited_by FROM sentinel_identity.pending_invitation($1)', [user.id])).rows[0]
        if (invitation) options.confirmation.invitation = { workspace: invitation.workspace_name, invitedBy: invitation.invited_by }
      }
      if (!options.confirmation?.password) throw new APIError('BAD_REQUEST', { code: 'PASSWORD_REQUIRED', message: 'Choose a password to confirm this account' })
      // One statement, so when the same link is used twice at once only the first password is saved.
      const updated = await pool.query(`WITH confirmed AS (UPDATE sentinel_identity."user" SET "emailVerified"=true,"updatedAt"=now() WHERE id=$2 AND NOT "emailVerified" RETURNING id)
        UPDATE sentinel_identity.account a SET password=$1,"updatedAt"=now() FROM confirmed WHERE a."userId"=confirmed.id AND a."providerId"='credential'`, [await hashPassword(options.confirmation.password), user.id])
      if (updated.rowCount !== 1) throw new APIError('BAD_REQUEST', { message: 'The account could not be confirmed' })
    },
    afterEmailVerification: async (user: { id: string; email: string }) => {
      await pool.query('SELECT sentinel_identity.redeem_reserved_signup_invite($1,$2)', [user.id, user.email])
      await pool.query('SELECT sentinel_identity.provision_open_signup_workspace($1,$2)', [user.id, user.email])
    },
  } : undefined
  return betterAuth({
    appName: 'Veycord Sentinel', baseURL: config.origin, basePath: '/api/auth', secret: config.secret,
    database: pool, trustedOrigins: [config.origin], telemetry: { enabled: false }, logger: { disabled: true },
    // Reset links and other verification identifiers are bearer secrets; a database read must not yield usable ones.
    verification: { storeIdentifier: 'hashed' },
    emailAndPassword: { enabled: true, disableSignUp: !options.allowSignup, requireEmailVerification: verify, autoSignIn: !verify, minPasswordLength: 14, maxPasswordLength: 128, resetPasswordTokenExpiresIn: 3600, revokeSessionsOnPasswordReset: true,
      ...(options.mailer ? {
        sendResetPassword: async ({ user, token }: { user: { id: string; email: string; emailVerified: boolean }; token: string }) => {
          if (!user.emailVerified) return
          const allowed = (await pool.query<{ ok: boolean }>('SELECT sentinel_identity.claim_password_reset_send($1) AS ok', [user.email])).rows[0]?.ok
          if (!allowed) return
          // Runs in the background, where failures are otherwise silent: record a delivery outage for operators.
          try { await options.mailer!.sendPasswordReset(user.email, token) } catch { await pool.query('INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES($1,$2,false)', ['password.reset_email', user.id]).catch(() => undefined) }
        },
        onPasswordReset: async ({ user }: { user: { id: string; email: string } }) => {
          await pool.query('DELETE FROM sentinel_identity.session WHERE "userId"=$1', [user.id])
          // Whoever received the email owns the account, so wrong guesses by others no longer hold them back.
          try { await clearPasswordFailures(pool, config.secret, user.email) } catch { /* the count ends by itself within a day */ }
          // The password is already changed here, so the owner is told first and a full audit table only raises an alert.
          try { await options.mailer!.sendPasswordChanged(user.email) } catch { /* password changes must not be reverted if notification delivery fails */ }
          try { await pool.query('INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES($1,$2,true)', ['password.reset', user.id]) }
          catch { console.error(JSON.stringify({ level:'alert', event:'security_audit.write_failed', action:'password.reset', reason:'error' })) }
        },
      } : {}),
      ...(options.onExistingUser ? { onExistingUserSignUp: async ({ user }: { user: { id: string; email: string; name: string } }) => options.onExistingUser!(user) } : {}) },
    emailVerification,
    session: { expiresIn: SESSION_HOURS * 3600, disableSessionRefresh: true, freshAge: 300, cookieCache: { enabled: false }, additionalFields: {
      mfaVerifiedAt: { type: 'date', required: false, input: false },
      lastActiveAt: { type: 'date', required: true, input: false, defaultValue: () => new Date() },
    } },
    advanced: {
      // Email goes out after the sign-up transaction commits, so a slow mail API never holds the capacity lock
      // and new and existing addresses take the same time to answer.
      backgroundTasks: { handler: (task: Promise<unknown>) => { void task.catch(() => {}) } },
      useSecureCookies: config.origin.startsWith('https:'), cookiePrefix: 'veycord', defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' }, ipAddress: { ipAddressHeaders: [], disableIpTracking: true } },
    // The identity service enforces per-client, per-account and route budgets before Better Auth runs. Without a
    // client address the built-in limiter would share one bucket across every user, and giving it the address
    // would also store it on each session.
    rateLimit: { enabled: false },
    plugins: [twoFactor({ issuer: 'Veycord Sentinel', skipVerificationOnEnable: false, twoFactorCookieMaxAge: 300 })],
  })
}
