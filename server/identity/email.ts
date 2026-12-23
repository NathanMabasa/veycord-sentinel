import type { IdentityConfig } from './config.js'

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]!))
}

export function createVerificationMailer(config: IdentityConfig, fetcher: typeof fetch = fetch) {
  const emailConfig = config.email
  if (!emailConfig) return null
  return {
    // No greeting name: it is typed by whoever signs up, and this message can reach any address.
    async send(email: string, url: string) {
      const verifyUrl = new URL(url)
      if (verifyUrl.origin !== config.origin || verifyUrl.pathname !== '/account' || !verifyUrl.hash.startsWith('#confirm-email=')) {
        throw new Error('Verification link rejected')
      }
      const safeUrl = escapeHtml(verifyUrl.toString())
      const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${emailConfig.accountId}/email/sending/send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${emailConfig.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: emailConfig.from,
          to: email,
          subject: 'Confirm your Veycord Sentinel email',
          text: `Hello,\n\nConfirm that you can receive email at this address by opening this link and pressing “Confirm email” on the Veycord Sentinel page:\n${verifyUrl}\n\nThis link expires in one hour. If you did not request an account, you can ignore this message.`,
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#17212d"><h1 style="font-size:22px">Confirm your email</h1><p>Hello,</p><p>Confirm that you can receive email at this address. The link opens Veycord Sentinel and asks you to confirm before activating the address.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#f56613;color:#111;text-decoration:none;border-radius:6px;font-weight:bold">Continue to email confirmation</a></p><p>This link expires in one hour. If you did not request an account, you can ignore this message.</p></div>`,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error('Confirmation email delivery failed')
      const result = await response.json() as { success?: boolean; result?: { delivered?: string[]; queued?: string[] } }
      if (result.success !== true || ![...(result.result?.delivered ?? []), ...(result.result?.queued ?? [])].some(address => address.toLowerCase() === email.toLowerCase())) {
        throw new Error('Confirmation email delivery failed')
      }
    },
    async sendPasswordReset(email: string, token: string) {
      if (!/^[A-Za-z0-9]{24}$/.test(token)) throw new Error('Password reset link rejected')
      const resetUrl = new URL('/account', config.origin)
      resetUrl.hash = new URLSearchParams({ 'reset-password': token }).toString()
      const safeUrl = escapeHtml(resetUrl.toString())
      const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${emailConfig.accountId}/email/sending/send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${emailConfig.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: emailConfig.from,
          to: email,
          subject: 'Reset your Veycord Sentinel password',
          text: `A password reset was requested for your Veycord Sentinel account. Set a new password using this one-time link within one hour:\n${resetUrl}\n\nIf you did not request this, ignore this email. Your password has not changed.`,
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#17212d"><h1 style="font-size:22px">Reset your password</h1><p>A password reset was requested for your Veycord Sentinel account.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#f56613;color:#111;text-decoration:none;border-radius:6px;font-weight:bold">Choose a new password</a></p><p>This one-time link expires in one hour. If you did not request this, ignore this email. Your password has not changed.</p></div>`,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error('Password reset email delivery failed')
      const result = await response.json() as { success?: boolean; result?: { delivered?: string[]; queued?: string[] } }
      if (result.success !== true || ![...(result.result?.delivered ?? []), ...(result.result?.queued ?? [])].some(address => address.toLowerCase() === email.toLowerCase())) throw new Error('Password reset email delivery failed')
    },
    async sendPasswordChanged(email: string) {
      const signInUrl = new URL('/account', config.origin).toString()
      const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${emailConfig.accountId}/email/sending/send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${emailConfig.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: emailConfig.from,
          to: email,
          subject: 'Your Veycord Sentinel password was changed',
          text: `Your Veycord Sentinel password was changed. If you made this change, no action is needed. If you did not, contact your installation administrator immediately.\n${signInUrl}`,
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#17212d"><h1 style="font-size:22px">Your password was changed</h1><p>Your Veycord Sentinel password was changed. If you made this change, no action is needed. If you did not, contact your installation administrator immediately.</p><p><a href="${escapeHtml(signInUrl)}">Open Veycord Sentinel</a></p></div>`,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error('Password change notice delivery failed')
      const result = await response.json() as { success?: boolean; result?: { delivered?: string[]; queued?: string[] } }
      if (result.success !== true || ![...(result.result?.delivered ?? []), ...(result.result?.queued ?? [])].some(address => address.toLowerCase() === email.toLowerCase())) throw new Error('Password change notice delivery failed')
    },
    // Sent instead of revealing to the person signing up that the address already has an account.
    async sendExistingAccount(email: string, name: string) {
      const signInUrl = new URL('/account', config.origin).toString()
      const safeName = escapeHtml(name.slice(0, 100))
      const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${emailConfig.accountId}/email/sending/send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${emailConfig.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: emailConfig.from,
          to: email,
          subject: 'You already have a Veycord Sentinel account',
          text: `Hello ${name},\n\nSomeone tried to create a Veycord Sentinel account with this email address, but you already have one. Sign in here:\n${signInUrl}\n\nIf this was not you, no action is needed: no new account was created and your password was not changed.`,
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#17212d"><h1 style="font-size:22px">You already have an account</h1><p>Hello ${safeName},</p><p>Someone tried to create a Veycord Sentinel account with this email address, but you already have one.</p><p><a href="${escapeHtml(signInUrl)}" style="display:inline-block;padding:12px 18px;background:#f56613;color:#111;text-decoration:none;border-radius:6px;font-weight:bold">Sign in</a></p><p>If this was not you, no action is needed: no new account was created and your password was not changed.</p></div>`,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error('Account notice delivery failed')
    },
    async sendUptimeAlert(email: string, message: { subject: string; lines: string[] }) {
      const workspaceUrl = new URL('/workspace', config.origin).toString()
      const footer = 'You get this because you are an administrator of a Veycord Sentinel workspace that watches this website.'
      const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${emailConfig.accountId}/email/sending/send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${emailConfig.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: emailConfig.from,
          to: email,
          subject: message.subject,
          text: `${message.lines.join('\n\n')}\n\nOpen your workspace: ${workspaceUrl}\n\n${footer}`,
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#17212d"><h1 style="font-size:22px">${escapeHtml(message.subject)}</h1>${message.lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')}<p><a href="${escapeHtml(workspaceUrl)}">Open your workspace</a></p><p style="font-size:13px;color:#5b6673">${footer}</p></div>`,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error('Uptime alert delivery failed')
      const result = await response.json() as { success?: boolean; result?: { delivered?: string[]; queued?: string[] } }
      if (result.success !== true || ![...(result.result?.delivered ?? []), ...(result.result?.queued ?? [])].some(address => address.toLowerCase() === email.toLowerCase())) throw new Error('Uptime alert delivery failed')
    },
  }
}
