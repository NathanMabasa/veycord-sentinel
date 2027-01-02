import type { FindingMessage } from '../finding-alerts.js'
import type { UptimeMessage } from '../uptime/message.js'
import type { IdentityConfig } from './config.js'
import { renderEmail, type EmailContent } from './email-layout.js'

export function createVerificationMailer(config: IdentityConfig, fetcher: typeof fetch = fetch) {
  const emailConfig = config.email
  if (!emailConfig) return null

  async function deliver(to: string, subject: string, text: string, content: EmailContent, failure: string) {
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${emailConfig!.accountId}/email/sending/send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emailConfig!.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: emailConfig!.from, to, subject, text, html: renderEmail(config.origin, content) }),
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error(failure)
    const result = await response.json() as { success?: boolean; result?: { delivered?: string[]; queued?: string[] } }
    if (result.success !== true || ![...(result.result?.delivered ?? []), ...(result.result?.queued ?? [])].some(address => address.toLowerCase() === to.toLowerCase())) throw new Error(failure)
  }

  return {
    // No greeting name: it is typed by whoever signs up, and this message can reach any address.
    async send(email: string, url: string) {
      const verifyUrl = new URL(url)
      if (verifyUrl.origin !== config.origin || verifyUrl.pathname !== '/account' || !verifyUrl.hash.startsWith('#confirm-email=')) {
        throw new Error('Verification link rejected')
      }
      const link = verifyUrl.toString()
      await deliver(email, 'Confirm your Veycord Sentinel email',
        `Hello,\n\nConfirm that you can receive email at this address by opening this link and pressing “Confirm email” on the Veycord Sentinel page:\n${link}\n\nThis link expires in one hour. If you did not request an account, you can ignore this message.`,
        { heading: 'Confirm your email', preview: 'Confirm this address to finish signing up. The link expires in one hour.', paragraphs: ['Confirm that you can receive email at this address. The next page asks you to press “Confirm email”.'],
          action: { label: 'Confirm email', url: link, showUrl: true }, note: 'This link expires in one hour.', reason: 'You get this because someone used this address to create a Veycord Sentinel account. If that was not you, you can ignore this message.' },
        'Confirmation email delivery failed')
    },
    async sendCode(email: string, code: string) {
      if (!/^[0-9]{8}$/.test(code)) throw new Error('Confirmation code rejected')
      // Opened from a phone's mail app, this is a new page, so it says which screen it needs.
      const pageUrl = new URL('/account?mode=code', config.origin).toString()
      const paragraphs = ['Type this code on the page where you signed up. It works for 15 minutes, in the browser you used.']
      const reason = 'You get this because someone used this address to create a Veycord Sentinel account. If that was not you, ignore this message and do not give the code to anyone. We never ask for it by phone, email or chat.'
      await deliver(email, 'Confirm your Veycord Sentinel email', `Your confirmation code is ${code}\n\n${paragraphs[0]}\n${pageUrl}\n\n${reason}`,
        { heading: 'Confirm your email', preview: 'Your code is inside. It works for 15 minutes.', paragraphs, code, action: { label: 'Open Veycord Sentinel', url: pageUrl }, reason },
        'Confirmation email delivery failed')
    },
    async sendPasswordReset(email: string, token: string) {
      if (!/^[A-Za-z0-9]{24}$/.test(token)) throw new Error('Password reset link rejected')
      const resetUrl = new URL('/account', config.origin)
      resetUrl.hash = new URLSearchParams({ 'reset-password': token }).toString()
      const link = resetUrl.toString()
      await deliver(email, 'Reset your Veycord Sentinel password',
        `A password reset was requested for your Veycord Sentinel account. Set a new password using this one-time link within one hour:\n${link}\n\nIf you did not request this, ignore this email. Your password has not changed.`,
        { heading: 'Reset your password', preview: 'Choose a new password. The link works once and expires in one hour.', paragraphs: ['Someone asked to reset the password for your account. If that was you, choose a new one now.'],
          action: { label: 'Choose a new password', url: link, showUrl: true }, note: 'This link works once and expires in one hour. Changing your password signs you out everywhere.', reason: 'If you did not ask for this, ignore this email. Your password has not changed.' },
        'Password reset email delivery failed')
    },
    async sendPasswordChanged(email: string) {
      const signInUrl = new URL('/account', config.origin).toString()
      await deliver(email, 'Your Veycord Sentinel password was changed',
        `Your Veycord Sentinel password was changed. If you made this change, no action is needed. If you did not, contact your installation administrator immediately.\n${signInUrl}`,
        { heading: 'Your password was changed', preview: 'If this was not you, contact your administrator now.', paragraphs: ['If you made this change, there is nothing more to do.', 'If you did not, contact your installation administrator immediately.'],
          action: { label: 'Open Veycord Sentinel', url: signInUrl }, reason: 'You get this because the password for your Veycord Sentinel account changed.' },
        'Password change notice delivery failed')
    },
    /** Without a place or device: those are personal data, and the owner knows whether it was them. */
    async sendSignInChanged(email: string, what: 'new-browser' | 'recovery-code' | 'codes' | 'authenticator') {
      const [subject, happened] = {
        'new-browser': ['New sign-in to your account', 'Someone signed in to your account from a browser we do not recognise. They used your password and your authenticator.'],
        'recovery-code': ['A recovery code was used on your account', 'Someone used your password and one of your recovery codes. That code no longer works.'],
        codes: ['Your recovery codes were replaced', 'New recovery codes were made for your account. The old ones no longer work.'],
        authenticator: ['Your authenticator was replaced', 'Your account now uses a new authenticator and new recovery codes. The old ones no longer work, and other browsers were signed out.'],
      }[what]
      const when = `${new Date().toISOString().slice(0, 16).replace('T', ' at ')} UTC`
      const url = new URL('/account', config.origin).toString()
      // After a replacement the owner's own authenticator no longer works, so only the administrator can finish the recovery.
      const next = what === 'authenticator' ? 'Then ask the administrator of this installation to reset your authenticator, because your own no longer works.' : 'Then sign in and replace your authenticator on the Account page.'
      const first = config.turnstile ? 'choose “Forgot password?” on the sign-in page now. A new password signs every browser out.' : 'ask the administrator of this installation for a new password now.'
      const advice = `If this was you, there is nothing more to do. If it was not, ${first} ${next} Never give a code to anyone who asks for one.`
      const reason = 'You get this because the sign-in of your Veycord Sentinel account was used or changed.'
      await deliver(email, subject, `${happened}\n\nWhen: ${when}\n\n${advice}\n\n${url}\n\n${reason}`,
        { heading: subject, preview: happened, paragraphs: [happened, advice], facts: [['When', when]], action: { label: 'Open Veycord Sentinel', url }, reason },
        'Sign-in notice delivery failed')
    },
    async sendAccountDeleted(email: string) {
      const paragraphs = ['Your Veycord Sentinel account was deleted from the account page, with every workspace that only you used. This cannot be undone.', 'Encrypted backups can hold a copy for about 90 days and are then removed automatically.']
      const reason = 'You get this because the account with this address was deleted. If that was not you, tell the administrator of this installation now and change the password of your email account.'
      await deliver(email, 'Your Veycord Sentinel account was deleted', `${paragraphs.join('\n\n')}\n\n${reason}`,
        { heading: 'Your account was deleted', preview: 'Your account and the workspaces only you used are gone.', paragraphs, action: { label: 'Open Veycord Sentinel', url: new URL('/account', config.origin).toString() }, reason },
        'Account deletion notice delivery failed')
    },
    // Sent instead of revealing to the person signing up that the address already has an account. No name, for the same reason as above.
    async sendExistingAccount(email: string) {
      const signInUrl = new URL('/account', config.origin).toString()
      await deliver(email, 'You already have a Veycord Sentinel account',
        `Hello,\n\nSomeone tried to create a Veycord Sentinel account with this email address, but you already have one. Sign in here:\n${signInUrl}\n\nIf this was not you, nothing has changed: no new account was created. If you never made an account here, someone else may have used your address. Ask the administrator of this installation to remove that account.`,
        { heading: 'You already have an account', preview: 'Sign in instead. No new account was created.', paragraphs: ['Someone tried to create a Veycord Sentinel account with this email address, but you already have one.'],
          action: { label: 'Sign in', url: signInUrl }, reason: 'If this was not you, nothing has changed: no new account was created. If you never made an account here, someone else may have used your address. Ask the administrator of this installation to remove that account.' },
        'Account notice delivery failed')
    },
    async sendUptimeAlert(email: string, message: UptimeMessage) {
      const workspaceUrl = new URL('/workspace', config.origin).toString()
      const reason = 'You get this because you are an administrator of a Veycord Sentinel workspace that watches this website.'
      await deliver(email, message.subject,
        `${message.lines.join('\n\n')}\n\nOpen your workspace: ${workspaceUrl}\n\n${reason}`,
        { heading: message.subject, preview: message.lines[0], paragraphs: [message.summary], facts: message.facts, host: message.host, tone: message.tone, action: { label: 'Open your workspace', url: workspaceUrl }, reason },
        'Uptime alert delivery failed')
    },
    async sendFindingAlert(email: string, { subject, preview, heading, paragraphs, facts, note, text, page, tone = 'warning' }: FindingMessage) {
      const url = new URL(page === 'overview' ? '/workspace' : `/workspace#${page ?? 'findings'}`, config.origin).toString()
      const label = page ? 'Open your workspace' : 'Open your findings'
      const reason = 'You get this because you are an administrator of a Veycord Sentinel workspace. An administrator can change these emails in Settings.'
      await deliver(email, subject, `${text}\n\n${label}: ${url}\n\n${reason}`,
        { heading, preview, paragraphs, facts, note, tone, action: { label, url }, reason },
        'Finding alert delivery failed')
    },
  }
}
