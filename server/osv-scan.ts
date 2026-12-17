import { createHash } from 'node:crypto'
import type { DetectionMatch, EventInput } from './data-model.js'
import { canonicalCve, KEV_SOURCE, type KevState } from './kev-catalog.js'
import { isRecord, isUuid, parseRfc3339 } from './private-validation.js'

const identifier = /^[a-zA-Z0-9@][a-zA-Z0-9_.:@+/=!-]{0,159}$/
const severities = new Set(['unknown', 'low', 'medium', 'high', 'critical'])

export class OsvReportError extends Error {
  constructor() { super('OSV-Scanner report could not be validated'); this.name = 'OsvReportError' }
}
function bad(): never { throw new OsvReportError() }
function text(value: unknown): string {
  if (typeof value !== 'string' || !identifier.test(value)) bad()
  return value
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100) bad()
  return value.map(text)
}

/** Converts a bounded OSV v2 report into customer-scoped events. Only exact KEV matches create findings. */
export function parseOsvScan(value: unknown, catalog: KevState): { events: EventInput[]; matches: DetectionMatch[][]; scanId: string } {
  if (!isRecord(value) || Object.keys(value).some(key => !['application', 'scanId', 'scannedAt', 'scannerVersion', 'report'].includes(key)) ||
      typeof value.application !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,79}$/.test(value.application) ||
      typeof value.scanId !== 'string' || !isUuid(value.scanId) ||
      typeof value.scannedAt !== 'string' || parseRfc3339(value.scannedAt) === null ||
      typeof value.scannerVersion !== 'string' || !/^v?2\.\d{1,3}\.\d{1,3}(?:-[a-zA-Z0-9.-]{1,25})?$/.test(value.scannerVersion) ||
      !isRecord(value.report) || !Array.isArray(value.report.results) || value.report.results.length > 100) bad()

  const events: EventInput[] = []
  const matches: DetectionMatch[][] = []
  const seen = new Set<string>()
  const timestamp = new Date(value.scannedAt).toISOString()
  const snapshot = 'snapshot' in catalog ? catalog.snapshot : undefined
  for (const result of value.report.results) {
    if (!isRecord(result) || !Array.isArray(result.packages) || result.packages.length > 1000) bad()
    for (const observation of result.packages) {
      if (!isRecord(observation) || !isRecord(observation.package) ||
          !Array.isArray(observation.vulnerabilities) || observation.vulnerabilities.length > 100) bad()
      const packageName = text(observation.package.name)
      const installedVersion = text(observation.package.version)
      const ecosystem = text(observation.package.ecosystem)
      const groupedAliases = new Map<string, Set<string>>()
      if (observation.groups !== undefined) {
        if (!Array.isArray(observation.groups) || observation.groups.length > 100) bad()
        for (const group of observation.groups) {
          if (!isRecord(group)) bad()
          const aliases = group.aliases === undefined ? [] : ids(group.aliases)
          for (const id of ids(group.ids)) {
            const combined = groupedAliases.get(id) ?? new Set<string>()
            for (const alias of aliases) combined.add(alias)
            if (combined.size > 100) bad()
            groupedAliases.set(id, combined)
          }
        }
      }
      for (const vulnerability of observation.vulnerabilities) {
        if (!isRecord(vulnerability)) bad()
        const advisoryId = text(vulnerability.id)
        const aliases = vulnerability.aliases === undefined ? [] : ids(vulnerability.aliases)
        const canonical = new Set([advisoryId, ...aliases, ...groupedAliases.get(advisoryId) ?? []]
          .map(canonicalCve).filter((id): id is string => id !== null))
        const scannerSeverity = typeof vulnerability.scannerSeverity === 'string' && severities.has(vulnerability.scannerSeverity)
          ? vulnerability.scannerSeverity : 'unknown'
        const fixedVersion = typeof vulnerability.fixedVersion === 'string' && identifier.test(vulnerability.fixedVersion)
          ? vulnerability.fixedVersion : undefined
        for (const cve of canonical.size ? canonical : [null]) {
          const identity = JSON.stringify([value.scanId, value.application, ecosystem, packageName, installedVersion, cve ?? advisoryId])
          const eventId = createHash('sha256').update(identity).digest('hex')
          if (seen.has(eventId)) continue
          if (seen.size >= 100) bad()
          seen.add(eventId)
          const hit = cve && catalog.state === 'fresh' ? catalog.snapshot.entries.get(cve) : undefined
          const status = !cve || catalog.state !== 'fresh' ? 'Exploit status unknown' : hit ? 'Listed in CISA KEV' :
            `Not listed in the catalog snapshot checked at ${snapshot?.retrievedAt}`
          const attributes = {
            category: 'dependency_vulnerability', advisoryId, cve, packageName, installedVersion, ecosystem,
            scanner: 'OSV-Scanner', scannerVersion: value.scannerVersion, scannerSeverity, scanId: value.scanId, kevStatus: status,
            ...(fixedVersion ? { fixedVersion } : {}),
            ...(snapshot ? { kevCatalogVersion: snapshot.version, kevCatalogReleasedAt: snapshot.releasedAt, kevCatalogRetrievedAt: snapshot.retrievedAt } : {}),
            ...(hit ? { kevDateAdded: hit.dateAdded, kevSource: KEV_SOURCE } : {}),
          }
          events.push({
            eventId, timestamp, event: cve ? `Dependency vulnerability ${cve} reported by OSV-Scanner` : 'Dependency vulnerability reported by OSV-Scanner',
            source: 'osv-scanner', host: value.application,
            severity: scannerSeverity === 'critical' || scannerSeverity === 'high' ? 'high' : scannerSeverity === 'low' ? 'low' : 'medium',
            attributes,
          })
          matches.push(hit && cve ? [{
            ruleId: 'VC-007', ruleVersion: '1.0.0', name: 'CISA KEV inventory match', severity: 'high', techniqueId: cve,
            reason: 'CISA lists this CVE in its known-exploited catalog. Verify the installed package and version against the scanner or vendor guidance.',
            evidence: [...Object.entries(attributes).filter(([key]) => key !== 'category').map(([key, item]) => `${key}: ${item}`),
              ...(hit.requiredAction ? [`CISA action: ${hit.requiredAction.slice(0, 1000)}`] : [])],
          }] : [])
        }
      }
    }
  }
  return { events, matches, scanId: value.scanId }
}
