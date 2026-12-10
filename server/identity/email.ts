import type { IdentityConfig } from './config.js'

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]!))
}

export function createVerificationMailer(config: IdentityConfig, fetcher: typeof fetch = fetch) {
  const emailConfig = config.email
  if (!emailConfig) return null
  return {
    async send(email: string, name: string, url: string) {
      const verifyUrl = new URL(url)
      if (verifyUrl.origin !== config.origin || verifyUrl.pathname !== '/account' || !verifyUrl.hash.startsWith('#confirm-email=')) {
        throw new Error('Verification link rejected')
      }
      const safeName = escapeHtml(name.slice(0, 100))
      const safeUrl = escapeHtml(verifyUrl.toString())
      const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${emailConfig.accountId}/email/sending/send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${emailConfig.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: emailConfig.from,
          to: email,
          subject: 'Confirm your Veycord Sentinel email',
          text: `Hello ${name},\n\nConfirm that you can receive email at this address by opening this link and pressing “Confirm email” on the Veycord Sentinel page:\n${verifyUrl}\n\nThis link expires in one hour. If you did not request an account, you can ignore this message.`,
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#17212d"><h1 style="font-size:22px">Confirm your email</h1><p>Hello ${safeName},</p><p>Confirm that you can receive email at this address. The link opens Veycord Sentinel and asks you to confirm before activating the address.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#f56613;color:#111;text-decoration:none;border-radius:6px;font-weight:bold">Continue to email confirmation</a></p><p>This link expires in one hour. If you did not request an account, you can ignore this message.</p></div>`,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error('Confirmation email delivery failed')
      const result = await response.json() as { success?: boolean; result?: { delivered?: string[]; queued?: string[] } }
      if (result.success !== true || ![...(result.result?.delivered ?? []), ...(result.result?.queued ?? [])].some(address => address.toLowerCase() === email.toLowerCase())) {
        throw new Error('Confirmation email delivery failed')
      }
    },
  }
}
