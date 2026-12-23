import { createHash, randomBytes } from 'node:crypto'
import { ValidationError, isRecord } from '../private-validation.js'
import { redactCommandLine } from './redact.js'

export const ENDPOINT_PREFIX = '/api/endpoint/v1'
export const MAX_LOG_ROWS = 1024
export const MAX_LOG_BYTES = 4 * 1024 * 1024
export const MAX_ENROL_BYTES = 64 * 1024
/** Must match the query name in infra/endpoint/osquery.macos.conf. */
export const PROCESS_QUERY_NAME = 'veycord_processes'
const ENROLMENT_CODE_PATTERN = /^vse_[A-Za-z0-9_-]{43}$/
const DEVICE_KEY_PATTERN = /^vsd_[A-Za-z0-9_-]{43}$/

const secret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const newEnrolmentCode = () => secret('vse_')
export const newDeviceKey = () => secret('vsd_')
/** Null for anything that is not shaped like the expected secret, so junk never reaches the database. */
export const enrolmentCodeHash = (value: unknown) => typeof value === 'string' && ENROLMENT_CODE_PATTERN.test(value) ? digest(value) : null
export const deviceKeyHash = (value: unknown) => typeof value === 'string' && DEVICE_KEY_PATTERN.test(value) ? digest(value) : null

export type EndpointPlatform = 'macos' | 'windows' | 'linux'
export type Enrolment = { codeHash: string | null; hostName: string; platform: EndpointPlatform; osVersion: string; agentVersion: string }
export type ProcessRow = {
  event_hash: string; started_at: string; pid: number; parent_pid: number | null; path: string; command_line: string
  redacted: boolean; user_name: string | null; signing_id: string | null; code_directory_hash: string | null
}

/**
 * Values come from software an attacker may be running. Control and text-direction characters could disguise a path
 * on screen, and PostgreSQL rejects NUL and unpaired surrogates, so each becomes a visible replacement mark.
 */
function clean(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  return value.slice(0, limit).replace(/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '\ufffd').trim()
}
const integer = (value: unknown) => /^\d{1,10}$/.test(String(value)) ? Number(value) : null
const record = (value: unknown) => isRecord(value) ? value : {}

export function parseEnrolment(body: unknown): Enrolment {
  if (!isRecord(body)) throw new ValidationError()
  const details = record(body.host_details)
  const system = record(details.system_info)
  const os = record(details.os_version)
  // osquery sends its platform as a bit mask: 2 Windows, 8 Linux, 16 macOS.
  const mask = integer(body.platform_type) ?? 0
  const platform = mask & 16 ? 'macos' : mask & 8 ? 'linux' : mask & 2 ? 'windows' : null
  const hostName = clean(system.computer_name, 255) || clean(system.hostname, 255) || clean(body.host_identifier, 255)
  if (!platform || !hostName) throw new ValidationError()
  return {
    codeHash: enrolmentCodeHash(body.enroll_secret), hostName, platform,
    osVersion: clean(`${clean(os.name, 60)} ${clean(os.version, 59)}`, 120),
    agentVersion: clean(record(details.osquery_info).version, 40),
  }
}

function parseProcess(value: unknown): ProcessRow | null {
  if (!isRecord(value) || value.name !== PROCESS_QUERY_NAME || value.action !== 'added' || !isRecord(value.columns)) return null
  const columns = value.columns
  const pid = integer(columns.pid)
  const seconds = integer(columns.time) || integer(value.unixTime)
  const path = clean(columns.path, 1024)
  if (pid === null || !seconds || !path) return null
  // Redact before the final cut, so shortening can never leave half a secret that no longer matches a pattern.
  const command = redactCommandLine(clean(columns.cmdline, 8192))
  const row = {
    started_at: new Date(seconds * 1000).toISOString(), pid, parent_pid: integer(columns.parent), path,
    command_line: clean(command.text, 4096), redacted: command.redacted,
    user_name: clean(columns.username, 255) || null, signing_id: clean(columns.signing_id, 255) || null,
    code_directory_hash: clean(columns.cdhash, 128) || null,
  }
  return { event_hash: digest(JSON.stringify(Object.values(row))), ...row }
}

export type HealthReason = 'full_disk_access'
/** osquery's own words, from es_utils.cpp in 5.24.1. A changed wording only loses the explanation, not the warning. */
const FULL_DISK_ACCESS_MISSING = 'EndpointSecurity client lacks user TCC permissions'
function healthReason(lines: unknown[]): HealthReason | null {
  return lines.slice(0, MAX_LOG_ROWS).some(line => isRecord(line) && typeof line.message === 'string' && line.message.slice(0, 1024).includes(FULL_DISK_ACCESS_MISSING)) ? 'full_disk_access' : null
}

export type LogBatch = { nodeKey: unknown; kind: 'status'; health: HealthReason | null } | { nodeKey: unknown; kind: 'result'; rows: ProcessRow[]; dropped: number }
/** Unusable rows are counted, never refused: a refused batch is kept and resent by the device without end. */
export function parseLogBatch(body: unknown): LogBatch {
  if (!isRecord(body) || !Array.isArray(body.data)) throw new ValidationError()
  if (body.log_type === 'status') return { nodeKey: body.node_key, kind: 'status', health: healthReason(body.data) }
  if (body.log_type !== 'result') throw new ValidationError()
  const rows = body.data.slice(0, MAX_LOG_ROWS).map(parseProcess).filter(row => row !== null)
  return { nodeKey: body.node_key, kind: 'result', rows, dropped: Math.min(body.data.length - rows.length, 1_000_000) }
}
