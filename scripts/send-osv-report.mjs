import { randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'

const MAX_REPORT_BYTES = 256 * 1024
const token = process.env.VEYCORD_SENTINEL_TOKEN ?? ''
const originValue = process.env.VEYCORD_SENTINEL_ORIGIN ?? ''
const scannerVersion = process.env.OSV_SCANNER_VERSION ?? ''
const [reportPath, application] = process.argv.slice(2)
if (!reportPath || !application || application.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(application) ||
    !/^vsc_[A-Za-z0-9_-]{43}$/.test(token) || !/^v?2\.\d{1,3}\.\d{1,3}(?:-[a-zA-Z0-9.-]{1,25})?$/.test(scannerVersion)) {
  process.stderr.write('Set the Sentinel origin, source token, and OSV-Scanner version, then provide a report file and application name.\n')
  process.exit(2)
}

let origin
try {
  origin = new URL(originValue)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  if (origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/' || (origin.protocol !== 'https:' && !(loopback && origin.protocol === 'http:'))) throw new Error()
} catch {
  process.stderr.write('Use a valid HTTPS Sentinel origin or local loopback HTTP.\n')
  process.exit(2)
}

let report
try {
  const file = await open(reportPath)
  try {
    const metadata = await file.stat()
    if (!metadata.isFile() || metadata.size > MAX_REPORT_BYTES) throw new Error()
    const buffer = Buffer.alloc(MAX_REPORT_BYTES + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset > MAX_REPORT_BYTES) throw new Error()
    report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset)))
  } finally {
    await file.close()
  }
  // Upload only dependency evidence, never local source paths or the full scanner report.
  report = { results: report.results.map(({ packages }) => ({
    packages: packages.map(({ package: pkg, vulnerabilities, groups }) => ({
      package: { name: pkg.name, version: pkg.version, ecosystem: pkg.ecosystem },
      vulnerabilities: vulnerabilities.map(({ id, aliases, scannerSeverity, fixedVersion }) => ({ id, aliases, scannerSeverity, fixedVersion })),
      ...(groups === undefined ? {} : { groups: groups.map(({ ids, aliases }) => ({ ids, aliases })) }),
    })),
  })) }
} catch {
  process.stderr.write('The OSV-Scanner report is missing, too large, or invalid JSON.\n')
  process.exit(2)
}

const scanId = process.env.VEYCORD_SCAN_ID ?? randomUUID()
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scanId)) {
  process.stderr.write('VEYCORD_SCAN_ID must be a UUID.\n')
  process.exit(2)
}
const scannedAt = process.env.VEYCORD_SCANNED_AT ?? new Date().toISOString()
const body = JSON.stringify({ application, scanId, scannedAt, scannerVersion, report })
if (Buffer.byteLength(body, 'utf8') > MAX_REPORT_BYTES) {
  process.stderr.write('The wrapped OSV-Scanner report exceeds the 256 KiB receiver limit.\n')
  process.exit(2)
}

try {
  const response = await fetch(new URL('/api/collector/v1/osv-scans', origin), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
    body,
  })
  let result
  try { result = await response.json() } catch { throw new Error('Sentinel returned an invalid response') }
  if (!response.ok) throw new Error(`Sentinel returned HTTP ${response.status}`)
  process.stdout.write(`Scan ${scanId} accepted. ${result.data.accepted} events stored, ${result.data.duplicates} duplicate events, ${result.data.findings} findings. KEV catalog status: ${result.data.catalog.status}.\n`)
  process.stdout.write(`For safe retries, keep VEYCORD_SCAN_ID=${scanId} and VEYCORD_SCANNED_AT=${scannedAt}.\n`)
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Sentinel upload failed'}\n`)
  process.stderr.write(`Retry with the same scan identity, VEYCORD_SCAN_ID=${scanId}.\n`)
  process.exitCode = 1
}
