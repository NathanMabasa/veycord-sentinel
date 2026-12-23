import { BlockList, isIP } from 'node:net'

export const MAX_MONITOR_URL = 500

/** Returns the normal form of an address people may monitor, or null. The checker applies this again to every redirect. */
export function monitorUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > MAX_MONITOR_URL || /[\s\\\p{C}]/u.test(raw)) return null
  let url: URL
  try { url = new URL(raw) } catch { return null }
  const host = url.hostname
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  // A port other than 80 or 443 would turn the checker into a port scanner.
  if (url.port || url.username || url.password) return null
  if (host.length > 253 || !/^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host)) return null
  if (isIP(host) || /\.(?:local|localhost|internal|lan|home|corp|arpa|onion|test|invalid)$/.test(host)) return null
  url.hash = ''
  return url.href.length <= MAX_MONITOR_URL ? url : null
}

// https://www.iana.org/assignments/iana-ipv4-special-registry and the IPv6 equivalent.
const reserved = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) reserved.addSubnet(network, prefix, 'ipv4')
// Teredo, 6to4 and documentation ranges sit inside global unicast and can carry or hide a private IPv4 address.
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) reserved.addSubnet(network, prefix, 'ipv6')
const globalUnicast = new BlockList()
globalUnicast.addSubnet('2000::', 3, 'ipv6')

/** True only for addresses on the public internet. Anything unrecognised is refused. */
export function isPublicAddress(address: string, blocked: BlockList): boolean {
  const family = isIP(address)
  if (family === 4) return !reserved.check(address, 'ipv4') && !blocked.check(address, 'ipv4')
  if (family === 6) return globalUnicast.check(address, 'ipv6') && !reserved.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
  return false
}

/** This server's own public addresses. A missing value is an error, so the protection cannot be left out by accident. */
export function ownAddresses(setting: string | undefined): BlockList {
  const list = new BlockList()
  if (setting === 'none') return list
  for (const entry of (setting ?? '').split(',').map(part => part.trim())) {
    const family = isIP(entry)
    if (!family) throw new Error('SENTINEL_UPTIME_BLOCKED_ADDRESSES must list this server\'s public addresses, or be "none"')
    if (family === 6) list.addSubnet(entry, 64, 'ipv6'); else list.addAddress(entry, 'ipv4')
  }
  return list
}
