export const ATTACK_ORIGIN_WINDOW_DAYS = 7
/** Counts under this, per country and per kind, are folded into "Other" so a small count cannot single out one person. */
export const MINIMUM_COUNTRY_ATTEMPTS = 3
const MAX_COUNTRIES = 30

export type CountryCount = { country: string; count: number }
export type AttackOriginCountry = { country: string; sourceEvents: number; signInFailures: number }
export type AttackOrigins = {
  windowDays: number
  lookupConfigured: boolean
  signInScope: 'workspace' | 'unavailable'
  countries: AttackOriginCountry[]
  other: { sourceEvents: number; signInFailures: number; countries: number }
  unknown: { sourceEvents: number; signInFailures: number }
}

const COUNTRY = /^[A-Z]{2}$/

export function combineAttackOrigins(input: {
  sourceEvents: CountryCount[]
  signInFailures: CountryCount[] | null
  signInScope: AttackOrigins['signInScope']
  lookupConfigured: boolean
}): AttackOrigins {
  const byCountry = new Map<string, AttackOriginCountry>()
  const unknown = { sourceEvents: 0, signInFailures: 0 }
  const add = (rows: CountryCount[], field: 'sourceEvents' | 'signInFailures') => {
    for (const row of rows) {
      const count = Number.isSafeInteger(row.count) && row.count > 0 ? row.count : 0
      if (!count) continue
      if (!COUNTRY.test(row.country) || row.country === 'ZZ') { unknown[field] += count; continue }
      const entry = byCountry.get(row.country) ?? { country: row.country, sourceEvents: 0, signInFailures: 0 }
      entry[field] += count
      byCountry.set(row.country, entry)
    }
  }
  add(input.sourceEvents, 'sourceEvents')
  add(input.signInFailures ?? [], 'signInFailures')
  const total = (entry: AttackOriginCountry) => entry.sourceEvents + entry.signInFailures
  // The threshold applies to each kind on its own, so a busy country cannot carry an exact count of one or two
  // refused sign-ins next to it. The part under the threshold moves to "Other".
  const kept = (entry: AttackOriginCountry): AttackOriginCountry => ({
    country: entry.country,
    sourceEvents: entry.sourceEvents >= MINIMUM_COUNTRY_ATTEMPTS ? entry.sourceEvents : 0,
    signInFailures: entry.signInFailures >= MINIMUM_COUNTRY_ATTEMPTS ? entry.signInFailures : 0,
  })
  const ranked = [...byCountry.values()].map(entry => ({ entry, shown: kept(entry) }))
    .sort((a, b) => total(b.shown) - total(a.shown) || total(b.entry) - total(a.entry) || a.entry.country.localeCompare(b.entry.country))
  const shownCodes = new Set(ranked.filter(row => total(row.shown) > 0).slice(0, MAX_COUNTRIES).map(row => row.entry.country))
  const shown: AttackOriginCountry[] = []
  const other = { sourceEvents: 0, signInFailures: 0, countries: 0 }
  for (const { entry, shown: visible } of ranked) {
    const display = shownCodes.has(entry.country) ? visible : { country: entry.country, sourceEvents: 0, signInFailures: 0 }
    if (total(display) > 0) shown.push(display)
    const foldedEvents = entry.sourceEvents - display.sourceEvents, foldedFailures = entry.signInFailures - display.signInFailures
    if (!foldedEvents && !foldedFailures) continue
    other.sourceEvents += foldedEvents
    other.signInFailures += foldedFailures
    // Countries counts only those left out entirely; a listed country can still add a small folded count.
    if (total(display) === 0) other.countries += 1
  }
  return { windowDays: ATTACK_ORIGIN_WINDOW_DAYS, lookupConfigured: input.lookupConfigured, signInScope: input.signInScope, countries: shown, other, unknown }
}
