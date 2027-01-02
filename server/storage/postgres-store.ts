import { HeavyReads } from './heavy-reads.js'
import { assertDatabaseUrlParameters } from '../database-url-policy.js'
import { CollectorDeniedError, type CollectorDecision } from '../collector-contract.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { currentWorkspace, runInWorkspace } from '../workspace-context.js'
import { createHash, randomUUID } from 'node:crypto'
import { Pool, type PoolClient } from 'pg'
import type {
  DataStore,
  DetectionMatch,
  EventInput,
  IngestResult,
  EventCounts, EventQuery,
  PageResult,
  WorkspaceAnalytics,
  OperationsStatus,
  AuditEntry,
  SeverityLevel,
  StoreSummary,
  StoredCase,
  StoredEvent,
  StoredFinding,
  SourceHealth,
  CaseActivity,
  CaseDisposition,
  CaseReport,
  WorkspaceMember,
  CollectorSource,
  Endpoint,
  EndpointProcess,
  EndpointProcessQuery,
  EndpointStore,
  UptimeAdded,
  UptimeAlert,
  UptimeCheck,
  UptimeEmail,
  UptimeOutage,
  UptimeOverview,
  UptimeSchedule,
  UptimeState,
  UptimeStore,
  ConnectionWatchStore,
  FindingAlert,
  FindingAlertSchedule,
  FindingAlertStore,
  FindingEmail,
  FindingEmailLevel,
  WeeklyEmail,
  FindingStory,
} from '../data-model.js'
import { COLLECTOR_SOURCE_PATTERN } from '../collector-contract.js'
import { endpointCondition } from '../endpoint/condition.js'
import type { CheckResult } from '../uptime/checker.js'
import { isCheckReason } from '../uptime/reasons.js'
import type { AiStyle, AiTask } from '../ai/client.js'
import type { AiClaim, AiFinish, AiOverview, AiStore } from '../ai/desk.js'
import type { BriefingItem, CaseFacts, FactEvent, FindingFacts } from '../ai/facts.js'
import { FAILED_SIGN_IN_WINDOW_MINUTES, failedSignInRule } from '../detections.js'
import { linkKeys } from '../stories.js'
import { raiseStories, readStory, repeatsSignIn } from './stories.js'

const MAX_BATCH = 200
const MAX_BATCH_BYTES = 1_048_576
const MAX_BATCH_FINDINGS = 1000
const MAX_PAGE = 100
const SEVERITIES = new Set<SeverityLevel>(['high', 'medium', 'low'])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
// Heavy tenant reads release a shared pool connection well before the pool-wide 5 s limit.
const HEAVY_READ_STATEMENT_TIMEOUT = '1500ms'
const DATA_TABLES = ['workspaces', 'events', 'findings', 'cases', 'audit_entries', 'collector_credentials', 'case_activity', 'endpoints', 'endpoint_enrolments', 'endpoint_credentials', 'endpoint_processes', 'uptime_monitors', 'uptime_days', 'uptime_outages', 'uptime_alerts', 'uptime_reads', 'uptime_email_days', 'ai_settings', 'ai_requests', 'ai_days', 'finding_alerts', 'finding_alert_reads', 'finding_email_days']

export class StoreInputError extends Error {
  constructor(message = 'Storage input is invalid') {
    super(message)
    this.name = 'StoreInputError'
  }
}

export class StoreNotFoundError extends Error {
  constructor(message = 'Record not found') {
    super(message)
    this.name = 'StoreNotFoundError'
  }
}

export class StorageOperationError extends Error {
  constructor() {
    super('Database operation failed')
    this.name = 'StorageOperationError'
  }
}

/** The key is valid, but it was made for another app. The sender must keep its events and fix its settings. */
export class CollectorSourceError extends StoreInputError {}

export class StoreQuotaError extends Error {
  /** The app whose own share is used up, when the workspace itself still has room. */
  constructor(message = 'Workspace capacity reached', readonly share = false) {
    super(message)
    this.name = 'StoreQuotaError'
  }
}

export class CaseConflictError extends Error {
  constructor() { super('Case was changed by another analyst'); this.name = 'CaseConflictError' }
}

type PgEventRow = {
  id: string
  event_id: string
  timestamp: Date
  received_at: Date
  event: string
  source: string
  host: string
  event_user: string | null
  src_ip: string | null
  severity: SeverityLevel
  outcome: string | null
  attributes: Record<string, string | number | boolean | null>
  raw: string | null
}

/** One app may fill this much of a workspace while other apps are connected. Must match make_room_for_events in db/migrations/021_full_workspace.sql. */
const SOURCE_SHARE = 0.8
/**
 * Anyone can cause failed sign-ins through a customer's own login form, so they must not fill the workspace. Past half
 * full, only as many are kept as a finding needs. Past three quarters, those an existing finding covers are not kept
 * either. An attack without a finding is always kept, or filling the space would switch the detection off. When the
 * space runs out, the oldest failed sign-ins make room (db/migrations/021_full_workspace.sql).
 */
const THIN_SIGN_INS_AT = 0.5
const COVERED_SIGN_INS_AT = 0.75
/** Administrators hear about it while there is still time to act. */
const WARN_AT = 0.8
/** Each step removes at most 5,000 events. */
const MOST_CLEANUP_STEPS = 10
const CLEANUP_MS = 3_000
const NO_ROOM_MS = 30_000
const isFailedSignIn = ({ outcome, attributes }: EventInput) => String(attributes?.category).toLowerCase() === 'authentication' && attributes?.failureCount == null
  && (['failure', 'failed', 'denied'].includes(String(outcome).toLowerCase()) || String(attributes?.action).toLowerCase() === 'login_failed')
/** Nothing but a sign-in that worked. Another action, such as a changed authenticator, is never thinned. */
const isPlainSignIn = ({ outcome, attributes }: EventInput) => String(attributes?.category).toLowerCase() === 'authentication' && attributes?.failureCount == null
  && ['success', 'succeeded', 'allowed'].includes(String(outcome).toLowerCase()) && ['', 'login_succeeded'].includes(String(attributes?.action ?? '').toLowerCase())
/** Must match the index condition in db/migrations/015_failed_sign_ins.sql. The alias is a constant, never input. */
const failedSignIn = (alias: 'e' | 'p' | 'o') => `lower(${alias}.attributes->>'category') = 'authentication'
  AND (lower(${alias}.outcome) IN ('failure','failed','denied') OR lower(${alias}.attributes->>'action') = 'login_failed')
  AND ${alias}.attributes->>'failureCount' IS NULL`
/** An open finding covers an hour around its event, a resolved one only its own window. Arguments are constants, never input. */
const coveredByFinding = (source: string, time: string, minutes: string, rule: string) => `EXISTS (
  SELECT 1 FROM events o JOIN findings f ON f.workspace_id = o.workspace_id AND f.event_uuid = o.id AND f.rule_id = ${rule}
   WHERE o.workspace_id = $1 AND o.source = ${source} AND ${failedSignIn('o')}
     AND o.timestamp BETWEEN ${time} - interval '1 hour' AND ${time} + interval '1 hour'
     AND (f.status <> 'resolved' OR o.timestamp BETWEEN ${time} - make_interval(mins => ${minutes}) AND ${time} + make_interval(mins => ${minutes})))`
/** Capitals and a space cannot appear in a real source key, so practice never meets real activity. */
const PRACTICE_SOURCE = 'Practice app'

type PgFindingRow = {
  id: string
  rule_id: string
  rule_version: string | null
  name: string
  severity: SeverityLevel
  technique_id: string
  reason: string
  evidence: string[]
  status: StoredFinding['status']
  event_id: string
  timestamp: Date
  host: string
  source: string
}

type PgCaseRow = {
  id: string
  title: string
  note: string
  status: StoredCase['status']
  finding_id: string | null
  disposition: CaseDisposition
  assignee_id: string | null
  assignee_name: string | null
  version: number
  created_at: Date
  updated_at: Date
}

type PgOutage = { started_at: Date; ended_at: Date | null; reason: string; status_code: number | null }
const toOutage = (row: PgOutage): UptimeOutage => ({ startedAt: row.started_at.toISOString(), endedAt: row.ended_at?.toISOString() ?? null, reason: isCheckReason(row.reason) ? row.reason : 'connection', status: row.status_code })

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value)
}

function validateInstant(value: string): boolean {
  const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d{1,3})?(Z|([+-])(\d\d):(\d\d))$/.exec(value)
  if (!match) return false
  const [, yearRaw, monthRaw, dayRaw, hourRaw, minuteRaw, secondRaw, , , offsetHourRaw, offsetMinuteRaw] = match
  const year = Number(yearRaw)
  const month = Number(monthRaw)
  const day = Number(dayRaw)
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = month === 2 ? (isLeap ? 29 : 28)
    : [4, 6, 9, 11].includes(month) ? 30
      : month >= 1 && month <= 12 ? 31 : 0
  return year > 0 && day >= 1 && day <= days && Number(hourRaw) <= 23 && Number(minuteRaw) <= 59 &&
    Number(secondRaw) <= 59 && Number(offsetHourRaw ?? 0) <= 23 && Number(offsetMinuteRaw ?? 0) <= 59 &&
    Number.isFinite(Date.parse(value))
}

function boundedString(value: unknown, label: string, max: number, required = true): string | undefined {
  if (value === undefined || value === null) {
    if (required) throw new StoreInputError(`${label} is required`)
    return undefined
  }
  if (typeof value !== 'string' || (required && value.trim().length === 0) || value.length > max) {
    throw new StoreInputError(`${label} is invalid`)
  }
  return value
}

function validateEvent(event: EventInput): void {
  if (!event || typeof event !== 'object') throw new StoreInputError()
  boundedString(event.eventId, 'eventId', 200)
  boundedString(event.event, 'event', 500)
  boundedString(event.source, 'source', 128)
  boundedString(event.host, 'host', 255)
  boundedString(event.user, 'user', 255, false)
  boundedString(event.srcIp, 'srcIp', 80, false)
  boundedString(event.outcome, 'outcome', 80, false)
  if (!validateInstant(event.timestamp) || !SEVERITIES.has(event.severity)) throw new StoreInputError()
  if (event.raw !== undefined && (typeof event.raw !== 'string' || Buffer.byteLength(event.raw, 'utf8') > 32768)) throw new StoreInputError()
  if (event.attributes !== undefined) {
    if (!event.attributes || typeof event.attributes !== 'object' || Array.isArray(event.attributes)) throw new StoreInputError()
    const entries = Object.entries(event.attributes)
    let attributesBytes: number
    try {
      attributesBytes = Buffer.byteLength(JSON.stringify(event.attributes), 'utf8')
    } catch {
      throw new StoreInputError()
    }
    if (entries.length > 64 || attributesBytes > 16384) throw new StoreInputError()
    for (const [key, value] of entries) {
      if (key.length === 0 || key.length > 128 || !['string', 'number', 'boolean', 'object'].includes(typeof value)) throw new StoreInputError()
      if (typeof value === 'string' && value.length > 2048) throw new StoreInputError()
      if (typeof value === 'number' && !Number.isFinite(value)) throw new StoreInputError()
      if (value !== null && typeof value === 'object') throw new StoreInputError()
    }
  }
}

function validateMatch(match: DetectionMatch): void {
  if (!match || typeof match !== 'object') throw new StoreInputError()
  boundedString(match.ruleId, 'ruleId', 120)
  if (match.ruleVersion != null && (typeof match.ruleVersion !== 'string' || !/^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/.test(match.ruleVersion))) throw new StoreInputError()
  boundedString(match.name, 'name', 200)
  boundedString(match.techniqueId, 'techniqueId', 40)
  boundedString(match.reason, 'reason', 1000)
  if (!SEVERITIES.has(match.severity) || !Array.isArray(match.evidence) || match.evidence.length > 20) throw new StoreInputError()
  let evidenceSize = 0
  for (const evidence of match.evidence) {
    boundedString(evidence, 'evidence', 2000)
    evidenceSize += Buffer.byteLength(evidence, 'utf8')
  }
  if (evidenceSize > 16000) throw new StoreInputError()
}

function encodeCursor(timestamp: Date, id: string, fingerprint: string): string {
  return Buffer.from(JSON.stringify({ v: 1, timestamp: timestamp.toISOString(), id, fingerprint }), 'utf8').toString('base64url')
}

function decodeCursor(value: string | undefined, fingerprint: string): { timestamp: string; id: string } | null {
  if (value === undefined) return null
  if (value.length > 1000 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new StoreInputError('Cursor is invalid')
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, unknown>
    if (parsed.v !== 1 || typeof parsed.timestamp !== 'string' || !validateInstant(parsed.timestamp) ||
      typeof parsed.id !== 'string' || !isUuid(parsed.id) || parsed.fingerprint !== fingerprint) throw new Error()
    return { timestamp: parsed.timestamp, id: parsed.id }
  } catch {
    throw new StoreInputError('Cursor is invalid')
  }
}

function eventFromRow(row: PgEventRow): StoredEvent {
  return {
    id: row.id,
    eventId: row.event_id,
    timestamp: row.timestamp.toISOString(),
    receivedAt: row.received_at.toISOString(),
    event: row.event,
    source: row.source,
    host: row.host,
    ...(row.event_user === null ? {} : { user: row.event_user }),
    ...(row.src_ip === null ? {} : { srcIp: row.src_ip }),
    severity: row.severity,
    ...(row.outcome === null ? {} : { outcome: row.outcome }),
    attributes: row.attributes,
    ...(row.raw === null ? {} : { raw: row.raw }),
  }
}

function findingFromRow(row: PgFindingRow): StoredFinding {
  return {
    id: row.id,
    ruleId: row.rule_id,
    ruleVersion: row.rule_version,
    name: row.name,
    severity: row.severity,
    techniqueId: row.technique_id,
    reason: row.reason,
    evidence: row.evidence,
    eventId: row.event_id,
    timestamp: row.timestamp.toISOString(),
    host: row.host,
    source: row.source,
    status: row.status,
  }
}

function caseFromRow(row: PgCaseRow): StoredCase {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    status: row.status,
    disposition: row.disposition,
    assigneeId: row.assignee_id,
    assigneeName: row.assignee_name ?? null,
    version: row.version,
    findingId: row.finding_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

export function makePoolOptions(connectionString: string, allowLocalInsecure: boolean) {
  let parsed: URL
  try {
    parsed = new URL(connectionString)
  } catch {
    throw new Error('Database connection configuration is invalid')
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') throw new Error('Database connection configuration is invalid')
  assertDatabaseUrlParameters(parsed)
  const host = parsed.hostname.toLowerCase()
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'
  const sslmode = parsed.searchParams.get('sslmode')
  if (parsed.searchParams.has('sslcert') || parsed.searchParams.has('sslkey') || parsed.searchParams.has('sslrootcert')) {
    throw new Error('Database TLS settings must use the platform trust store')
  }
  let ssl: false | { rejectUnauthorized: true }
  if (sslmode === 'verify-full') {
    ssl = { rejectUnauthorized: true }
    parsed.searchParams.delete('sslmode')
  } else if (isLoopback && allowLocalInsecure && (sslmode === null || sslmode === 'disable')) {
    ssl = false
    parsed.searchParams.delete('sslmode')
  } else {
    throw new Error('Remote PostgreSQL requires sslmode=verify-full; local plaintext requires allowLocalInsecure=true')
  }
  return {
    connectionString: parsed.toString(),
    ssl,
    max: 8,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
    statement_timeout: 5000,
    query_timeout: 7000,
    keepAlive: true,
  }
}

export class PostgresStore implements DataStore, EndpointStore, UptimeStore, UptimeSchedule, AiStore, FindingAlertStore, FindingAlertSchedule, ConnectionWatchStore {
  private readonly pool: Pool
  // The pool has eight connections, so two always stay free for ordinary pages however busy searches and writes are.
  private readonly heavyReads = new HeavyReads({ total: 3, perWorkspace: 2, waiting: 60, waitMs: 3000 })
  // Writes in one workspace queue behind each other anyway. Waiting here keeps that queue from holding connections.
  private readonly writes = new HeavyReads({ total: 3, perWorkspace: 1, waiting: 60, waitMs: 3000 })
  private readonly defaultWorkspaceId: string
  private readonly identityEnabled: boolean
  private readonly countryOf: (address: string) => string | null
  /** Called after the change is saved, never inside its transaction. */
  private readonly onChange: (workspaceId: string, change: { events?: number; work?: boolean }) => void

  private readonly actorContext = new AsyncLocalStorage<string>()
  private get workspaceId(): string { return currentWorkspace(this.defaultWorkspaceId) }
  runInWorkspace<T>(workspaceId: string, operation: () => Promise<T>): Promise<T> {
    return runInWorkspace(workspaceId, operation)
  }
  runAsActor<T>(userId: string, operation: () => Promise<T>): Promise<T> {
    if (!userId || userId.length > 128) throw new StoreInputError('Actor is invalid')
    return this.actorContext.run(userId, operation)
  }
  constructor(options: { connectionString: string; workspaceId: string; allowLocalInsecure?: boolean; identityEnabled?: boolean; countryOf?: (address: string) => string | null; onChange?: (workspaceId: string, change: { events?: number; work?: boolean }) => void }) {
    if (!options || typeof options.connectionString !== 'string' || !isUuid(options.workspaceId)) {
      throw new Error('Storage configuration is invalid')
    }
    this.defaultWorkspaceId = options.workspaceId
    this.identityEnabled = options.identityEnabled === true
    this.countryOf = options.countryOf ?? (() => null)
    this.onChange = options.onChange ?? (() => {})
    try {
      this.pool = new Pool(makePoolOptions(options.connectionString, options.allowLocalInsecure === true))
      this.pool.on('error', () => {})
      // A connection in use has no other listener, and an unhandled error there would stop the whole process.
      this.pool.on('connect', client => { client.on('error', () => {}) })
    } catch {
      throw new Error('Database connection configuration is invalid')
    }
  }

  private async withWorkspace<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect().catch(() => { throw new StorageOperationError() })
    let inTransaction = false
    try {
      await client.query('BEGIN')
      inTransaction = true
      await this.assertRuntimeRole(client)
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [this.workspaceId])
      const result = await operation(client)
      await client.query('COMMIT')
      inTransaction = false
      return result
    } catch (cause) {
      if (inTransaction) await client.query('ROLLBACK').catch(() => {})
      if (cause instanceof StoreInputError || cause instanceof StoreNotFoundError || cause instanceof CaseConflictError || cause instanceof StoreQuotaError || cause instanceof StorageOperationError || cause instanceof CollectorDeniedError) throw cause
      throw new StorageOperationError()
    } finally {
      client.release()
    }
  }

  /** Takes a place first and a connection second, so waiting searches never hold connections. */
  private heavyRead<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.heavyReads.run(this.workspaceId, () => this.withWorkspace(async (client) => {
      await this.limitHeavyRead(client)
      return operation(client)
    }), () => new StorageOperationError())
  }

  private write<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.writes.run(this.workspaceId, () => this.withWorkspace(async (client) => {
      await this.lockWorkspaceWrites(client)
      return operation(client)
    }), () => new StorageOperationError())
  }

  private async limitHeavyRead(client: PoolClient): Promise<void> {
    await client.query("SELECT set_config('statement_timeout', $1, true)", [HEAVY_READ_STATEMENT_TIMEOUT])
  }

  private async assertRuntimeRole(client: PoolClient): Promise<void> {
    const result = await client.query<{ role_name: string; superuser: boolean; bypass_rls: boolean; owns_data: boolean }>(
      `SELECT current_user AS role_name,
              r.rolsuper AS superuser,
              r.rolbypassrls AS bypass_rls,
              EXISTS (
                SELECT 1 FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public'
                  AND c.relname = ANY($1::text[])
                  AND c.relowner = r.oid
              ) AS owns_data
         FROM pg_roles r WHERE r.rolname = current_user`,
      [DATA_TABLES],
    )
    const role = result.rows[0]
    if (!role || role.role_name !== 'sentinel_app' || role.superuser || role.bypass_rls || role.owns_data) {
      throw new StorageOperationError()
    }
  }

  private async lockWorkspaceWrites(client: PoolClient): Promise<void> {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 74203031))', [this.workspaceId])
  }

  private async getWorkspaceLimits(client: PoolClient): Promise<{ maxEvents: number; maxEventBytes: number; maxCases: number; maxAuditEntries: number; retentionDays: number }> {
    const result = await client.query<{ max_events: string; max_event_bytes: string; max_cases: number; max_audit_entries: number; retention_days: number }>(
      `SELECT max_events, max_event_bytes, max_cases, max_audit_entries, retention_days FROM workspaces WHERE id = $1`,
      [this.workspaceId],
    )
    const row = result.rows[0]
    if (!row) throw new StorageOperationError()
    return { maxEvents: Number(row.max_events), maxEventBytes: Number(row.max_event_bytes), maxCases: row.max_cases, maxAuditEntries: row.max_audit_entries, retentionDays: row.retention_days }
  }

  private async appendAudit(
    client: PoolClient,
    action: AuditEntry['action'],
    actor: AuditEntry['actor'],
    resourceId: string | null,
    details: AuditEntry['details'],
  ): Promise<void> {
    const capacity = await client.query<{ used: string; maximum: number }>(
      'SELECT (SELECT count(*) FROM audit_entries WHERE workspace_id=$1) AS used, max_audit_entries AS maximum FROM workspaces WHERE id=$1', [this.workspaceId],
    )
    if (!capacity.rows[0] || Number(capacity.rows[0].used) >= capacity.rows[0].maximum) throw new StoreQuotaError()
    await client.query(
      `INSERT INTO audit_entries (id, workspace_id, action, actor, resource_id, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [randomUUID(), this.workspaceId, action, this.actorContext.getStore() ? 'user' : actor, resourceId, JSON.stringify(this.actorContext.getStore() ? { ...details, actorId:this.actorContext.getStore() } : details)],
    )
  }

  async ping(): Promise<void> {
    await this.withWorkspace(async (client) => { await client.query('SELECT 1') })
  }

  async resolveCollectorWorkspace(hash: string): Promise<string | null> {
    return this.withWorkspace(async client => {
      const result=await client.query<{workspace_id:string|null}>('SELECT public.resolve_collector_workspace($1) AS workspace_id',[hash])
      return result.rows[0]?.workspace_id??null
    })
  }

  async summary(): Promise<StoreSummary> {
    return this.withWorkspace(async (client) => {
      const result = await client.query<{
        event_count: string
        finding_count: string
        open_case_count: string
        latest_event_at: Date | null
        fullness: number
        storage_refused_at: Date | null
      }>(
        `SELECT (SELECT count(*) FROM events WHERE workspace_id = $1) AS event_count,
                (SELECT count(*) FROM findings WHERE workspace_id = $1) AS finding_count,
                (SELECT count(*) FROM cases WHERE workspace_id = $1 AND status = 'open') AS open_case_count,
                (SELECT max(timestamp) FROM events WHERE workspace_id = $1) AS latest_event_at,
                w.storage_refused_at, (SELECT GREATEST(count(*)::float8 / w.max_events, COALESCE(sum(quota_bytes), 0)::float8 / w.max_event_bytes) FROM events WHERE workspace_id = $1) AS fullness
           FROM workspaces w WHERE w.id = $1`,
        [this.workspaceId],
      )
      const row = result.rows[0]
      if (!row) throw new StorageOperationError()
      return {
        eventCount: Number(row.event_count),
        findingCount: Number(row.finding_count),
        openCaseCount: Number(row.open_case_count),
        latestEventAt: row.latest_event_at?.toISOString() ?? null,
        storage: { percent: Math.min(100, Math.floor(row.fullness * 100)), refusedAt: row.storage_refused_at?.toISOString() ?? null },
      }
    })
  }

  async authorizeCollector(hash: string): Promise<CollectorDecision> {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new StoreInputError()
    return this.withWorkspace(async client => {
      const result = await client.query<{ id: string; source: string; request_count: number; retry: number }>(
        `UPDATE collector_credentials SET
           request_count = CASE WHEN window_start >= date_trunc('minute', statement_timestamp()) THEN LEAST(request_count + 1, 11) ELSE 1 END,
           window_start = GREATEST(window_start, date_trunc('minute', statement_timestamp()))
         WHERE workspace_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at > statement_timestamp()
         RETURNING id, source, request_count,
           LEAST(60, GREATEST(1, CEIL(EXTRACT(EPOCH FROM window_start + interval '1 minute' - statement_timestamp()))))::int AS retry`,
        [this.workspaceId, hash],
      )
      const row = result.rows[0]
      if (!row) return null
      return row.request_count > 10 ? { allowed: false, retryAfterSeconds: row.retry } : { allowed: true, id: row.id, source: row.source }
    })
  }

  async ingest(events: EventInput[], matches: DetectionMatch[][]): Promise<IngestResult> {
    return this.ingestBatch(events, matches)
  }

  async ingestFromCollector(hash: string, events: EventInput[], matches: DetectionMatch[][]) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new StoreInputError()
    return this.ingestBatch(events, matches, hash)
  }

  private readonly noRoomUntil = new Map<string, number>()

  private async ingestBatch(events: EventInput[], matches: DetectionMatch[][], collectorHash?: string): Promise<IngestResult> {
    if (!Array.isArray(events) || events.length > MAX_BATCH || !Array.isArray(matches) || matches.length !== events.length) throw new StoreInputError()
    let batchBytes = 0
    let batchFindingCount = 0
    events.forEach((event, index) => {
      validateEvent(event)
      try {
        batchBytes += Buffer.byteLength(JSON.stringify(event), 'utf8')
      } catch {
        throw new StoreInputError()
      }
      if (!Array.isArray(matches[index]) || matches[index].length > 20) throw new StoreInputError()
      matches[index].forEach(validateMatch)
      batchFindingCount += matches[index].length
      batchBytes += Buffer.byteLength(JSON.stringify(matches[index]), 'utf8')
    })
    if (batchBytes > MAX_BATCH_BYTES || batchFindingCount > MAX_BATCH_FINDINGS) throw new StoreInputError()
    // Looking for room is the costly part, and other workspaces wait for their turn meanwhile. When nothing could go, an app
    // that keeps sending is only told whether the delivery fits as it is.
    const app = JSON.stringify([this.workspaceId, events[0]?.source])
    const room = !((this.noRoomUntil.get(app) ?? 0) > Date.now())
    const store = () => this.write(client => this.storeBatch(client, events, matches, collectorHash, room))
    const report = (share: boolean) => this.withWorkspace(client => client.query('SELECT public.raise_storage_alert($1)', [share ? 'share' : 'full'])).then(() => this.onChange(this.workspaceId, { work: true }), () => {})
    const result = await store().catch(async error => {
      if (!collectorHash || !(error instanceof StoreQuotaError)) throw error
      // A refusal also undoes the room that was made. Far over the limit, as after a second app is connected, one delivery
      // cannot make enough, so it is made apart from the delivery and in steps that hold the workspace only briefly.
      let removed = 0
      const started = Date.now()
      for (let step = 0; room && step < MOST_CLEANUP_STEPS && Date.now() - started < CLEANUP_MS; step += 1) {
        const count = await this.write(async client => (await client.query<{ removed: number }>('SELECT removed FROM public.make_room_for_events($1,$2,0,0)', [events[0].source, error.share])).rows.reduce((sum, row) => sum + row.removed, 0)).catch(async failure => { await report(error.share); throw failure })
        removed += count
        if (count === 0) break
      }
      try {
        if (removed > 0) return await store()
      } catch (again) { if (!(again instanceof StoreQuotaError)) throw again; error = again }
      if (room && removed === 0) {
        if (this.noRoomUntil.size >= 1000) this.noRoomUntil.clear()
        this.noRoomUntil.set(app, Date.now() + NO_ROOM_MS)
      }
      // Recorded apart from the refused delivery, which was undone. The sender gets its answer either way.
      await report(error.share)
      throw error
    })
    if (result.accepted > 0) this.onChange(this.workspaceId, { events: result.accepted, work: result.findings > 0 })
    return result
  }

  private async storeBatch(client: PoolClient, events: EventInput[], matches: DetectionMatch[][], collectorHash?: string, makeRoom = true): Promise<IngestResult> {
    let collectorId: string | undefined
    let collectorSource: string | undefined
    if (collectorHash) {
      const credential = (await client.query<{ id: string; source: string }>(
        `SELECT id, source FROM collector_credentials WHERE workspace_id=$1 AND token_hash=$2
           AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR SHARE`, [this.workspaceId, collectorHash],
      )).rows[0]
      if (!credential) throw new CollectorDeniedError()
      if (events.some(event => event.source !== credential.source)) throw new CollectorSourceError()
      collectorId = credential.id
      // With other apps connected, one key may fill four fifths of the space, so a stolen one cannot silence the rest.
      const shared = await client.query(`SELECT 1 FROM collector_credentials WHERE workspace_id=$1 AND source<>$2 AND revoked_at IS NULL AND expires_at > clock_timestamp() LIMIT 1`, [this.workspaceId, credential.source])
      if (shared.rowCount) collectorSource = credential.source
    }
    const limits = await this.getWorkspaceLimits(client)
    const usage = await client.query<{ event_count: string; event_bytes: string; source_count: string; source_bytes: string }>(
      `SELECT count(*) AS event_count, COALESCE(sum(quota_bytes), 0) AS event_bytes, count(*) FILTER (WHERE source = $2) AS source_count,
              COALESCE(sum(quota_bytes) FILTER (WHERE source = $2), 0) AS source_bytes FROM events WHERE workspace_id = $1`,
      [this.workspaceId, collectorSource ?? null],
    )
    let eventCount = Number(usage.rows[0].event_count)
    let eventBytes = Number(usage.rows[0].event_bytes)
    let sourceCount = Number(usage.rows[0].source_count)
    let sourceBytes = Number(usage.rows[0].source_bytes)
    let accepted = 0
    let duplicates = 0
    let findings = 0
    let acceptedBytes = 0
    let skipped = 0
    const stored: string[] = []
    const raised: string[] = []
    // Oldest first, and a failure before a sign-in of the same moment: what is kept depends on what came before.
    const times = events.map(event => Date.parse(event.timestamp))
    const order = events.map((_, index) => index).sort((a, b) => times[a] - times[b] || Number(isFailedSignIn(events[b])) - Number(isFailedSignIn(events[a])))
    for (const [position, index] of order.entries()) {
      const input = events[index]
      const fullness = Math.max(eventCount / limits.maxEvents, eventBytes / limits.maxEventBytes)
      if (collectorId && fullness >= THIN_SIGN_INS_AT && isFailedSignIn(input) && await this.enoughFailedSignIns(client, input, fullness >= COVERED_SIGN_INS_AT)) {
        skipped += 1
        continue
      }
      const { person, visitor } = linkKeys(this.workspaceId, input)
      if (collectorId && fullness >= THIN_SIGN_INS_AT && matches[index].length === 0 && isPlainSignIn(input) && await repeatsSignIn(client, this.workspaceId, input.source, input.timestamp, person, visitor)) {
        skipped += 1
        continue
      }
      const inserted = await client.query<{ id: string; quota_bytes: string }>(
        `INSERT INTO events (id, workspace_id, event_id, timestamp, event, source, host, event_user, src_ip, severity, outcome, attributes, raw, src_country, person_key, visitor_key, quota_bytes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16,
           octet_length(jsonb_build_object(
             'eventId', $3::varchar,
             'timestamp', to_char($4 AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
             'event', $5::varchar, 'source', $6::varchar, 'host', $7::varchar, 'user', $8::varchar, 'srcIp', $9::varchar,
             'severity', $10::varchar, 'outcome', $11::varchar, 'attributes', $12::jsonb, 'raw', $13::text
           )::text))
         ON CONFLICT (workspace_id, source, event_id) DO NOTHING
         RETURNING id, quota_bytes`,
        [randomUUID(), this.workspaceId, input.eventId, input.timestamp, input.event, input.source, input.host,
          input.user ?? null, input.srcIp ?? null, input.severity, input.outcome ?? null,
          JSON.stringify(input.attributes ?? {}), input.raw ?? null, this.resolveCountry(input.srcIp), person, visitor],
      )
      if (inserted.rowCount === 0) {
        duplicates += 1
        continue
      }
      const bytes = Number(inserted.rows[0].quota_bytes)
      const full = () => eventCount + 1 > limits.maxEvents || eventBytes + bytes > limits.maxEventBytes
      const shareUsed = () => collectorSource !== undefined && (sourceCount + accepted + 1 > limits.maxEvents * SOURCE_SHARE || sourceBytes + acceptedBytes + bytes > limits.maxEventBytes * SOURCE_SHARE)
      for (const [needed, share] of [[shareUsed, true], [full, false]] as const) {
        if (!collectorId || !makeRoom || !needed()) continue
        const room = await client.query<{ event_source: string; removed: number; removed_bytes: string }>('SELECT * FROM public.make_room_for_events($1,$2,$3,$4)', [input.source, share, events.length - position - 1, bytes * (events.length - position - 1)])
        for (const row of room.rows) {
          eventCount -= row.removed; eventBytes -= Number(row.removed_bytes)
          if (row.event_source === collectorSource) { sourceCount -= row.removed; sourceBytes -= Number(row.removed_bytes) }
        }
      }
      if (full()) throw new StoreQuotaError()
      if (shareUsed()) throw new StoreQuotaError('This app has used its share of the workspace. The rest is kept for your other apps.', true)
      eventCount += 1
      eventBytes += bytes
      acceptedBytes += bytes
      accepted += 1
      stored.push(inserted.rows[0].id)
      for (const match of matches[index]) {
        const finding = await client.query<{ id: string }>(
          `INSERT INTO findings (id, workspace_id, event_uuid, rule_id, name, severity, technique_id, reason, evidence, rule_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
           ON CONFLICT (workspace_id, event_uuid, rule_id) DO NOTHING RETURNING id`,
          [randomUUID(), this.workspaceId, inserted.rows[0].id, match.ruleId, match.name, match.severity,
            match.techniqueId, match.reason, JSON.stringify(match.evidence), match.ruleVersion ?? null],
        )
        findings += finding.rowCount ?? 0
        raised.push(...finding.rows.map(row => row.id))
      }
    }
    const signIns = await this.raiseFailedSignIns(client, stored)
    findings += signIns.length
    raised.push(...signIns)
    const stories = await raiseStories(client, this.workspaceId, stored)
    findings += stories.length
    raised.push(...stories)
    // Not for what a signed-in person adds, such as sample events or the practice attack: they are looking at it already.
    if (raised.length > 0 && !this.actorContext.getStore()) await client.query('SELECT public.raise_finding_alerts($1::uuid[])', [raised])
    if (accepted > 0 && collectorId && Math.max(eventCount / limits.maxEvents, eventBytes / limits.maxEventBytes) > WARN_AT) await client.query("SELECT public.raise_storage_alert('low')")
    if (accepted > 0 && collectorId) {
      const recorded = await client.query<{ ok: boolean }>('SELECT public.record_ingest($1,$2,$3,$4,$5) AS ok', [collectorId, accepted, duplicates, findings, acceptedBytes])
      if (!recorded.rows[0]?.ok) throw new StorageOperationError()
    } else if (accepted > 0) await this.appendAudit(client, 'events.ingested', 'operator-service', null, { accepted, duplicates, findings, bytes: acceptedBytes })
    return { accepted, duplicates, findings, ...(skipped ? { skipped } : {}) }
  }

  private async enoughFailedSignIns(client: PoolClient, input: EventInput, coveredToo: boolean): Promise<boolean> {
    const result = await client.query<{ enough: boolean }>(
      `SELECT (SELECT count(*) FROM (SELECT 1 FROM events p WHERE p.workspace_id = $1 AND p.source = $2 AND ${failedSignIn('p')}
                 AND p.timestamp > $3::timestamptz - make_interval(mins => $4) AND p.timestamp <= $3::timestamptz
               LIMIT w.failed_sign_in_threshold) counted) >= w.failed_sign_in_threshold
                OR ($5 AND ${coveredByFinding('$2', '$3::timestamptz', '$4', '$6')}) AS enough FROM workspaces w WHERE w.id = $1`,
      [this.workspaceId, input.source, input.timestamp, FAILED_SIGN_IN_WINDOW_MINUTES, coveredToo, failedSignInRule.id],
    )
    return result.rows[0]?.enough === true
  }

  /**
   * One finding per source while failed sign-ins continue, not one per event. An unresolved finding covers the next hour.
   * A resolved one covers only its own window, so marking a test as expected cannot hide a real attack that follows.
   * Windows end at each new event: one that arrives late can miss a window that ended after it.
   */
  private async raiseFailedSignIns(client: PoolClient, stored: string[]): Promise<string[]> {
    const raised: string[] = []
    // A sender that was offline can deliver several attacks at once. Each round finds the next one that is not covered.
    while (stored.length > 0 && raised.length < stored.length) {
      const found = await this.raiseNextFailedSignIns(client, stored)
      if (!found.length) break
      raised.push(...found)
    }
    return raised
  }

  private async raiseNextFailedSignIns(client: PoolClient, stored: string[]): Promise<string[]> {
    const reached = await client.query<{ id: string; source: string; threshold: number }>(
      `SELECT DISTINCT ON (e.source) e.id, e.source, w.failed_sign_in_threshold AS threshold
         FROM events e JOIN workspaces w ON w.id = e.workspace_id
        WHERE e.workspace_id = $1 AND e.id = ANY($2::uuid[]) AND ${failedSignIn('e')}
          AND (SELECT count(*) FROM (
                SELECT 1 FROM events p WHERE p.workspace_id = $1 AND p.source = e.source AND ${failedSignIn('p')}
                   AND p.timestamp > e.timestamp - make_interval(mins => $3) AND p.timestamp <= e.timestamp
                 LIMIT w.failed_sign_in_threshold) counted) >= w.failed_sign_in_threshold
          AND NOT ${coveredByFinding('e.source', 'e.timestamp', '$3', '$4')}
        ORDER BY e.source, e.timestamp, e.id`,
      [this.workspaceId, stored, FAILED_SIGN_IN_WINDOW_MINUTES, failedSignInRule.id],
    )
    const ids: string[] = []
    for (const row of reached.rows) {
      const id = randomUUID()
      ids.push(id)
      await client.query(
        `INSERT INTO findings (id, workspace_id, event_uuid, rule_id, name, severity, technique_id, reason, evidence, rule_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
        [id, this.workspaceId, row.id, failedSignInRule.id, failedSignInRule.name, failedSignInRule.severity, failedSignInRule.techniqueId, failedSignInRule.rationale,
          JSON.stringify([`Source: ${row.source}`, `Failed sign-ins: at least ${row.threshold}`, `Time window: ${FAILED_SIGN_IN_WINDOW_MINUTES} minutes`]), failedSignInRule.version],
      )
    }
    return ids
  }

  async practiceAttack(): Promise<StoredFinding> {
    return this.withWorkspace(async client => {
      await client.query('SAVEPOINT practice')
      try {
        const count = await this.readFailedSignInThreshold(client)
        const now = Date.now()
        const events: EventInput[] = Array.from({ length: count }, (_, index) => ({
          eventId: randomUUID(), timestamp: new Date(now - (count - 1 - index) * 10_000).toISOString(), event: 'A sign-in attempt failed',
          source: PRACTICE_SOURCE, host: PRACTICE_SOURCE, severity: 'medium', outcome: 'failure', attributes: { category: 'authentication', action: 'login_failed' },
        }))
        await this.storeBatch(client, events, events.map(() => []))
        const result = await client.query<PgFindingRow>(
          `SELECT f.id, f.rule_id, f.rule_version, f.name, f.severity, f.technique_id, f.reason, f.evidence, f.status,
                  e.event_id, e.timestamp, e.host, e.source
             FROM findings f JOIN events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
            WHERE f.workspace_id = $1 AND e.source = $2`, [this.workspaceId, PRACTICE_SOURCE])
        if (!result.rows[0]) throw new StorageOperationError()
        return findingFromRow(result.rows[0])
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT practice')
      }
    })
  }

  async failedSignInThreshold(): Promise<number> {
    return this.withWorkspace(client => this.readFailedSignInThreshold(client))
  }

  private async readFailedSignInThreshold(client: PoolClient): Promise<number> {
    const row = (await client.query<{ threshold: number }>('SELECT failed_sign_in_threshold AS threshold FROM workspaces WHERE id = $1', [this.workspaceId])).rows[0]
    if (!row) throw new StorageOperationError()
    return row.threshold
  }

  async setFailedSignInThreshold(threshold: number): Promise<boolean> {
    if (!Number.isInteger(threshold) || threshold < 5 || threshold > 25) throw new StoreInputError()
    return this.withWorkspace(async client => (await client.query<{ changed: boolean }>(
      'SELECT public.set_failed_sign_in_threshold($1,$2) AS changed', [threshold, this.actorContext.getStore() ?? null])).rows[0]?.changed ?? false)
  }

  private eventConditions(query: EventQuery): { conditions: string[]; values: unknown[] } {
    if (!query || !validateInstant(query.from) || !validateInstant(query.to) || Date.parse(query.from) > Date.parse(query.to) ||
      Date.parse(query.to) - Date.parse(query.from) > 31 * 24 * 60 * 60 * 1000) throw new StoreInputError()
    if (query.q !== undefined && (query.q.length === 0 || query.q.length > 120)) throw new StoreInputError()
    if (query.source !== undefined) boundedString(query.source, 'source', 128)
    if (query.severity !== undefined && !SEVERITIES.has(query.severity)) throw new StoreInputError()
    const conditions = ['workspace_id = $1', 'timestamp >= $2::timestamptz', 'timestamp <= $3::timestamptz']
    const values: unknown[] = [this.workspaceId, query.from, query.to]
    if (query.source !== undefined) {
      values.push(query.source)
      conditions.push(`source = $${values.length}`)
    }
    if (query.severity !== undefined) {
      values.push(query.severity)
      conditions.push(`severity = $${values.length}`)
    }
    if (query.q !== undefined) {
      values.push(query.q.toLowerCase())
      conditions.push(`position($${values.length} in lower(concat_ws(' ', event, source, host, event_user, src_ip, outcome, attributes::text, raw))) > 0`)
    }
    return { conditions, values }
  }

  async listEvents(query: EventQuery): Promise<PageResult<StoredEvent>> {
    const { conditions, values } = this.eventConditions(query)
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_PAGE) throw new StoreInputError()
    const filters = { q: query.q ?? null, source: query.source ?? null, severity: query.severity ?? null, from: query.from, to: query.to }
    const fingerprint = createHash('sha256').update(JSON.stringify(filters)).digest('base64url')
    const cursor = decodeCursor(query.cursor, fingerprint)
    const read = <T>(operation: (client: PoolClient) => Promise<T>) => query.q === undefined ? this.withWorkspace(operation) : this.heavyRead(operation)
    return read(async (client) => {
      if (cursor) {
        values.push(cursor.timestamp, cursor.id)
        conditions.push(`(timestamp, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`)
      }
      values.push(query.limit + 1)
      const result = await client.query<PgEventRow>(
        `SELECT id, event_id, timestamp, received_at, event, source, host, event_user, src_ip, severity, outcome, attributes, raw
           FROM events WHERE ${conditions.join(' AND ')}
           ORDER BY timestamp DESC, id DESC LIMIT $${values.length}`,
        values,
      )
      const hasMore = result.rows.length > query.limit
      const rows = hasMore ? result.rows.slice(0, query.limit) : result.rows
      const last = rows.at(-1)
      return {
        data: rows.map(eventFromRow),
        nextCursor: hasMore && last ? encodeCursor(last.timestamp, last.id, fingerprint) : null,
      }
    })
  }

  /** Unlike the list, this reads every match, so it always runs under the shorter time limit. */
  async countEvents(query: EventQuery): Promise<EventCounts> {
    const { conditions, values } = this.eventConditions(query)
    const from = Date.parse(query.from)
    const span = Math.max(1, Date.parse(query.to) - from)
    const hours = span / 3_600_000
    const slices = hours <= 1 ? 30 : hours <= 24 ? 24 : hours <= 168 ? 28 : 30
    values.push(slices, span)
    const [sliceValue, spanValue] = [`$${values.length - 1}::int`, `$${values.length}::bigint`]
    return this.heavyRead(async (client) => {
      // The end of the range is included, so an event exactly there belongs to the last slice.
      const result = await client.query<{ slice: number; count: string }>(
        `SELECT least(${sliceValue} - 1, floor(extract(epoch FROM timestamp - $2::timestamptz) * 1000 * ${sliceValue} / ${spanValue}))::int AS slice, count(*) AS count
           FROM events WHERE ${conditions.join(' AND ')} GROUP BY 1`,
        values,
      )
      const counts = new Map(result.rows.map((row) => [row.slice, Number(row.count)]))
      return {
        from: query.from,
        to: query.to,
        total: [...counts.values()].reduce((sum, count) => sum + count, 0),
        buckets: Array.from({ length: slices }, (_, index) => ({ timestamp: new Date(from + Math.floor(span * index / slices)).toISOString(), count: counts.get(index) ?? 0 })),
      }
    })
  }

  async listFindings(limit: number): Promise<StoredFinding[]> {
    this.validateLimit(limit)
    return this.withWorkspace(async (client) => {
      const result = await client.query<PgFindingRow>(
        `SELECT f.id, f.rule_id, f.rule_version, f.name, f.severity, f.technique_id, f.reason, f.evidence, f.status,
                e.event_id, e.timestamp, e.host, e.source
           FROM findings f JOIN events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
          WHERE f.workspace_id = $1
          ORDER BY f.status = 'resolved', CASE f.severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, f.created_at DESC, f.id DESC LIMIT $2`,
        [this.workspaceId, limit],
      )
      return result.rows.map(findingFromRow)
    })
  }

  async findingStory(id: string): Promise<FindingStory | null> {
    if (!isUuid(id)) throw new StoreInputError()
    return this.heavyRead(client => readStory(client, this.workspaceId, id))
  }

  async updateFindingStatus(id: string, status: StoredFinding['status']): Promise<StoredFinding | null> {
    if (!isUuid(id) || !['new', 'investigating', 'resolved'].includes(status)) throw new StoreInputError()
    const saved = await this.write(async (client) => {
      const current = await client.query<{ status: StoredFinding['status'] }>(
        'SELECT status FROM findings WHERE workspace_id = $1 AND id = $2 FOR UPDATE', [this.workspaceId, id],
      )
      if (!current.rows[0]) return null
      if (current.rows[0].status !== status) {
        await client.query('UPDATE findings SET status = $3 WHERE workspace_id = $1 AND id = $2', [this.workspaceId, id, status])
        await this.appendAudit(client, 'finding.triaged', 'operator-service', id, { from: current.rows[0].status, to: status })
      }
      const result = await client.query<PgFindingRow>(
        `SELECT f.id, f.rule_id, f.rule_version, f.name, f.severity, f.technique_id, f.reason, f.evidence, f.status,
                e.event_id, e.timestamp, e.host, e.source
           FROM findings f JOIN events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
          WHERE f.workspace_id = $1 AND f.id = $2`,
        [this.workspaceId, id],
      )
      return result.rows[0] ? findingFromRow(result.rows[0]) : null
    })
    if (saved) this.onChange(this.workspaceId, { work: true })
    return saved
  }

  async listCases(limit: number): Promise<StoredCase[]> {
    this.validateLimit(limit)
    return this.withWorkspace(async (client) => {
      const assigneeName = this.identityEnabled ? 'u.name' : 'NULL::text'
      const identityJoin = this.identityEnabled ? 'LEFT JOIN sentinel_identity."user" u ON u.id=c.assignee_id' : ''
      const result = await client.query<PgCaseRow>(
        `SELECT c.id, c.title, c.note, c.status, c.finding_id, c.disposition, c.assignee_id, ${assigneeName} assignee_name, c.version, c.created_at, c.updated_at
           FROM cases c ${identityJoin} WHERE c.workspace_id = $1 ORDER BY c.updated_at DESC, c.id DESC LIMIT $2`,
        [this.workspaceId, limit],
      )
      return result.rows.map(caseFromRow)
    })
  }

  async analytics(): Promise<WorkspaceAnalytics> {
    return this.withWorkspace(async (client) => {
      const buckets = await client.query<{ from_at: Date; to_at: Date; bucket_at: Date; count: string }>(
        `WITH bounds AS (
           SELECT date_trunc('milliseconds', transaction_timestamp()) AS to_at,
                  date_trunc('milliseconds', transaction_timestamp()) - interval '24 hours' AS from_at
         ), bucket_numbers AS (
           SELECT generate_series(0, 23) AS bucket_number
         )
         SELECT b.from_at, b.to_at,
                b.from_at + n.bucket_number * interval '1 hour' AS bucket_at,
                count(e.id) AS count
           FROM bounds b CROSS JOIN bucket_numbers n
           LEFT JOIN events e ON e.workspace_id = $1
             AND e.timestamp >= b.from_at + n.bucket_number * interval '1 hour'
             AND e.timestamp < b.from_at + (n.bucket_number + 1) * interval '1 hour'
          GROUP BY b.from_at, b.to_at, n.bucket_number
          ORDER BY n.bucket_number`,
        [this.workspaceId],
      )
      const bounds = buckets.rows[0]
      if (!bounds) throw new StorageOperationError()
      const sources = await client.query<{ source: string; count: string }>(
        `WITH bounds AS (
           SELECT date_trunc('milliseconds', transaction_timestamp()) - interval '24 hours' AS from_at,
                  date_trunc('milliseconds', transaction_timestamp()) AS to_at
         )
         SELECT e.source, count(*) AS count
           FROM events e CROSS JOIN bounds b
          WHERE e.workspace_id = $1 AND e.timestamp >= b.from_at AND e.timestamp < b.to_at
          GROUP BY e.source
          ORDER BY count(*) DESC, e.source ASC
          LIMIT 10`,
        [this.workspaceId],
      )
      const severities = await client.query<{ severity: SeverityLevel; count: string }>(
        `WITH bounds AS (
           SELECT date_trunc('milliseconds', transaction_timestamp()) - interval '24 hours' AS from_at,
                  date_trunc('milliseconds', transaction_timestamp()) AS to_at
         ), levels(severity) AS (VALUES ('high'), ('medium'), ('low'))
         SELECT levels.severity, count(e.id) AS count
           FROM levels CROSS JOIN bounds b
           LEFT JOIN events e ON e.workspace_id = $1 AND e.severity = levels.severity
             AND e.timestamp >= b.from_at AND e.timestamp < b.to_at
          GROUP BY levels.severity
          ORDER BY CASE levels.severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`,
        [this.workspaceId],
      )
      // A finding is stored after its event, give or take the clock skew that is accepted, so its own index can narrow the search.
      const findingTimes = await client.query<{ quarter: Date; severity: SeverityLevel; count: string }>(
        `SELECT date_bin('15 minutes', e.timestamp, 'epoch'::timestamptz) AS quarter, f.severity, count(*) AS count
           FROM findings f JOIN events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
          WHERE f.workspace_id = $1 AND f.created_at >= $2::timestamptz - interval '9 days'
            AND e.timestamp >= $2::timestamptz - interval '8 days' AND e.timestamp < $2::timestamptz
          GROUP BY quarter, f.severity ORDER BY quarter, f.severity`,
        [this.workspaceId, bounds.to_at],
      )
      return {
        from: bounds.from_at.toISOString(),
        to: bounds.to_at.toISOString(),
        buckets: buckets.rows.map((row) => ({ timestamp: row.bucket_at.toISOString(), count: Number(row.count) })),
        sources: sources.rows.map((row) => ({ source: row.source, count: Number(row.count) })),
        severities: severities.rows.map((row) => ({ severity: row.severity, count: Number(row.count) })),
        findingTimes: findingTimes.rows.map((row) => ({ timestamp: row.quarter.toISOString(), severity: row.severity, count: Number(row.count) })),
      }
    })
  }

  private resolveCountry(address: string | undefined): string | null {
    if (!address) return null
    try {
      const country = this.countryOf(address)
      return country && /^[A-Z]{2}$/.test(country) ? country : null
    } catch { return null }
  }

  async attackOrigins(): Promise<{ country: string; count: number }[]> {
    return this.heavyRead(async (client) => {
      // "Attack-like" is deliberately narrow and explainable: a source rated it high or medium, or reported a
      // refused outcome. Bounded by the partial index, the 7-day window and the workspace event cap.
      const result = await client.query<{ country: string; count: string }>(
        `SELECT src_country AS country, count(*) AS count
           FROM events
          WHERE workspace_id = $1
            AND src_country IS NOT NULL
            AND received_at >= statement_timestamp() - interval '7 days'
            AND (severity IN ('high', 'medium')
                 OR lower(outcome) IN ('denied', 'failure', 'failed', 'blocked', 'rejected', 'refused'))
          GROUP BY src_country
          ORDER BY count(*) DESC, src_country
          LIMIT 250`,
        [this.workspaceId],
      )
      return result.rows.map(row => ({ country: row.country, count: Number(row.count) }))
    })
  }

  async createCase(input: { title: string; note: string; findingId?: string }, actorId?: string): Promise<StoredCase> {
    boundedString(input?.title, 'title', 200)
    boundedString(input?.note, 'note', 5000, false)
    if (input.findingId !== undefined && !isUuid(input.findingId)) throw new StoreInputError()
    const saved = await this.write(async (client) => {
      const limits = await this.getWorkspaceLimits(client)
      const usage = await client.query<{ case_count: string }>('SELECT count(*) AS case_count FROM cases WHERE workspace_id = $1', [this.workspaceId])
      if (Number(usage.rows[0].case_count) >= limits.maxCases) throw new StoreQuotaError()
      const result = await client.query<PgCaseRow>(
        `INSERT INTO cases (id, workspace_id, title, note, finding_id)
         SELECT $1, $2, $3, $4, $5::uuid
          WHERE $5::uuid IS NULL OR EXISTS (SELECT 1 FROM findings WHERE workspace_id = $2 AND id = $5::uuid)
         RETURNING id, title, note, status, finding_id, disposition, assignee_id, version, created_at, updated_at`,
        [randomUUID(), this.workspaceId, input.title, input.note ?? '', input.findingId ?? null],
      )
      if (result.rowCount === 0) throw new StoreNotFoundError()
      await this.appendAudit(client, 'case.created', 'operator-service', result.rows[0].id, { findingLinked: result.rows[0].finding_id !== null })
      const activityActor = actorId ?? this.actorContext.getStore()
      await this.appendCaseActivity(client, result.rows[0].id, 'created', activityActor, 'Case created', null)
      if (result.rows[0].finding_id) {
        await this.appendCaseActivity(client, result.rows[0].id, 'evidence', activityActor, 'Finding linked to case', result.rows[0].finding_id)
      }
      return caseFromRow(result.rows[0])
    })
    this.onChange(this.workspaceId, { work: true })
    return saved
  }

  async updateCase(id: string, patch: { note?: string; status?: 'open' | 'closed'; disposition?: CaseDisposition; assigneeId?: string | null; version: number }, actorId?: string): Promise<StoredCase | null> {
    if (!isUuid(id) || !patch || (patch.note === undefined && patch.status === undefined && patch.disposition === undefined && patch.assigneeId === undefined) || !Number.isSafeInteger(patch.version) || patch.version < 1) throw new StoreInputError()
    if (patch.note !== undefined) boundedString(patch.note, 'note', 5000, false)
    if (patch.status !== undefined && patch.status !== 'open' && patch.status !== 'closed') throw new StoreInputError()
    if (patch.disposition !== undefined && !['undetermined','benign','confirmed','escalated'].includes(patch.disposition)) throw new StoreInputError()
    if (patch.assigneeId !== undefined && patch.assigneeId !== null && (typeof patch.assigneeId !== 'string' || patch.assigneeId.length < 1 || patch.assigneeId.length > 128)) throw new StoreInputError()
    const saved = await this.write(async (client) => {
      if (patch.assigneeId && !this.identityEnabled) throw new StoreInputError()
      if (patch.assigneeId && this.identityEnabled) {
        const membership = await client.query('SELECT 1 FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2 AND active=true', [patch.assigneeId, this.workspaceId])
        if (!membership.rowCount) throw new StoreNotFoundError()
      }
      const result = await client.query<PgCaseRow>(
        `UPDATE cases SET note = COALESCE($3, note), status = COALESCE($4, status), disposition=COALESCE($5,disposition),
             assignee_id=CASE WHEN $6::boolean THEN $7::text ELSE assignee_id END, version=version+1, updated_at=now()
          WHERE workspace_id = $1 AND id = $2 AND version=$8
         RETURNING id, title, note, status, finding_id, disposition, assignee_id, ${this.identityEnabled ? '(SELECT u.name FROM sentinel_identity."user" u WHERE u.id=assignee_id)' : 'NULL::text'} assignee_name, version, created_at, updated_at`,
        [this.workspaceId, id, patch.note ?? null, patch.status ?? null, patch.disposition ?? null, patch.assigneeId !== undefined, patch.assigneeId ?? null, patch.version],
      )
      if (!result.rows[0]) {
        const exists = await client.query('SELECT 1 FROM cases WHERE workspace_id=$1 AND id=$2', [this.workspaceId, id])
        if (exists.rowCount) throw new CaseConflictError()
        return null
      }
      await this.appendAudit(client, 'case.updated', 'operator-service', result.rows[0].id, {
        noteChanged: patch.note !== undefined,
        statusChanged: patch.status !== undefined,
        ...(patch.status === undefined ? {} : { status: patch.status }),
      })
      const actor = actorId ?? this.actorContext.getStore()
      if (patch.note !== undefined) await this.appendCaseActivity(client, id, 'note', actor, 'Investigation note updated', null)
      if (patch.status !== undefined) await this.appendCaseActivity(client, id, 'status', actor, `Case ${patch.status}`, null)
      if (patch.disposition !== undefined) await this.appendCaseActivity(client, id, 'disposition', actor, `Disposition set to ${patch.disposition}`, null)
      if (patch.assigneeId !== undefined) await this.appendCaseActivity(client, id, 'assignment', actor, patch.assigneeId ? 'Case assigned' : 'Case unassigned', null)
      return caseFromRow(result.rows[0])
    })
    if (saved) this.onChange(this.workspaceId, { work: true })
    return saved
  }

  private async appendCaseActivity(client: PoolClient, caseId: string, kind: CaseActivity['kind'], actorId: string | undefined, summary: string, findingId: string | null) {
    await client.query('INSERT INTO case_activity(id,workspace_id,case_id,kind,actor_id,summary,finding_id) VALUES($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), this.workspaceId, caseId, kind, actorId ?? null, summary, findingId])
  }

  async listMembers(): Promise<WorkspaceMember[]> {
    if (!this.identityEnabled) return []
    return this.withWorkspace(async (client) => {
      const result = await client.query<{ id: string; name: string; role: WorkspaceMember['role'] }>('SELECT u.id,u.name,m.role FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id WHERE m.workspace_id=$1 AND m.active=true ORDER BY u.name,u.id LIMIT 100', [this.workspaceId])
      return result.rows
    })
  }

  async listCollectorSources(): Promise<CollectorSource[]> {
    return this.withWorkspace(async client => {
      const result = await client.query<{ id: string; source: string; created_at: Date; expires_at: Date; revoked_at: Date | null }>(
        'SELECT id,source,created_at,expires_at,revoked_at FROM collector_credentials WHERE workspace_id=$1 ORDER BY (revoked_at IS NULL AND expires_at>now()) DESC,created_at DESC,id LIMIT 64',
        [this.workspaceId],
      )
      return result.rows.map(row => ({ id: row.id, source: row.source, createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString(), revokedAt: row.revoked_at?.toISOString() ?? null }))
    })
  }

  async listSourceHealth(): Promise<SourceHealth[]> {
    return this.withWorkspace(async client => {
      const result = await client.query<{ source: string; events_last_24_hours: number; last_received_at: Date | null; last_event_at: Date | null; credential_status: SourceHealth['credentialStatus']; credential_expires_at: Date | null }>(`
        WITH recent_events AS (
          SELECT source, count(*)::integer AS events_last_24_hours, max(received_at) AS last_received_at
            FROM events
           WHERE workspace_id = $1 AND received_at >= statement_timestamp() - interval '24 hours'
           GROUP BY source
        ), credentials AS (
          SELECT source,
                 CASE
                   WHEN bool_or(revoked_at IS NULL AND expires_at > statement_timestamp()) THEN 'active'
                   WHEN bool_or(revoked_at IS NULL AND expires_at <= statement_timestamp()) THEN 'expired'
                   ELSE 'revoked'
                 END AS credential_status,
                 max(expires_at) FILTER (WHERE revoked_at IS NULL) AS credential_expires_at
            FROM collector_credentials
           WHERE workspace_id = $1
           GROUP BY source
        ), source_names AS (
          SELECT source FROM recent_events
          UNION
          SELECT source FROM credentials
        )
        SELECT names.source,
               COALESCE(events.events_last_24_hours, 0)::integer AS events_last_24_hours,
               events.last_received_at,
               (SELECT e.received_at FROM events e WHERE e.workspace_id = $1 AND e.source = names.source ORDER BY e.timestamp DESC LIMIT 1) AS last_event_at,
               COALESCE(credentials.credential_status, 'unmanaged') AS credential_status,
               credentials.credential_expires_at
          FROM source_names names
          LEFT JOIN recent_events events USING (source)
          LEFT JOIN credentials USING (source)
         ORDER BY events.events_last_24_hours DESC, events.last_received_at DESC NULLS LAST, names.source
         LIMIT 100
      `, [this.workspaceId])
      return result.rows.map(row => ({
        source: row.source,
        eventsLast24Hours: row.events_last_24_hours,
        lastReceivedAt: row.last_received_at?.toISOString() ?? null,
        lastEventAt: row.last_event_at?.toISOString() ?? null,
        credentialStatus: row.credential_status,
        credentialExpiresAt: row.credential_expires_at?.toISOString() ?? null,
      }))
    })
  }

  async issueCollectorSource(input: { source: string; tokenHash: string; ttlHours: number; id: string }): Promise<CollectorSource | null> {
    if (!input || !COLLECTOR_SOURCE_PATTERN.test(input.source) || !/^[a-f0-9]{64}$/.test(input.tokenHash) || !isUuid(input.id) || !Number.isInteger(input.ttlHours) || input.ttlHours < 1 || input.ttlHours > 2160) throw new StoreInputError()
    return this.withWorkspace(async client => {
      const result = await client.query<{ id: string; source: string; created_at: Date; expires_at: Date }>(
        'SELECT * FROM public.issue_collector_credential($1,$2,$3,$4,$5)',
        [input.id, input.source, input.tokenHash, input.ttlHours, this.actorContext.getStore() ?? null],
      )
      const row = result.rows[0]
      return row ? { id: row.id, source: row.source, createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString(), revokedAt: null } : null
    })
  }

  async revokeCollectorSource(id: string): Promise<boolean> {
    if (!isUuid(id)) throw new StoreInputError()
    return this.withWorkspace(async client => {
      const result = await client.query<{ revoke_collector_credential: boolean }>(
        'SELECT public.revoke_collector_credential($1,$2) AS revoke_collector_credential',
        [id, this.actorContext.getStore() ?? null],
      )
      return result.rows[0]?.revoke_collector_credential ?? false
    })
  }

  async listEndpoints(): Promise<Endpoint[]> {
    return this.heavyRead(async (client) => {
      const result = await client.query<{ id: string; host_name: string; platform: Endpoint['platform']; os_version: string; agent_version: string; status: Endpoint['status']; enrolled_at: Date; approved_at: Date | null; revoked_at: Date | null; last_seen_at: Date | null; dropped_events: string; health_reason: Endpoint['cause']; health_reported_at: Date | null; last_record_at: Date | null; last_started_at: Date | null; records_last_day: number }>(
        `SELECT d.id,host_name,platform,os_version,agent_version,status,enrolled_at,approved_at,revoked_at,last_seen_at,dropped_events,health_reason,health_reported_at,
                newest.received_at AS last_record_at, newest.started_at AS last_started_at,
                (SELECT count(*)::int FROM (SELECT 1 FROM endpoint_processes p WHERE p.workspace_id=d.workspace_id AND p.endpoint_id=d.id AND p.started_at > now() - interval '1 day' LIMIT 10001) r) AS records_last_day
           FROM endpoints d LEFT JOIN LATERAL (SELECT p.received_at, p.started_at FROM endpoint_processes p WHERE p.workspace_id=d.workspace_id AND p.endpoint_id=d.id ORDER BY p.started_at DESC, p.id DESC LIMIT 1) newest ON true
          WHERE d.workspace_id=$1 ORDER BY (status='revoked'), enrolled_at DESC, id LIMIT 500`, [this.workspaceId])
      const now = Date.now()
      return result.rows.map(row => {
        const facts = { status: row.status, approvedAt: row.approved_at?.toISOString() ?? null, lastSeenAt: row.last_seen_at?.toISOString() ?? null, lastRecordAt: row.last_record_at?.toISOString() ?? null }
        return {
          ...facts, id: row.id, hostName: row.host_name, platform: row.platform, osVersion: row.os_version, agentVersion: row.agent_version,
          enrolledAt: row.enrolled_at.toISOString(), revokedAt: row.revoked_at?.toISOString() ?? null, recordsLastDay: row.records_last_day, droppedEvents: Number(row.dropped_events),
          ...endpointCondition({ ...facts, lastStartedAt: row.last_started_at?.toISOString() ?? null, healthReason: row.health_reason, healthReportedAt: row.health_reported_at?.toISOString() ?? null }, now),
        }
      })
    })
  }

  async listEndpointProcesses(id: string, query: EndpointProcessQuery): Promise<PageResult<EndpointProcess>> {
    if (!isUuid(id) || !validateInstant(query.from) || !validateInstant(query.to) || Date.parse(query.from) > Date.parse(query.to) ||
      !Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_PAGE) throw new StoreInputError()
    const fingerprint = createHash('sha256').update(JSON.stringify({ id, from: query.from, to: query.to })).digest('base64url')
    const cursor = decodeCursor(query.cursor, fingerprint)
    return this.withWorkspace(async client => {
      const known = await client.query('SELECT 1 FROM endpoints WHERE workspace_id=$1 AND id=$2', [this.workspaceId, id])
      if (!known.rowCount) throw new StoreNotFoundError()
      const result = await client.query<{ id: string; started_at: Date; received_at: Date; pid: string; parent_pid: string | null; path: string; command_line: string; redacted: boolean; user_name: string | null; signing_id: string | null; code_directory_hash: string | null }>(
        `SELECT id,started_at,received_at,pid,parent_pid,path,command_line,redacted,user_name,signing_id,code_directory_hash
           FROM endpoint_processes
          WHERE workspace_id=$1 AND endpoint_id=$2 AND started_at >= $3::timestamptz AND started_at <= $4::timestamptz
            AND received_at > now() - interval '14 days'
            AND ($5::timestamptz IS NULL OR (started_at,id) < ($5::timestamptz,$6::uuid))
          ORDER BY started_at DESC, id DESC LIMIT $7`,
        [this.workspaceId, id, query.from, query.to, cursor?.timestamp ?? null, cursor?.id ?? null, query.limit + 1])
      const rows = result.rows.slice(0, query.limit)
      const last = rows.at(-1)
      return {
        data: rows.map(row => ({
          id: row.id, startedAt: row.started_at.toISOString(), receivedAt: row.received_at.toISOString(), pid: Number(row.pid), parentPid: row.parent_pid === null ? null : Number(row.parent_pid),
          path: row.path, commandLine: row.command_line, redacted: row.redacted, userName: row.user_name, signingId: row.signing_id, codeDirectoryHash: row.code_directory_hash,
        })),
        nextCursor: result.rows.length > query.limit && last ? encodeCursor(last.started_at, last.id, fingerprint) : null,
      }
    })
  }

  async issueEndpointEnrolment(input: { id: string; codeHash: string }): Promise<{ expiresAt: string } | null> {
    if (!isUuid(input.id) || !/^[a-f0-9]{64}$/.test(input.codeHash)) throw new StoreInputError()
    return this.withWorkspace(async client => {
      const result = await client.query<{ expires_at: Date | null }>('SELECT public.issue_endpoint_enrolment($1,$2,$3) AS expires_at', [input.id, input.codeHash, this.actorContext.getStore() ?? null])
      const expires = result.rows[0]?.expires_at
      return expires ? { expiresAt: expires.toISOString() } : null
    })
  }

  approveEndpoint(id: string): Promise<boolean> { return this.changeEndpoint('approve_endpoint', id) }
  revokeEndpoint(id: string): Promise<boolean> { return this.changeEndpoint('revoke_endpoint', id) }
  private async changeEndpoint(operation: 'approve_endpoint' | 'revoke_endpoint', id: string): Promise<boolean> {
    if (!isUuid(id)) throw new StoreInputError()
    return this.withWorkspace(async client => (await client.query<{ changed: boolean }>(`SELECT public.${operation}($1,$2) AS changed`, [id, this.actorContext.getStore() ?? null])).rows[0].changed)
  }

  async uptimeOverview(): Promise<UptimeOverview> {
    return this.withWorkspace(async client => {
      const monitors = (await client.query<{ id: string; url: string; host: string; state: UptimeState; created_at: Date; last_checked_at: Date | null; last_ms: number | null; certificate_expires_at: Date | null }>(
        'SELECT id,url,host,state,created_at,last_checked_at,last_ms,certificate_expires_at FROM uptime_monitors WHERE workspace_id=$1 ORDER BY host,url', [this.workspaceId])).rows
      const days = (await client.query<{ monitor_id: string; day: string; checks: number; down_checks: number }>(
        "SELECT monitor_id,to_char(day,'YYYY-MM-DD') AS day,checks,down_checks FROM uptime_days WHERE workspace_id=$1 AND day > (now() AT TIME ZONE 'UTC')::date - 30 ORDER BY day", [this.workspaceId])).rows
      const outages = (await client.query<PgOutage & { monitor_id: string }>(
        `SELECT o.monitor_id,o.started_at,o.ended_at,o.reason,o.status_code FROM uptime_monitors m CROSS JOIN LATERAL (
           SELECT * FROM uptime_outages x WHERE x.workspace_id=m.workspace_id AND x.monitor_id=m.id ORDER BY x.started_at DESC LIMIT 5) o WHERE m.workspace_id=$1 ORDER BY o.started_at DESC`, [this.workspaceId])).rows
      // Compared inside the database: a JavaScript date drops the microseconds, which would leave a read alert new.
      const alerts = (await client.query<{ id: string; monitor_id: string; host: string; kind: UptimeAlert['kind']; created_at: Date; unread: boolean; certificate_expires_at: Date | null; emailed_at: Date | null; email_count: number; started_at: Date | null; ended_at: Date | null; reason: string; status_code: number | null }>(
        `SELECT a.id,a.monitor_id,m.host,a.kind,a.created_at,a.created_at > COALESCE((SELECT r.read_at FROM uptime_reads r WHERE r.workspace_id=$1 AND r.user_id=$2),'-infinity') AS unread,a.certificate_expires_at,a.emailed_at,a.email_count,o.started_at,o.ended_at,o.reason,o.status_code
           FROM uptime_alerts a JOIN uptime_monitors m ON m.workspace_id=a.workspace_id AND m.id=a.monitor_id
           LEFT JOIN uptime_outages o ON o.workspace_id=a.workspace_id AND o.id=a.outage_id
          WHERE a.workspace_id=$1 ORDER BY a.created_at DESC,a.id LIMIT 30`, [this.workspaceId, this.actorContext.getStore() ?? ''])).rows
      return {
        monitors: monitors.map(row => ({
          id: row.id, url: row.url, host: row.host, state: row.state, createdAt: row.created_at.toISOString(), lastCheckedAt: row.last_checked_at?.toISOString() ?? null, lastMs: row.last_ms,
          certificateExpiresAt: row.certificate_expires_at?.toISOString() ?? null,
          days: days.filter(day => day.monitor_id === row.id).map(day => ({ day: day.day, checks: day.checks, downChecks: day.down_checks })),
          outages: outages.filter(outage => outage.monitor_id === row.id).map(toOutage),
        })),
        alerts: alerts.map(row => ({
          id: row.id, monitorId: row.monitor_id, host: row.host, kind: row.kind, createdAt: row.created_at.toISOString(), unread: row.unread,
          outage: row.started_at ? toOutage({ ...row, started_at: row.started_at }) : null, certificateExpiresAt: row.certificate_expires_at?.toISOString() ?? null,
          emailedAt: row.emailed_at?.toISOString() ?? null, emailCount: row.email_count,
        })),
        unread: alerts.filter(row => row.unread).length,
      }
    })
  }

  async addUptimeMonitor(input: { id: string; url: string; host: string }): Promise<UptimeAdded> {
    if (!isUuid(input.id)) throw new StoreInputError()
    return this.withWorkspace(async client => (await client.query<{ result: UptimeAdded }>('SELECT public.add_uptime_monitor($1,$2,$3,$4) AS result', [input.id, input.url, input.host, this.actorContext.getStore() ?? null])).rows[0].result)
  }
  async removeUptimeMonitor(id: string): Promise<boolean> {
    if (!isUuid(id)) throw new StoreInputError()
    return this.withWorkspace(async client => (await client.query<{ removed: boolean }>('SELECT public.remove_uptime_monitor($1,$2) AS removed', [id, this.actorContext.getStore() ?? null])).rows[0].removed)
  }
  async readUptimeAlerts(newest: string): Promise<boolean> {
    if (!isUuid(newest)) throw new StoreInputError()
    return this.withWorkspace(async client => (await client.query<{ done: boolean }>('SELECT public.read_uptime_alerts($1,$2) AS done', [this.actorContext.getStore() ?? null, newest])).rows[0].done)
  }

  async claimUptimeChecks(limit: number): Promise<UptimeCheck[]> {
    return this.withWorkspace(async client => (await client.query<{ workspace_key: string; monitor_id: string; check_url: string; check_lease: string }>('SELECT * FROM public.claim_uptime_checks($1)', [limit])).rows
      .map(row => ({ workspaceId: row.workspace_key, monitorId: row.monitor_id, url: row.check_url, lease: row.check_lease })))
  }
  async recordUptimeCheck(check: UptimeCheck, result: CheckResult): Promise<void> {
    // An address we refuse to visit is shown as an outage with its own explanation, so nobody is left thinking it is watched.
    const outcome = result.outcome === 'blocked' ? 'down' : result.outcome
    await this.withWorkspace(client => client.query('SELECT public.record_uptime_check($1,$2,$3,$4,$5,$6,$7,$8)', [check.workspaceId, check.monitorId, check.lease, outcome,
      result.outcome === 'up' ? result.ms : null, 'status' in result ? result.status : null, 'reason' in result ? result.reason : null, 'certificateExpiresAt' in result ? result.certificateExpiresAt : null]))
  }
  async claimUptimeEmails(limit: number): Promise<UptimeEmail[]> {
    return this.withWorkspace(async client => (await client.query<{ workspace_key: string; alert_id: string; alert_kind: UptimeAlert['kind']; monitor_host: string; outage_started: Date | null; outage_ended: Date | null; outage_reason: string; outage_status: number | null; certificate_expires: Date | null }>('SELECT * FROM public.claim_uptime_emails($1)', [limit])).rows
      .map(row => ({
        workspaceId: row.workspace_key, id: row.alert_id, kind: row.alert_kind, host: row.monitor_host, certificateExpiresAt: row.certificate_expires?.toISOString() ?? null,
        outage: row.outage_started ? toOutage({ started_at: row.outage_started, ended_at: row.outage_ended, reason: row.outage_reason, status_code: row.outage_status }) : null,
      })))
  }
  async finishUptimeEmail(email: UptimeEmail, sent: number): Promise<void> {
    await this.withWorkspace(client => client.query('SELECT public.finish_uptime_email($1,$2,$3)', [email.workspaceId, email.id, sent]))
  }

  async findingAlerts(): Promise<{ level: FindingEmailLevel; weekly: boolean; alerts: FindingAlert[]; unread: number }> {
    return this.withWorkspace(async client => {
      const settings = (await client.query<{ level: FindingEmailLevel; weekly: boolean }>('SELECT finding_email_level AS level, weekly_email AS weekly FROM workspaces WHERE id=$1', [this.workspaceId])).rows[0]
      if (!settings) throw new StorageOperationError()
      const alerts = (await client.query<{ id: string; rule_id: string; name: string; severity: 'high' | 'medium'; source: string; first_seen_at: Date; finding_count: number; last_seen_at: Date; unread: boolean; emailed_at: Date | null; email_count: number }>(
        `SELECT id,rule_id,name,severity,source,first_seen_at,finding_count,last_seen_at,emailed_at,email_count,
                last_seen_at > COALESCE((SELECT r.read_at FROM finding_alert_reads r WHERE r.workspace_id=$1 AND r.user_id=$2),'-infinity') AS unread
           FROM finding_alerts WHERE workspace_id=$1 ORDER BY (severity='high' AND last_seen_at > COALESCE((SELECT r.read_at FROM finding_alert_reads r WHERE r.workspace_id=$1 AND r.user_id=$2),'-infinity')) DESC,last_seen_at DESC,id LIMIT 30`, [this.workspaceId, this.actorContext.getStore() ?? ''])).rows
      return {
        ...settings, unread: alerts.filter(row => row.unread).length,
        alerts: alerts.map(row => ({ id: row.id, ruleId: row.rule_id, name: row.name, severity: row.severity, source: row.source, firstSeenAt: row.first_seen_at.toISOString(), lastSeenAt: row.last_seen_at.toISOString(), count: row.finding_count, unread: row.unread, emailedAt: row.emailed_at?.toISOString() ?? null, emailCount: row.email_count })),
      }
    })
  }
  async setFindingEmailLevel(level: FindingEmailLevel): Promise<boolean> {
    return this.withWorkspace(async client => (await client.query<{ changed: boolean }>('SELECT public.set_finding_email_level($1,$2) AS changed', [level, this.actorContext.getStore() ?? null])).rows[0].changed)
  }
  async setWeeklyEmail(on: boolean): Promise<'changed' | 'same' | 'refused'> {
    return this.withWorkspace(async client => (await client.query<{ result: 'changed' | 'same' | 'refused' }>('SELECT public.set_weekly_email($1,$2) AS result', [on, this.actorContext.getStore() ?? null])).rows[0].result)
  }
  async claimWeeklyEmail(): Promise<WeeklyEmail | null> {
    // As text, because a date without a time would be read in the time zone of this server.
    const due = await this.withWorkspace(async client => (await client.query<{ workspace_key: string; week: string }>('SELECT workspace_key, week::text AS week FROM public.claim_weekly_email()')).rows[0])
    if (!due) return null
    // A transaction of its own: when this fails, the try stays used and the next round goes on with another workspace.
    const row = await this.withWorkspace(async client => (await client.query<{ kept: string; high: number; medium: number; low: number; unresolved: number; most: WeeklyEmail['most']; stopped: string[]; fullness: number; refused: boolean }>(
      'SELECT kept, high, medium, low, unresolved, most, stopped, fullness, refused FROM public.weekly_email_summary($1,$2)', [due.workspace_key, due.week])).rows[0])
    if (!row) throw new StorageOperationError()
    return { workspaceId: due.workspace_key, week: due.week, events: Number(row.kept), high: row.high, medium: row.medium, low: row.low, open: row.unresolved, most: row.most, stopped: row.stopped, fullness: row.fullness, refused: row.refused }
  }
  async finishWeeklyEmail(workspaceId: string, sent: number): Promise<void> {
    await this.withWorkspace(client => client.query('SELECT public.finish_weekly_email($1,$2)', [workspaceId, sent]))
  }
  async readFindingAlerts(until: string): Promise<boolean> {
    return this.withWorkspace(async client => (await client.query<{ done: boolean }>('SELECT public.read_finding_alerts($1,$2) AS done', [this.actorContext.getStore() ?? null, until])).rows[0].done)
  }
  async raiseConnectionAlerts(): Promise<void> {
    const changed = await this.withWorkspace(async client => (await client.query<{ workspace_key: string }>('SELECT * FROM public.raise_connection_alerts()')).rows)
    for (const row of changed) this.onChange(row.workspace_key, { work: true })
  }
  async claimFindingEmails(limit: number): Promise<FindingEmail[]> {
    return this.withWorkspace(async client => (await client.query<{ workspace_key: string; alert_id: string; alert_rule: string; alert_name: string; alert_severity: 'high' | 'medium'; alert_source: string; first_seen: Date; found: number }>('SELECT * FROM public.claim_finding_emails($1)', [limit])).rows
      .map(row => ({ workspaceId: row.workspace_key, id: row.alert_id, ruleId: row.alert_rule, name: row.alert_name, severity: row.alert_severity, source: row.alert_source, firstSeenAt: row.first_seen.toISOString(), count: row.found })))
  }
  async finishFindingEmail(email: FindingEmail, sent: number): Promise<void> {
    await this.withWorkspace(client => client.query('SELECT public.finish_finding_email($1,$2,$3)', [email.workspaceId, email.id, sent]))
    if (sent > 0) this.onChange(email.workspaceId, { work: true })
  }

  async aiEnabled(): Promise<boolean> {
    return this.withWorkspace(async client => (await client.query<{ enabled: boolean }>('SELECT enabled FROM ai_settings WHERE workspace_id=$1', [this.workspaceId])).rows[0]?.enabled ?? false)
  }

  async setAiEnabled(enabled: boolean): Promise<'done' | 'denied' | 'limit'> {
    return this.withWorkspace(async client => (await client.query<{ result: 'done' | 'denied' | 'limit' }>('SELECT public.set_ai_enabled($1,$2) AS result', [enabled, this.actorContext.getStore() ?? null])).rows[0].result)
  }

  async aiOverview(): Promise<AiOverview> {
    return this.withWorkspace(async client => {
      const enabled = (await client.query<{ enabled: boolean }>('SELECT enabled FROM ai_settings WHERE workspace_id=$1', [this.workspaceId])).rows[0]?.enabled ?? false
      const today = (await client.query<AiOverview['today']>(
        "SELECT COALESCE(sum(used) FILTER (WHERE user_id=$2),0)::int AS person, COALESCE(sum(used),0)::int AS workspace FROM ai_days WHERE workspace_id=$1 AND day=(clock_timestamp() AT TIME ZONE 'UTC')::date", [this.workspaceId, this.actorContext.getStore() ?? null])).rows[0]
      const week = (await client.query<AiOverview['week']>(
        `SELECT count(*)::int AS requests, COALESCE(sum(hidden),0)::int AS hidden, COALESCE(sum(removed),0)::int AS removed, count(*) FILTER (WHERE state IN ('allowed','blocked'))::int AS answers,
                count(*) FILTER (WHERE state='blocked' AND reason='evidence')::int AS "falseEvidence", count(*) FILTER (WHERE state='blocked' AND reason<>'evidence')::int AS unsafe
           FROM ai_requests WHERE workspace_id=$1 AND created_at > now() - interval '7 days'`, [this.workspaceId])).rows[0]
      const recent = (await client.query<Omit<AiOverview['recent'][number], 'at'> & { created_at: Date }>(
        `SELECT id, kind, CASE WHEN state='running' AND created_at < clock_timestamp() - interval '1 minute' THEN 'failed' ELSE state END AS state, reason, hidden, removed, created_at
           FROM ai_requests WHERE workspace_id=$1 AND created_at > now() - interval '30 days' ORDER BY created_at DESC, id LIMIT 20`, [this.workspaceId])).rows
      return { enabled, today, week, recent: recent.map(({ created_at, ...row }) => ({ ...row, at: created_at.toISOString() })) }
    })
  }

  private async findingFacts(client: PoolClient, id: string): Promise<FindingFacts | null> {
    await this.limitHeavyRead(client)
    const row = (await client.query<{ id: string; name: string; severity: string; status: string; technique_id: string; reason: string; evidence: string[]; event_key: string; timestamp: Date; source: string; event_user: string | null; src_ip: string | null }>(
      `SELECT f.id,f.name,f.severity,f.status,f.technique_id,f.reason,f.evidence,e.id AS event_key,e.timestamp,e.source,e.event_user,e.src_ip
         FROM findings f JOIN events e ON e.workspace_id=f.workspace_id AND e.id=f.event_uuid WHERE f.workspace_id=$1 AND f.id=$2`, [this.workspaceId, id])).rows[0]
    if (!row) return null
    // The same app within 15 minutes, narrowed to the same account or address when the event named one.
    const events = (await client.query<Omit<FactEvent, 'first' | 'last' | 'user' | 'address'> & { first: Date; last: Date; event_user: string | null; src_ip: string | null }>(
      `SELECT * FROM (
         SELECT event, outcome, source, host, event_user, src_ip, count(*)::int AS count, min(timestamp) AS first, max(timestamp) AS last, bool_or(id=$2) AS trigger
           FROM events WHERE workspace_id=$1 AND source=$3 AND timestamp BETWEEN $4::timestamptz - interval '15 minutes' AND $4::timestamptz + interval '15 minutes'
            AND (id=$2 OR ($5::text IS NULL AND $6::text IS NULL) OR event_user=$5 OR src_ip=$6)
          GROUP BY event, outcome, source, host, event_user, src_ip
          ORDER BY bool_or(id=$2) DESC, count(*) DESC, min(timestamp), event, outcome, host, event_user, src_ip LIMIT 8) near
        ORDER BY first, event, outcome, host, event_user, src_ip`, [this.workspaceId, row.event_key, row.source, row.timestamp, row.event_user, row.src_ip])).rows
    const other = row.src_ip ? (await client.query<{ events: number; people: number; apps: number }>(
      `SELECT count(*)::int AS events, count(DISTINCT event_user)::int AS people, count(DISTINCT source)::int AS apps
         FROM events WHERE workspace_id=$1 AND src_ip=$2 AND timestamp BETWEEN $3::timestamptz - interval '30 days' AND $3::timestamptz + interval '15 minutes'`, [this.workspaceId, row.src_ip, row.timestamp])).rows[0] : null
    return {
      id: row.id, name: row.name, severity: row.severity, status: row.status, techniqueId: row.technique_id, reason: row.reason, evidence: row.evidence, at: row.timestamp.toISOString(),
      events: events.map(({ event_user, src_ip, first, last, ...item }) => ({ ...item, user: event_user, address: src_ip, first: first.toISOString(), last: last.toISOString() })),
      sameAddress: other && row.src_ip ? { address: row.src_ip, ...other } : null,
    }
  }

  async aiFindingFacts(id: string): Promise<FindingFacts | null> {
    if (!isUuid(id)) throw new StoreInputError()
    return this.withWorkspace(client => this.findingFacts(client, id))
  }

  async aiCaseFacts(id: string): Promise<CaseFacts | null> {
    if (!isUuid(id)) throw new StoreInputError()
    return this.withWorkspace(async client => {
      const row = (await client.query<{ id: string; title: string; note: string; status: string; disposition: string; finding_id: string | null; created_at: Date }>(
        'SELECT id,title,note,status,disposition,finding_id,created_at FROM cases WHERE workspace_id=$1 AND id=$2', [this.workspaceId, id])).rows[0]
      if (!row) return null
      // People who left stay in old notes, so former members count too.
      const members = this.identityEnabled ? (await client.query<{ name: string }>(
        'SELECT u.name FROM sentinel_identity.memberships m JOIN sentinel_identity."user" u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.name,u.id LIMIT 200', [this.workspaceId])).rows.map(member => member.name) : []
      const activity = (await client.query<{ kind: string; occurred_at: Date; summary: string }>(
        'SELECT * FROM (SELECT id,kind,occurred_at,summary FROM case_activity WHERE workspace_id=$1 AND case_id=$2 ORDER BY occurred_at DESC,id DESC LIMIT 12) latest ORDER BY occurred_at,id', [this.workspaceId, id])).rows
      return {
        id: row.id, title: row.title, note: row.note, status: row.status, disposition: row.disposition, createdAt: row.created_at.toISOString(), members,
        activity: activity.map(item => ({ kind: item.kind, at: item.occurred_at.toISOString(), summary: item.summary })),
        finding: row.finding_id ? await this.findingFacts(client, row.finding_id) : null,
      }
    })
  }

  async aiBriefingItems(): Promise<BriefingItem[]> {
    return this.heavyRead(async (client) => {
      const rows = (await client.query<Omit<BriefingItem, 'at'> & { at: Date }>(
        `(SELECT 'finding' AS kind, f.id::text AS id, f.name::text AS title, f.severity::text AS severity, e.source::text AS source, e.timestamp AS at, false AS ongoing
            FROM findings f JOIN events e ON e.workspace_id=f.workspace_id AND e.id=f.event_uuid WHERE f.workspace_id=$1 AND f.status<>'resolved' AND e.received_at > now() - interval '7 days'
           ORDER BY array_position(ARRAY['high','medium','low'], f.severity::text), e.timestamp DESC, f.id LIMIT 4)
         UNION ALL
         (SELECT 'outage', o.id::text, m.host::text, NULL, NULL, o.started_at, o.ended_at IS NULL
            FROM uptime_outages o JOIN uptime_monitors m ON m.workspace_id=o.workspace_id AND m.id=o.monitor_id WHERE o.workspace_id=$1 AND (o.ended_at IS NULL OR o.ended_at > now() - interval '1 day')
           ORDER BY o.ended_at IS NULL DESC, o.started_at DESC, o.id LIMIT 2)
         UNION ALL
         (SELECT 'key', c.source::text, c.source::text, NULL, c.source::text, max(c.expires_at), false
            FROM collector_credentials c WHERE c.workspace_id=$1 AND c.revoked_at IS NULL GROUP BY c.source HAVING max(c.expires_at) BETWEEN now() AND now() + interval '7 days' ORDER BY max(c.expires_at), c.source LIMIT 2)`, [this.workspaceId])).rows
      return rows.map(row => ({ ...row, at: row.at.toISOString() }))
    })
  }

  async savedAiAnswer(kind: AiTask, subject: string | null, style: AiStyle, hash: string): Promise<{ answer: unknown; at: string } | null> {
    return this.withWorkspace(async client => {
      const row = (await client.query<{ answer: unknown; created_at: Date }>(
        "SELECT answer, created_at FROM ai_requests WHERE workspace_id=$1 AND state='allowed' AND kind=$2 AND subject_id IS NOT DISTINCT FROM $3 AND style=$4 AND facts_hash=$5 AND created_at > now() - interval '30 days' ORDER BY created_at DESC LIMIT 1", [this.workspaceId, kind, subject, style, hash])).rows[0]
      return row ? { answer: row.answer, at: row.created_at.toISOString() } : null
    })
  }

  async claimAiRequest(input: { id: string; kind: AiTask; subject: string | null; style: AiStyle; hash: string }): Promise<AiClaim> {
    return this.withWorkspace(async client => (await client.query<{ result: AiClaim }>('SELECT public.claim_ai_request($1,$2,$3,$4,$5,$6) AS result', [input.id, this.actorContext.getStore() ?? null, input.kind, input.subject, input.style, input.hash])).rows[0].result)
  }

  async finishAiRequest(id: string, result: AiFinish): Promise<boolean> {
    return this.withWorkspace(async client => (await client.query<{ kept: boolean }>('SELECT public.finish_ai_request($1,$2,$3,$4,$5,$6,$7::jsonb) AS kept', [id, this.actorContext.getStore() ?? null, result.state, result.reason, result.hidden, result.removed, result.answer && JSON.stringify(result.answer)])).rows[0].kept)
  }

  async caseReport(id: string): Promise<CaseReport | null> {
    if (!isUuid(id)) throw new StoreInputError()
    return this.withWorkspace(async (client) => {
      const assigneeName = this.identityEnabled ? 'u.name' : 'NULL::text'
      const identityJoin = this.identityEnabled ? 'LEFT JOIN sentinel_identity."user" u ON u.id=c.assignee_id' : ''
      const result = await client.query<PgCaseRow>(`SELECT c.id,c.title,c.note,c.status,c.finding_id,c.disposition,c.assignee_id,${assigneeName} assignee_name,c.version,c.created_at,c.updated_at FROM cases c ${identityJoin} WHERE c.workspace_id=$1 AND c.id=$2`, [this.workspaceId, id])
      const row = result.rows[0]
      if (!row) return null
      const activityActorName = this.identityEnabled ? 'u.name' : 'NULL::text'
      const activityIdentityJoin = this.identityEnabled ? 'LEFT JOIN sentinel_identity."user" u ON u.id=a.actor_id' : ''
      const activityRows = await client.query<{ id: string; kind: CaseActivity['kind']; actor_id: string | null; actor_name: string | null; occurred_at: Date; summary: string; finding_id: string | null; event_id: string | null }>(`SELECT a.id,a.kind,a.actor_id,${activityActorName} actor_name,a.occurred_at,a.summary,a.finding_id,a.event_id FROM case_activity a ${activityIdentityJoin} WHERE a.workspace_id=$1 AND a.case_id=$2 ORDER BY a.occurred_at,a.id LIMIT 200`, [this.workspaceId, id])
      let linkedFinding: StoredFinding | null = null
      let linkedEvent: StoredEvent | null = null
      if (row.finding_id) {
        const f = await client.query<PgFindingRow>('SELECT f.id,f.rule_id,f.rule_version,f.name,f.severity,f.technique_id,f.reason,f.evidence,f.status,e.event_id,e.timestamp,e.host,e.source FROM findings f JOIN events e ON e.workspace_id=f.workspace_id AND e.id=f.event_uuid WHERE f.workspace_id=$1 AND f.id=$2', [this.workspaceId, row.finding_id])
        if (f.rows[0]) {
          linkedFinding = findingFromRow(f.rows[0])
          const e = await client.query<PgEventRow>('SELECT e.id,e.event_id,e.timestamp,e.received_at,e.event,e.source,e.host,e.event_user,e.src_ip,e.severity,e.outcome,e.attributes,e.raw FROM events e JOIN findings f ON f.workspace_id=e.workspace_id AND f.event_uuid=e.id WHERE f.workspace_id=$1 AND f.id=$2', [this.workspaceId, row.finding_id])
          if (e.rows[0]) linkedEvent = eventFromRow(e.rows[0])
        }
      }
      await this.appendAudit(client, 'case.reported', 'operator-service', id, { activityCount: activityRows.rowCount ?? 0 })
      return { generatedAt: new Date().toISOString(), case: caseFromRow(row), activity: activityRows.rows.map((a) => ({ id: a.id, kind: a.kind, actorId: a.actor_id, actorName: a.actor_name ?? 'Former member', occurredAt: a.occurred_at.toISOString(), summary: a.summary, findingId: a.finding_id, eventId: a.event_id })), linkedFinding, linkedEvent }
    })
  }

  async operations(): Promise<OperationsStatus> {
    return this.heavyRead(async (client) => {
      const result = await client.query<{
        max_events: string
        max_event_bytes: string
        max_cases: number
        max_audit_entries: number
        audit_count: string
        retention_days: number
        event_count: string
        event_bytes: string
        case_count: string
        cutoff: Date
        eligible_events: string
        held_events: string
      }>(
        `WITH limits AS (
           SELECT id, max_events, max_event_bytes, max_cases, max_audit_entries, retention_days,
                  now() - make_interval(days => retention_days) AS cutoff
             FROM workspaces WHERE id = $1
         ), usage AS (
           SELECT (SELECT count(*) FROM events WHERE workspace_id = $1) AS event_count,
                  (SELECT COALESCE(sum(quota_bytes), 0) FROM events WHERE workspace_id = $1) AS event_bytes,
                  (SELECT count(*) FROM cases WHERE workspace_id = $1) AS case_count,
                  (SELECT count(*) FROM audit_entries WHERE workspace_id = $1) AS audit_count
         ), retention AS (
           SELECT count(*) FILTER (WHERE e.received_at < l.cutoff AND NOT EXISTS (
                    SELECT 1 FROM findings f JOIN cases c ON c.workspace_id = f.workspace_id AND c.finding_id = f.id
                     WHERE f.workspace_id = e.workspace_id AND f.event_uuid = e.id
                  )) AS eligible_events,
                  count(*) FILTER (WHERE e.received_at < l.cutoff AND EXISTS (
                    SELECT 1 FROM findings f JOIN cases c ON c.workspace_id = f.workspace_id AND c.finding_id = f.id
                     WHERE f.workspace_id = e.workspace_id AND f.event_uuid = e.id
                  )) AS held_events
             FROM events e CROSS JOIN limits l WHERE e.workspace_id = $1
         )
         SELECT l.max_events, l.max_event_bytes, l.max_cases, l.max_audit_entries, l.retention_days,
                u.event_count, u.event_bytes, u.case_count, u.audit_count, l.cutoff,
                r.eligible_events, r.held_events
           FROM limits l CROSS JOIN usage u CROSS JOIN retention r`,
        [this.workspaceId],
      )
      const row = result.rows[0]
      if (!row) throw new StorageOperationError()
      return {
        limits: { maxEvents: Number(row.max_events), maxEventBytes: Number(row.max_event_bytes), maxCases: row.max_cases, maxAuditEntries: row.max_audit_entries, retentionDays: row.retention_days },
        usage: { eventCount: Number(row.event_count), eventBytes: Number(row.event_bytes), caseCount: Number(row.case_count), auditCount: Number(row.audit_count) },
        retention: { cutoff: row.cutoff.toISOString(), eligibleEvents: Number(row.eligible_events), heldEvents: Number(row.held_events) },
      }
    })
  }

  async listAudit(limit: number): Promise<AuditEntry[]> {
    this.validateLimit(limit)
    return this.withWorkspace(async (client) => {
      const result = await client.query<{
        id: string
        occurred_at: Date
        action: AuditEntry['action']
        actor: AuditEntry['actor']
        resource_id: string | null
        details: AuditEntry['details']
      }>(
        `SELECT id, occurred_at, action, actor, resource_id, details FROM audit_entries
          WHERE workspace_id = $1 ORDER BY occurred_at DESC, id DESC LIMIT $2`,
        [this.workspaceId, limit],
      )
      return result.rows.map((row) => ({
        id: row.id,
        occurredAt: row.occurred_at.toISOString(),
        action: row.action,
        actor: row.actor,
        resourceId: row.resource_id,
        details: row.details,
      }))
    })
  }

  private validateLimit(limit: number): void {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) throw new StoreInputError()
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
