import { createHash } from 'node:crypto'
import { BlockList, isIP } from 'node:net'
import type { EventInput, StoryStep } from './data-model.js'

/** A code that an app makes itself, so it can say "the same one again" without saying who. */
const CODE = /^[a-f0-9]{16,64}$/

/** Behind a badly set up proxy every visitor has one of these, and strangers would be linked to each other. */
const shared = new BlockList()
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) shared.addSubnet(network, prefix, 'ipv4')
for (const [network, prefix] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) shared.addSubnet(network, prefix, 'ipv6')

/** One IPv4 address, or the /64 that a single IPv6 connection can move around in. */
export function visitorNetwork(address: string): string | null {
  const version = isIP(address)
  if (!version || address.includes('%')) return null
  if (version === 4) return shared.check(address, 'ipv4') ? null : address
  const plain = new URL(`http://[${address}]`).hostname.slice(1, -1)
  const mapped = plain.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (mapped) {
    const [high, low] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)]
    return visitorNetwork([high >> 8, high & 255, low >> 8, low & 255].join('.'))
  }
  if (shared.check(plain, 'ipv6')) return null
  const [head, tail] = plain.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...Array.from({ length: 8 - left.length - right.length }, () => '0'), ...right]
  return `${groups.slice(0, 4).join(':')}::/64`
}

const key = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)

/**
 * An account or a code belongs to one app, because "admin" in two apps can be two people. An address means the same
 * visitor in every app of the workspace.
 */
export function linkKeys(workspaceId: string, event: EventInput): { person: string | null; visitor: string | null } {
  const code = (name: string) => { const value = event.attributes?.[name]; return typeof value === 'string' && CODE.test(value) ? value : null }
  const person = code('personCode') ?? (event.user?.trim().toLowerCase() || null)
  const visitorCode = code('visitorCode')
  const network = event.srcIp ? visitorNetwork(event.srcIp) : null
  return {
    person: person ? key(workspaceId, 'person', event.source, person) : null,
    visitor: visitorCode ? key(workspaceId, 'visitor', event.source, visitorCode) : network ? key(workspaceId, 'address', network) : null,
  }
}

/** Changes that help someone keep or widen access. Our own words, because the evidence never repeats what an event says. */
export const TAKEOVER_CHANGES: Record<string, string> = {
  administrator_added: 'an account was given administrator access',
  application_password_created: 'an application password was created',
  email_changed: 'an account email address was changed',
  extension_installed: 'a plugin or theme was installed',
  file_edit_attempted: 'a plugin or theme file edit was attempted',
  monitoring_deactivated: 'monitoring was switched off',
  plugin_deactivated: 'a plugin was deactivated',
  plugin_deleted: 'a plugin was deleted',
  user_deleted: 'an account was deleted',
}

/** An open finding about a lesser change does not cover these. */
export const WORST_CHANGES = new Set(['administrator_added', 'application_password_created', 'monitoring_deactivated'])

export type LinkedRow = { event: string; source: string; timestamp: Date; person: boolean; visitor: boolean; trigger: boolean }
const MOST_STEPS = 40

/** Turns linked events, oldest first, into steps. The same thing again directly afterwards is counted, not repeated. */
export function storySteps(rows: readonly LinkedRow[]): StoryStep[] {
  const steps: StoryStep[] = []
  for (const row of rows) {
    const by = row.person && row.visitor ? 'both' : row.person ? 'person' : 'visitor'
    const last = steps.at(-1)
    const at = row.timestamp.toISOString()
    if (last && last.what === row.event && last.source === row.source && last.by === by) {
      last.count += 1; last.last = at; last.trigger ||= row.trigger
    } else steps.push({ what: row.event, source: row.source, by, count: 1, first: at, last: at, trigger: row.trigger })
  }
  const from = Math.max(0, Math.min(steps.findIndex(step => step.trigger) - MOST_STEPS / 2, steps.length - MOST_STEPS))
  return steps.slice(from, from + MOST_STEPS)
}
