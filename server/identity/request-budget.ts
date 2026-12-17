import { createHash } from 'node:crypto'
import { isIP } from 'node:net'

export const TRUSTED_IP_HEADERS = ['cf-connecting-ip'] as const
export type TrustedIpHeader = typeof TRUSTED_IP_HEADERS[number]

/** Requests per database-clock minute. */
export const BUDGET_LIMITS = { network: 20, wideNetwork: 60, accountFromNetwork: 10, account: 60, globalUntrusted: 30 } as const
const ACCOUNT_PATHS = new Set(['/sign-in/email', '/sign-up/email', '/send-verification-email', '/request-password-reset'])

/** Client budgets are charged first; account budgets only when the client is within its allowance. */
export type Budget = { key: string; limit: number; phase: 'client' | 'account' }
export type ClientNetworks = readonly string[]

function ipv6Groups(address: string): number[] {
  let text = address.toLowerCase().split('%')[0]
  const embedded = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text)
  if (embedded) {
    const [a, b, c, d] = embedded.slice(1).map(Number)
    text = `${text.slice(0, embedded.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = text.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = tail === undefined ? 0 : 8 - left.length - right.length
  return [...left, ...Array<string>(missing).fill('0'), ...right].map(group => parseInt(group, 16))
}

/**
 * The client's networks from narrowest to widest. IPv6 clients usually control a /64 and can often obtain a /48,
 * so both are counted; IPv4-mapped IPv6 in any spelling counts as the IPv4 address.
 */
export function clientNetworks(value: string | null): ClientNetworks | null {
  if (!value || value.length > 64) return null
  const address = value.trim()
  const version = isIP(address)
  if (version === 4) return [address]
  if (version !== 6) return null
  const groups = ipv6Groups(address)
  if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff) {
    return [[groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join('.')]
  }
  const prefix = (count: number) => `${groups.slice(0, count).map(group => group.toString(16)).join(':')}::/${count * 16}`
  return [prefix(4), prefix(3)]
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export function budgetBuckets(path: string, networks: ClientNetworks | null, email: unknown): Budget[] {
  const budgets: Budget[] = []
  if (networks) {
    networks.forEach((network, index) => budgets.push({ key: digest(`network\n${path}\n${network}`), limit: index === 0 ? BUDGET_LIMITS.network : BUDGET_LIMITS.wideNetwork, phase: 'client' }))
  } else {
    // Without a trusted address every caller shares this key, which matches earlier releases.
    budgets.push({ key: digest(path), limit: BUDGET_LIMITS.globalUntrusted, phase: 'client' })
  }
  const account = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (ACCOUNT_PATHS.has(path) && account && account.length <= 254) {
    if (networks) budgets.push({ key: digest(`account-network\n${path}\n${account}\n${networks[0]}`), limit: BUDGET_LIMITS.accountFromNetwork, phase: 'account' })
    budgets.push({ key: digest(`account\n${path}\n${account}`), limit: networks ? BUDGET_LIMITS.account : BUDGET_LIMITS.accountFromNetwork, phase: 'account' })
  }
  return budgets
}
