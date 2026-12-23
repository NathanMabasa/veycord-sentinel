import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { isIP } from 'node:net'

/** Approximate country of the network an address belongs to, or null when unknown, private or not configured. */
export type CountryOf = (address: string) => string | null

const MAX_FILE_BYTES = 256 * 1024 * 1024
const MAX_ROWS = 3_000_000
const COUNTRY = /^[A-Z]{2}$/

function ipv4Number(address: string): number {
  const parts = address.split('.').map(Number)
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
}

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

type Parsed = { version: 4; value: number } | { version: 6; value: bigint }

/** IPv6 is compared on its first 64 bits: country data is never finer than a /64 in practice. */
function parseAddress(raw: string): Parsed | null {
  const address = raw.trim()
  const version = isIP(address)
  if (version === 4) return { version: 4, value: ipv4Number(address) }
  if (version !== 6) return null
  const groups = ipv6Groups(address)
  if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff) {
    return { version: 4, value: ((groups[6] << 16) >>> 0) + groups[7] }
  }
  const high = groups.slice(0, 4).reduce((total, group) => (total << 16n) | BigInt(group), 0n)
  return { version: 6, value: high }
}

class RangeTable<T extends Uint32Array | BigUint64Array> {
  constructor(readonly starts: T, readonly ends: T, readonly codes: Uint16Array, readonly length: number) {}
  find(value: number | bigint): number | null {
    let low = 0
    let high = this.length - 1
    let found = -1
    while (low <= high) {
      const middle = (low + high) >> 1
      if (this.starts[middle] <= value) { found = middle; low = middle + 1 } else high = middle - 1
    }
    if (found < 0 || this.ends[found] < value) return null
    return this.codes[found]
  }
}

function grow<T extends Uint32Array | BigUint64Array>(array: T, Kind: { new (length: number): T }): T {
  const next = new Kind(array.length * 2)
  next.set(array as never)
  return next
}

/**
 * Builds a lookup from a "first address,last address,country code" CSV such as DB-IP IP to Country Lite
 * (CC BY 4.0). Rows must be sorted and not overlap; anything else is refused so a damaged file cannot
 * silently attribute traffic to the wrong country. Unknown or reserved rows (ZZ) are skipped.
 */
export function buildCountryLookup(lines: Iterable<string>): CountryOf {
  const countries: string[] = []
  const countryIndex = new Map<string, number>()
  let v4 = { starts: new Uint32Array(1024), ends: new Uint32Array(1024), codes: new Uint16Array(1024), length: 0 }
  let v6 = { starts: new BigUint64Array(1024), ends: new BigUint64Array(1024), codes: new Uint16Array(1024), length: 0 }
  let rows = 0
  for (const line of lines) {
    if (!line) continue
    if (++rows > MAX_ROWS) throw new Error('Country data has too many rows')
    const [first, last, code] = line.split(',').map(field => field.trim().replace(/^"|"$/g, ''))
    if (!first || !last || !code || !COUNTRY.test(code)) throw new Error('Country data row is invalid')
    const start = parseAddress(first)
    const end = parseAddress(last)
    if (!start || !end || start.version !== end.version || start.value > end.value) throw new Error('Country data range is invalid')
    if (code === 'ZZ') continue
    let index = countryIndex.get(code)
    if (index === undefined) { index = countries.length; countries.push(code); countryIndex.set(code, index) }
    if (start.version === 4) {
      if (v4.length && start.value <= v4.ends[v4.length - 1]) throw new Error('Country data is not sorted')
      if (v4.length === v4.starts.length) v4 = { starts: grow(v4.starts, Uint32Array), ends: grow(v4.ends, Uint32Array), codes: Uint16Array.from({ length: v4.length * 2 }, (_, i) => v4.codes[i] ?? 0), length: v4.length }
      v4.starts[v4.length] = start.value; v4.ends[v4.length] = end.value as number; v4.codes[v4.length] = index; v4.length++
    } else {
      // Ranges inside one /64 collapse onto the same 64-bit key; keep the first and skip the rest.
      if (v6.length && start.value < v6.ends[v6.length - 1]) throw new Error('Country data is not sorted')
      if (v6.length && start.value === v6.ends[v6.length - 1]) continue
      if (v6.length === v6.starts.length) v6 = { starts: grow(v6.starts, BigUint64Array), ends: grow(v6.ends, BigUint64Array), codes: Uint16Array.from({ length: v6.length * 2 }, (_, i) => v6.codes[i] ?? 0), length: v6.length }
      v6.starts[v6.length] = start.value; v6.ends[v6.length] = end.value as bigint; v6.codes[v6.length] = index; v6.length++
    }
  }
  const ipv4 = new RangeTable(v4.starts, v4.ends, v4.codes, v4.length)
  const ipv6 = new RangeTable(v6.starts, v6.ends, v6.codes, v6.length)
  return (address: string) => {
    if (typeof address !== 'string' || address.length > 64) return null
    const parsed = parseAddress(address)
    if (!parsed) return null
    const index = parsed.version === 4 ? ipv4.find(parsed.value) : ipv6.find(parsed.value)
    return index === null ? null : countries[index]
  }
}

async function* fileLines(path: string): AsyncGenerator<string> {
  const reader = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of reader) yield line
}

export async function loadCountryLookup(path: string): Promise<CountryOf> {
  if (!isAbsolute(path) || !path.endsWith('.csv')) throw new Error('Country data path must be an absolute .csv path')
  const info = await stat(path)
  if (!info.isFile() || info.size > MAX_FILE_BYTES) throw new Error('Country data file is missing or too large')
  const lines: string[] = []
  for await (const line of fileLines(path)) {
    lines.push(line)
    if (lines.length > MAX_ROWS) throw new Error('Country data has too many rows')
  }
  return buildCountryLookup(lines)
}

export type GeoLookup = { countryOf: CountryOf; configured: () => boolean }

/**
 * Loads SENTINEL_GEO_COUNTRY_DB in the background. Until it is ready, or when it is unset or invalid, every lookup
 * returns null and callers record the location as unknown. No address ever leaves this process.
 */
export function geoLookupFromEnvironment(env: Record<string, string | undefined>): GeoLookup {
  const path = env.SENTINEL_GEO_COUNTRY_DB || undefined
  let lookup: CountryOf | null = null
  if (path) {
    loadCountryLookup(path).then(
      loaded => { lookup = loaded },
      () => { console.error(JSON.stringify({ level: 'warn', event: 'geo.country_data_unavailable' })) },
    )
  }
  return {
    countryOf: address => (lookup ? lookup(address) : null),
    configured: () => lookup !== null,
  }
}
