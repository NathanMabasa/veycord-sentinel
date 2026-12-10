import { betterAuth } from 'better-auth'
import { twoFactor } from 'better-auth/plugins/two-factor'
import type { Pool } from 'pg'
import type { IdentityConfig } from './config.js'
import type { createVerificationMailer } from './email.js'

type VerificationMailer = NonNullable<ReturnType<typeof createVerificationMailer>>
type IdentityOptions = { allowSignup?: boolean; requireEmailVerification?: boolean; mailer?: VerificationMailer | null }

/** Shared with the offline schema/bootstrap tool. Signup policy is explicit at each call site. */
export function makeIdentity(config: IdentityConfig, pool: Pool, options: IdentityOptions = {}) {
  const verify = options.requireEmailVerification ?? true
  const emailVerification = options.mailer ? {
    sendOnSignUp: true,
    sendOnSignIn: true,
    expiresIn: 60 * 60,
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url: verificationURL }: { user: { id: string; email: string; name: string }; url: string }) => {
      const token = new URL(verificationURL).searchParams.get('token')
      if (!token) throw new Error('Verification link could not be created')
      const url = new URL('/account', config.origin)
      url.hash = new URLSearchParams({ 'confirm-email': token }).toString()
      await options.mailer!.send(user.email, user.name, url.toString())
    },
    afterEmailVerification: async (user: { id: string; email: string }) => {
      await pool.query('SELECT sentinel_identity.redeem_reserved_signup_invite($1,$2)', [user.id, user.email])
    },
  } : undefined
  return betterAuth({
    appName: 'Veycord Sentinel', baseURL: config.origin, basePath: '/api/auth', secret: config.secret,
    database: pool, trustedOrigins: [config.origin], telemetry: { enabled: false }, logger: { disabled: true },
    emailAndPassword: { enabled: true, disableSignUp: !options.allowSignup, requireEmailVerification: verify, autoSignIn: !verify, minPasswordLength: 14, maxPasswordLength: 128, revokeSessionsOnPasswordReset: true },
    emailVerification,
    session: { expiresIn: 8 * 3600, disableSessionRefresh: true, freshAge: 300, cookieCache: { enabled: false }, additionalFields: {
      mfaVerifiedAt: { type: 'date', required: false, input: false },
      lastActiveAt: { type: 'date', required: true, input: false, defaultValue: () => new Date() },
    } },
    advanced: { useSecureCookies: config.origin.startsWith('https:'), cookiePrefix: 'veycord', defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' }, ipAddress: { ipAddressHeaders: [], disableIpTracking: true } },
    // The identity service enforces per-client, per-account and route budgets before Better Auth runs. Without a
    // client address the built-in limiter would share one bucket across every user, and giving it the address
    // would also store it on each session.
    rateLimit: { enabled: false },
    plugins: [twoFactor({ issuer: 'Veycord Sentinel', skipVerificationOnEnable: false, twoFactorCookieMaxAge: 300 })],
  })
}
