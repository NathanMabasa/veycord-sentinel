import { betterAuth } from 'better-auth'
import { twoFactor } from 'better-auth/plugins/two-factor'
import type { Pool } from 'pg'
import type { IdentityConfig } from './config.js'
import type { createVerificationMailer } from './email.js'

type VerificationMailer = NonNullable<ReturnType<typeof createVerificationMailer>>
type IdentityOptions = { allowSignup?: boolean; requireEmailVerification?: boolean; mailer?: VerificationMailer | null; onExistingUser?: (user: { id: string; email: string; name: string }) => Promise<void> }

/** Shared with the offline schema/bootstrap tool. Signup policy is explicit at each call site. */
export function makeIdentity(config: IdentityConfig, pool: Pool, options: IdentityOptions = {}) {
  const verify = options.requireEmailVerification ?? true
  const emailVerification = options.mailer ? {
    sendOnSignUp: true,
    // Safe to keep on: every send, from any path, goes through the per-address throttle below.
    sendOnSignIn: true,
    expiresIn: 60 * 60,
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url: verificationURL }: { user: { id: string; email: string; name: string }; url: string }) => {
      const token = new URL(verificationURL).searchParams.get('token')
      if (!token) throw new Error('Verification link could not be created')
      const url = new URL('/account', config.origin)
      url.hash = new URLSearchParams({ 'confirm-email': token }).toString()
      // Resends cannot flood an inbox: one every 5 minutes and 5 a day per account.
      if (!(await pool.query<{ ok: boolean }>('SELECT sentinel_identity.claim_verification_send($1) AS ok', [user.email])).rows[0]?.ok) return
      await options.mailer!.send(user.email, url.toString())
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
          // The password is already changed here, so the owner is told first and a full audit table only raises an alert.
          try { await options.mailer!.sendPasswordChanged(user.email) } catch { /* password changes must not be reverted if notification delivery fails */ }
          try { await pool.query('INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES($1,$2,true)', ['password.reset', user.id]) }
          catch { console.error(JSON.stringify({ level:'alert', event:'security_audit.write_failed', action:'password.reset', reason:'error' })) }
        },
      } : {}),
      ...(options.onExistingUser ? { onExistingUserSignUp: async ({ user }: { user: { id: string; email: string; name: string } }) => options.onExistingUser!(user) } : {}) },
    emailVerification,
    session: { expiresIn: 8 * 3600, disableSessionRefresh: true, freshAge: 300, cookieCache: { enabled: false }, additionalFields: {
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
