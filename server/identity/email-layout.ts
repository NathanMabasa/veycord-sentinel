export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]!))
}

/** The one public file other origins may embed: webmail shows it from the installation's own address. */
export const EMAIL_LOGO_PATH = '/brand/veycord-email-logo.png'

export type EmailTone = 'brand' | 'bad' | 'good' | 'warning'
export type EmailContent = {
  heading: string
  /** The line an inbox shows next to the subject. */
  preview: string
  paragraphs: string[]
  /** Shown large, to be typed on the page. */
  code?: string
  facts?: [label: string, value: string][]
  action: { label: string; url: string; showUrl?: boolean }
  note?: string
  /** A website named in the heading or facts. */
  host?: string
  reason: string
  tone?: EmailTone
}

const TONES: Record<EmailTone, string> = { brand: '#FF6A00', bad: '#FF5C5C', good: '#3DD68C', warning: '#F5B83D' }
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const PAGE = '#000000', LINE = '#2B3039', TEXT = '#F4F5F7', COPY = '#A3A9B4'

/** Tables and inline styles, because mail apps drop stylesheets and most modern layout. Every value is escaped here. */
export function renderEmail(origin: string, { heading, preview, paragraphs, code, facts = [], action, note, host, reason, tone = 'brand' }: EmailContent): string {
  const url = escapeHtml(action.url)
  // Mail apps turn a bare website name into a dark blue link, unreadable on black. Linking it ourselves keeps our colour, and never points at the watched website.
  const named = (text: string) => host ? escapeHtml(text).replaceAll(escapeHtml(host), () => `<a href="${url}" style="color:${TEXT};text-decoration:none">${escapeHtml(host)}</a>`) : escapeHtml(text)
  const paragraph = (text: string, size = 16) => `<p style="margin:0 0 16px;${FONT};font-size:${size}px;line-height:1.6;color:${COPY}">${escapeHtml(text)}</p>`
  const rows = facts.map(([label, value]) => `<tr><td valign="top" style="padding:12px 16px 12px 0;border-top:1px solid ${LINE};${FONT};font-size:14px;line-height:1.5;color:${COPY};white-space:nowrap">${escapeHtml(label)}</td><td valign="top" style="padding:12px 0;border-top:1px solid ${LINE};${FONT};font-size:14px;line-height:1.5;color:${TEXT};word-break:break-word">${named(value)}</td></tr>`).join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:${PAGE}" bgcolor="${PAGE}">
<div style="display:none;max-height:0;overflow:hidden;color:${PAGE}">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE}"><tr><td align="center" style="padding:40px 24px">
<!--[if mso]><table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;text-align:left">
<tr><td style="padding:0 0 32px"><img src="${escapeHtml(new URL(EMAIL_LOGO_PATH, origin).toString())}" width="150" height="36" alt="Veycord Sentinel" style="display:block;border:0;${FONT};font-size:18px;font-weight:700;color:${TEXT}"></td></tr>
<tr><td style="padding:0 0 24px"><table role="presentation" width="40" cellpadding="0" cellspacing="0" border="0"><tr><td height="4" bgcolor="${TONES[tone]}" style="height:4px;font-size:0;line-height:0;background:${TONES[tone]}">&nbsp;</td></tr></table></td></tr>
<tr><td><h1 style="margin:0 0 16px;${FONT};font-size:28px;line-height:1.25;font-weight:600;letter-spacing:-0.02em;color:${TEXT};word-break:break-word">${named(heading)}</h1>${paragraphs.map(text => paragraph(text)).join('')}${code ? `<p style="margin:8px 0;font-family:Menlo,Consolas,monospace;font-size:36px;line-height:1.3;font-weight:700;letter-spacing:8px;color:${TEXT}">${escapeHtml(code)}</p>` : ''}</td></tr>
${rows ? `<tr><td style="padding:8px 0 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid ${LINE}">${rows}</table></td></tr>` : ''}
<tr><td style="padding:16px 0 24px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#FF6A00" style="background:#FF6A00;border-radius:999px;mso-padding-alt:14px 28px"><a href="${url}" style="display:inline-block;padding:14px 28px;${FONT};font-size:16px;line-height:1.25;font-weight:600;color:#000000;text-decoration:none">${escapeHtml(action.label)}</a></td></tr></table></td></tr>
${action.showUrl || note ? `<tr><td>${action.showUrl ? `<p style="margin:0 0 16px;${FONT};font-size:14px;line-height:1.6;color:${COPY}">If the button does not work, open this link:<br><a href="${url}" style="color:${TEXT};word-break:break-all">${url}</a></p>` : ''}${note ? paragraph(note, 14) : ''}</td></tr>` : ''}
<tr><td style="padding:16px 0 0"><p style="margin:0;padding:20px 0 0;border-top:1px solid ${LINE};${FONT};font-size:13px;line-height:1.6;color:${COPY}">${escapeHtml(reason)}</p></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`
}
