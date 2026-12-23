const MASK = '[redacted]'
const KEYWORD = /(?:password|passwd|passphrase|(?<![a-z])pass(?![a-z])|pwd|cookie(?![\w-])|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credentials?|authorization)[\w-]{0,32}/gi
const ASSIGNED = /["']?\s{0,8}[=:]\s{0,8}/y
const SPACED = /\s{1,8}/y
const SCHEME = /(?:bearer|basic|token|api-?key|digest|negotiate)\s{1,8}/iy
const VALUE = /"[^"]*"|'[^']*'|\S+/y
/** "name=value; name=value": the separators are required, which keeps matching linear. */
const COOKIES = /[^\s;=]{1,128}=[^\s;]*(?:;\s?[^\s;=]{1,128}=[^\s;]*)*/y
/** The credential after an authentication scheme this list does not know. Leaves the next option or address readable. */
const AFTER_SCHEME = /\s{1,8}(?!-)(?!\w{1,16}:\/\/)\S+/y

const at = (pattern: RegExp, text: string, index: number) => { pattern.lastIndex = index; return pattern.exec(text) }

/** "--password value" is a secret; "cat secret notes.txt" is not. Looks back a bounded distance for the leading dash. */
function startsWithDash(text: string, index: number) {
  let start = index
  while (start > 0 && index - start < 40 && /[\w-]/.test(text[start - 1])) start--
  return text[start] === '-'
}

/** A walk rather than one large expression: every step is bounded, so a hostile command line cannot cause slow matching. */
function maskNamedValues(text: string): string {
  let output = ''
  let copied = 0
  KEYWORD.lastIndex = 0
  for (let match = KEYWORD.exec(text); match; match = KEYWORD.exec(text)) {
    const end = match.index + match[0].length
    const separator = at(ASSIGNED, text, end) ?? (startsWithDash(text, match.index) ? at(SPACED, text, end) : null)
    if (!separator) continue
    let from = end + separator[0].length
    const scheme = at(SCHEME, text, from)?.[0].length ?? 0
    from += scheme
    const value = (/^cookie/i.test(match[0]) ? at(COOKIES, text, from) : null) ?? at(VALUE, text, from)
    if (!value) continue
    output += text.slice(copied, from) + MASK
    copied = from + value[0].length
    if (!scheme && /^authorization/i.test(match[0])) copied += at(AFTER_SCHEME, text, copied)?.[0].length ?? 0
    KEYWORD.lastIndex = copied
  }
  return output + text.slice(copied)
}

/**
 * Best effort: masks the common ways secrets appear on a command line before anything is stored. A secret passed as
 * a bare positional argument looks like any other word and is not recognised.
 */
export function redactCommandLine(commandLine: string): { text: string; redacted: boolean } {
  let text = maskNamedValues(commandLine)
    .replace(/(:\/\/[^\s/:@]{0,256}:)[^\s@/]{1,512}@/g, `$1${MASK}@`)
    .replace(/(:\/\/)[^\s/:@]{16,256}@/g, `$1${MASK}@`)
    .replace(/(\s(?:-u|--user|--proxy-user)[ =]?[^\s:]{1,256}:)\S+/g, `$1${MASK}`)
    .replace(/\b(bearer|basic)\s{1,8}(?!\[redacted\])\S{8,}/gi, `$1 ${MASK}`)
    .replace(/(\bpass:)\S+/g, `$1${MASK}`)
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bsk-[\w-]{20,}|\bxox[abprs]-[\w-]{10,}|\bAIza[\w-]{30,}|\bglpat-[\w-]{20,}|\b[sr]k_(?:live|test)_\w{10,}|\bwhsec_\w{16,}|(?<![\w-])eyJ[\w-]{10,}\.[\w.-]{10,}|\bvs[cde]_[\w-]{43}/g, MASK)
  // These programs take the password attached to, or right after, a bare -p.
  if (/(?:^|[/\s])(?:mysql\w{0,16}|mariadb[\w-]{0,16})(?:\s|$)/.test(text)) text = text.replace(/(\s-p)(?!\s)\S+/g, `$1${MASK}`)
  if (/(?:^|[/\s])(?:sshpass|(?:docker|podman|helm)\s(?:\S{1,64}\s){0,4}login)(?:\s|$)/.test(text)) text = text.replace(/(\s-p\s{0,8})\S+/g, `$1${MASK}`)
  return { text, redacted: text !== commandLine }
}
