export const BUG_REPORT_PAGES = ['overview', 'url', 'sources', 'events', 'findings', 'cases', 'operations', 'account', 'other'] as const
export type BugReportPage = typeof BUG_REPORT_PAGES[number]
export type BugReport = { page: BugReportPage; summary: string; details: string }
type Parsed = { ok: true; report: BugReport } | { ok: false; code: string; message: string }

// Credentials pasted into a report would be readable by the installation owner and kept for 180 days, so anything
// that looks like one is refused rather than stored. Veycord's own keys and tokens are 43+ base64url characters.
const SECRET_PATTERNS = [
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bbearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
  /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{6,}/i,
  /[A-Za-z0-9_-]{43,}/,
]

function clean(value: string, multiline: boolean): string {
  let text = value.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    // Bidirectional overrides and zero-width characters can disguise what an owner reads.
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
  text = multiline
    ? text.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    : text.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ')
  return text.trim()
}

/** Validates and normalises a bug report. Text is stored and shown as plain text; it is never rendered as HTML. */
export function parseBugReport(value: unknown): Parsed {
  const invalid: Parsed = { ok: false, code: 'BUG_REPORT_INVALID', message: 'Add a short summary of 3 to 120 characters and details of up to 2,000 characters.' }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => !['page', 'summary', 'details'].includes(key))) return invalid
  if (typeof input.summary !== 'string' || typeof input.details !== 'string' || typeof input.page !== 'string') return invalid
  if (input.summary.length > 400 || input.details.length > 4000) return invalid
  const page = BUG_REPORT_PAGES.find(item => item === input.page)
  if (!page) return invalid
  const summary = clean(input.summary, false)
  const details = clean(input.details, true)
  // Count characters as Postgres char_length does, not UTF-16 units, so an emoji cannot slip a 2-character summary past the 3-character minimum.
  const characters = (value: string) => [...value].length
  if (characters(summary) < 3 || characters(summary) > 120 || characters(details) > 2000) return invalid
  if (SECRET_PATTERNS.some(pattern => pattern.test(summary) || pattern.test(details))) {
    return { ok: false, code: 'BUG_REPORT_SECRET', message: 'This report looks like it contains a password, key or token. Remove it and send the report again.' }
  }
  return { ok: true, report: { page, summary, details } }
}
