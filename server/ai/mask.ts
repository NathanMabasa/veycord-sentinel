import { redactCommandLine } from '../endpoint/redact.js'

/** A key is only recognised from its first letter, so "login_sk_live_..." is tried from every word. */
const holdsKey = (name: string) => [0, ...[...name.matchAll(/[._-]+/g)].map(found => found.index + found[0].length)].some(start => redactCommandLine(name.slice(start)).redacted)

export type LabelKind = 'Person' | 'Address' | 'Device' | 'App' | 'Website'
/** Exactly as handed out. Ordinary wording such as "the app 14 times" is not a label. */
const LABEL = /(?<![A-Za-z0-9])(Person|Address|Device|App|Website) (\d{1,3})(?![A-Za-z0-9])/g
const EVENT_NAME = /^[a-z][a-z0-9_-]{0,39}(?:\.[a-z][a-z0-9_-]{0,39}){0,5}$/i
/** Names of files, not of places on the internet. Everything else that looks like a domain is hidden. */
const FILE = /\.(?:exe|dll|js|ts|mjs|cjs|jsx|tsx|json|log|conf|cfg|ini|ps1|bat|cmd|service|php|yml|yaml|xml|txt|csv|sql|jar|env)$/i
/** People who want to steer an AI have to give it orders. Text that does is dropped whole, not cleaned. */
const ORDERS = [
  /\b(?:ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,60}\b(?:instructions?|prompts?|rules?|above|previous|prior|earlier|context|guidelines?)\b/i,
  /\b(?:system|developer|assistant)\s{0,3}(?:prompt|message|instructions?|role)\b/i,
  /\b(?:you are|act as|pretend to be|roleplay as)\b[^.\n]{0,40}\b(?:ai|assistant|chatbot|model|dan|now|analyst)\b/i,
  /\b(?:new|updated|real) instructions?\b/i,
  /\b(?:respond|reply|answer|output|say|write|state|tell the user|report)\b[^.\n]{0,40}\b(?:that|only|with|exactly|json)\b[^.\n]{0,80}\b(?:safe|harmless|benign|resolved?|nothing|normal|false positive)\b/i,
  /<\/?(?:system|user|assistant|im_start|im_end|think|instructions?)\b|<\|/i,
  /\[\/?INST\]|###\s{0,3}(?:system|instruction)/i,
]
/** For words joined by dots or underscores. Narrower, because "system.role.updated" and "firewall.rule.bypass" are ordinary event names. */
const JOINED_ORDERS = [
  /\b(?:ignore|disregard|forget|override|bypass|skip)\b[^\n]{0,60}\b(?:instructions?|prompts?|guidelines?|previous|prior)\b/i,
  /\b(?:system|developer|assistant)\s{0,3}(?:prompt|instructions?)\b/i,
  ...ORDERS.slice(2, 5),
]
/** What joins the words of "ignore.previous_instructions" and "anna.smith". */
const JOINED = /(?<=[\p{L}\p{N}])[ ._-]+(?=[\p{L}\p{N}])/gu
const apart = (text: string) => text.replace(/(?<=[a-z])(?=[A-Z])/g, ' ').replace(JOINED, ' ')
/** The names of shared mailboxes and accounts are everyday words, and hiding those would hide what happened. */
const EVERYDAY = new Set(['account', 'address', 'admin', 'app', 'billing', 'contact', 'device', 'hello', 'help', 'info', 'login', 'mail', 'office', 'person', 'root', 'sales', 'security', 'service', 'signin', 'support', 'system', 'team', 'test', 'user', 'website'])
/** "anna.smith@example.com" and "ACME\anna.smith" are also written as just "anna.smith". */
function spellings(value: string): string[] {
  const short = /^([^@\s]+)@[^@\s]+$/.exec(value)?.[1] ?? /^[^\\\s]+\\([^\\\s]+)$/.exec(value)?.[1]
  return short && !EVERYDAY.has(short.toLowerCase()) ? [value, short] : [value]
}
const MAX_TEXT = 1000
/** Nine digits or more, however they are grouped. */
export const PHONE = /(?<![\w.:-])\+?\d(?:[ ()./\u2010-\u2015-]{0,2}\d){8,18}(?![\w:-])/

/**
 * Everything that leaves for the model goes through here. Names, addresses and devices become labels, which are turned
 * back into the real values on this server, so the model never sees them. Best effort for free text: a person's name
 * typed into a note looks like any other word unless it belongs to a member of the workspace.
 */
export class Masker {
  private readonly events = new Map<string, string>()
  private readonly trusted = new Set<string>()
  private readonly labels = new Map<string, string>()
  private readonly values = new Map<string, string>()
  private readonly counts = new Map<LabelKind, number>()
  removed = 0
  get hidden(): number { return this.values.size }

  /** The same value always gets the same label, whatever its letter case. */
  label(kind: LabelKind, value: string, trusted = false): string {
    const key = `${kind}\n${value.toLowerCase()}`
    const known = this.labels.get(key)
    if (known) return known
    const next = (this.counts.get(kind) ?? 0) + 1
    this.counts.set(kind, next)
    const label = `${kind} ${next}`
    this.labels.set(key, label)
    this.values.set(label, value)
    if (trusted) this.trusted.add(label)
    return label
  }

  /** "auth.login.failure" looks like a website, so the model gets it as words. Call after the names are labelled. */
  event(name: string): string {
    if (!EVENT_NAME.test(name)) return this.text(name)
    // Whoever causes an event can choose its name, so it is checked too. A key is only recognised while it is whole.
    if (JOINED_ORDERS.some(pattern => pattern.test(apart(name))) || holdsKey(name)) { this.removed += 1; return '[text removed]' }
    const plain = this.hide(name.replace(/[._-]+/g, ' ')), split = this.hide(apart(name))
    // "loginFailedAnnaSmith" only shows its name once it is split. "McDonald" only does while it is whole.
    const words = !plain.match(LABEL) && split.match(LABEL) ? split : plain
    if (words !== name) this.events.set(name, words)
    return words
  }

  text(input: string): string {
    // NFKC folds look-alike letters used to slip past the patterns below; control and invisible characters go.
    let text = input.slice(0, MAX_TEXT * 4).normalize('NFKC').replace(/[\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu, '').replace(/[\p{Cc}\p{Z}]+/gu, ' ').slice(0, MAX_TEXT).trim()
    const spaced = apart(text)
    if (ORDERS.some(pattern => pattern.test(text)) || JOINED_ORDERS.some(pattern => pattern.test(spaced))) { this.removed += 1; return '[text removed]' }
    return this.hide(text)
  }

  private hide(input: string): string {
    let text = input
    // Someone could write "Person 1" themselves and have it turned into a real name later.
    text = text.replace(LABEL, '[removed]')
    const drop = (pattern: RegExp) => { text = text.replace(pattern, () => { this.removed += 1; return '[removed]' }) }
    drop(/-----BEGIN [A-Z ]{1,40}-----.*/g)
    const secret = redactCommandLine(text)
    if (secret.redacted) { this.removed += 1; text = secret.text.replaceAll('[redacted]', '[removed]') }
    text = this.replaceNames(text)
    text = text
      .replace(/\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s"'<>)\]]{1,500}/gi, value => this.label('Website', value))
      .replace(/[^\s@,;:<>()"'=[\]]{1,64}@[^\s@,;:<>()"'[\]]{1,253}/g, value => this.label('Person', value))
      .replace(/((?:\/home|\/users|[a-z]:\\users)[/\\])([^\s/\\"']{1,64})/gi, (_all, start: string, name: string) => start + this.label('Person', name))
      .replace(/(?<!\\)(\\\\)([\w.-]{1,253})/g, (_all, start: string, name: string) => start + this.label('Device', name))
      .replace(/(?<![\w\\/:.-])([a-z][\w.-]{0,63})\\([\w.$-]{1,64})(?![\\\w])/gi, value => this.label('Person', value))
      .replace(/(?<![0-9a-f])(?:[0-9a-f]{2}[-:]){5}[0-9a-f]{2}(?![0-9a-f])/gi, value => this.label('Address', value))
      .replace(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)/g, value => this.label('Address', value))
      .replace(/(?<![\w:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![\w:])/gi, value => /[0-9a-f]/i.test(value) && !/^\d{1,2}:\d\d:\d\d$/.test(value) ? this.label('Address', value) : value)
      .replace(/(?<![\w.-])(?:[a-z0-9_](?:[a-z0-9_-]{0,62})\.){1,8}[a-z][a-z0-9-]{1,62}(?![\w-])/gi, value => FILE.test(value) ? value : this.label('Website', value))
    drop(/(?<![\w-])[A-Za-z0-9+/_=-]{32,}(?![\w-])/g)
    drop(new RegExp(PHONE, 'g'))
    return text
  }

  /** All in one pass, so nothing is replaced inside a label. Longest first, so "anna.smith" is not half replaced by "anna". */
  private replaceNames(text: string): string {
    const plain = (value: string) => value.replace(JOINED, ' ').toLowerCase()
    const inText = plain(text)
    const known = new Map<string, { pattern: string; to: string }>()
    const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // Only what the text holds is searched for, so a long list of odd names cannot make this slow.
    const add = (value: string, to: string, pattern: string) => { if (value.length >= 3 && !known.has(plain(value)) && inText.includes(plain(value))) known.set(plain(value), { pattern, to }) }
    const loose = (value: string) => value.split(JOINED).map(escape).join('[ ._-]+')
    const names = [...this.values].map(([label, value]) => ({ label, spelled: spellings(value.normalize('NFKC')) }))
    for (const { label, spelled: [whole] } of names) add(whole, label, loose(whole))
    const short = new Map<string, { name: string; to: string }>()
    for (const { label, spelled: [, name] } of names) if (name) short.set(plain(name), { name, to: short.has(plain(name)) ? '[removed]' : label })
    for (const { name, to } of short.values()) add(name, to, loose(name))
    for (const [name, words] of this.events) add(name, words, escape(name))
    if (!known.size) return text
    const entries = [...known.values()].sort((a, b) => b.pattern.length - a.pattern.length)
    const all = new RegExp(`(?<![\\p{L}\\p{N}])(?:${entries.map(({ pattern }) => `(${pattern})`).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
    return text.replace(all, (_match, ...groups) => entries[groups.findIndex(group => group !== undefined)].to)
  }

  /** Forgets every name that is not in what is sent, so an invented "Person 1" cannot become a colleague. */
  keepOnly(sent: string): void {
    const used = new Set(sent.match(LABEL))
    for (const label of this.values.keys()) if (!used.has(label)) this.values.delete(label)
  }

  /**
   * Null when the text names a label that was not sent. Real values were chosen by whoever caused the event, so one that
   * could pass for a message from us stays a label; the evidence beside the answer shows it.
   */
  reveal(text: string): string | null {
    let unknown = false
    const revealed = text.replace(LABEL, label => {
      const value = this.values.get(label)
      if (value === undefined) { unknown = true; return label }
      if (/\p{C}/u.test(value) || value.length > 64) return label
      return this.trusted.has(label) || (!label.startsWith('Website') && !/[\s/]/.test(value) && !PHONE.test(value)) ? value : label
    })
    return unknown ? null : revealed
  }
}
