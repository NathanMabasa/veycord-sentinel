import type { CheckResult } from './uptime/checker.js'
import type { CheckReason } from './uptime/reasons.js'
/** Server-only portable contracts. No credentials or customer fixtures belong here. */
export type SeverityLevel = 'high' | 'medium' | 'low'
export type EventInput = {
  eventId: string
  timestamp: string
  event: string
  source: string
  host: string
  user?: string
  srcIp?: string
  severity: SeverityLevel
  outcome?: string
  attributes?: Record<string, string | number | boolean | null>
  raw?: string
}
export type DetectionMatch = {
  ruleId: string
  /** Null/omitted for legacy or manually supplied findings; never infer from the current catalog. */
  ruleVersion?: string | null
  name: string
  severity: SeverityLevel
  techniqueId: string
  reason: string
  evidence: string[]
}
export type StoredEvent = EventInput & { id: string; receivedAt: string }
export type StoredFinding = DetectionMatch & { id: string; eventId: string; timestamp: string; host: string; source: string; status: 'new' | 'investigating' | 'resolved' }
/** What the same account or visitor did around a finding. Names and addresses stay out of it. */
export type StoryStep = { what: string; source: string; by: 'person' | 'visitor' | 'both'; count: number; first: string; last: string; /** The event that raised the finding. */ trigger: boolean }
export type FindingStory = { steps: StoryStep[]; /** There was more than is shown. */ more: boolean }
export type CaseDisposition = 'undetermined' | 'benign' | 'confirmed' | 'escalated'
export type StoredCase = { id: string; title: string; note: string; status: 'open' | 'closed'; disposition: CaseDisposition; assigneeId: string | null; assigneeName: string | null; version: number; findingId: string | null; createdAt: string; updatedAt: string }
export type CaseActivity = { id: string; kind: 'created' | 'note' | 'status' | 'disposition' | 'assignment' | 'evidence'; actorId: string | null; actorName: string; occurredAt: string; summary: string; findingId: string | null; eventId: string | null }
export type CaseReport = { generatedAt: string; case: StoredCase; activity: CaseActivity[]; linkedFinding: StoredFinding | null; linkedEvent: StoredEvent | null }
export type WorkspaceMember = { id: string; name: string; role: 'admin' | 'analyst' | 'viewer' }
export type CollectorSource = { id: string; source: string; createdAt: string; expiresAt: string; revokedAt: string | null }
export type SourceHealth = { source: string; eventsLast24Hours: number; lastReceivedAt: string | null; /** Unlike lastReceivedAt, not only from the last 24 hours, so a quiet app still counts as connected. */ lastEventAt: string | null; credentialStatus: 'active' | 'expired' | 'revoked' | 'unmanaged'; /** The latest end date among keys nobody has revoked. */ credentialExpiresAt: string | null }
export type EventQuery = { q?: string; source?: string; severity?: SeverityLevel; from: string; to: string; limit: number; cursor?: string }
/** How many matching events fall in each equal slice of the asked-for time, oldest first. */
export type EventCounts = { from: string; to: string; total: number; buckets: { timestamp: string; count: number }[] }
export type PageResult<T> = { data: T[]; nextCursor: string | null }
export type StoreSummary = { eventCount: number; findingCount: number; openCaseCount: number; latestEventAt: string | null
  /** refusedAt is when an app's events last did not fit. */
  storage: { percent: number; refusedAt: string | null } }
/** `skipped` counts failed sign-ins that were acknowledged but not kept, because the workspace is filling up. */
export type IngestResult = { accepted: number; duplicates: number; findings: number; skipped?: number }

export interface DataStore {
  ping(): Promise<void>
  summary(): Promise<StoreSummary>
  ingest(events: EventInput[], matches: DetectionMatch[][]): Promise<IngestResult>
  listEvents(query: EventQuery): Promise<PageResult<StoredEvent>>
  countEvents(query: EventQuery): Promise<EventCounts>
  listFindings(limit: number): Promise<StoredFinding[]>
  /** Null when the finding does not exist. */
  findingStory(id: string): Promise<FindingStory | null>
  updateFindingStatus(id: string, status: StoredFinding['status']): Promise<StoredFinding | null>
  listCases(limit: number): Promise<StoredCase[]>
  listMembers(): Promise<WorkspaceMember[]>
  listCollectorSources(): Promise<CollectorSource[]>
  listSourceHealth(): Promise<SourceHealth[]>
  issueCollectorSource(input: { source: string; tokenHash: string; ttlHours: number; id: string }): Promise<CollectorSource | null>
  revokeCollectorSource(id: string): Promise<boolean>
  /** Runs made-up failed sign-ins through the real storage and detection path, then undoes all of it. */
  practiceAttack(): Promise<StoredFinding>
  failedSignInThreshold(): Promise<number>
  /** False when the caller is not an administrator or the audit log is full. */
  setFailedSignInThreshold(threshold: number): Promise<boolean>
  createCase(input: { title: string; note: string; findingId?: string }, actorId?: string): Promise<StoredCase>
  updateCase(id: string, patch: { note?: string; status?: 'open' | 'closed'; disposition?: CaseDisposition; assigneeId?: string | null; version: number }, actorId?: string): Promise<StoredCase | null>
  caseReport(id: string): Promise<CaseReport | null>
  analytics(): Promise<WorkspaceAnalytics>
  /** Attack-like events in the last 7 days by resolved source country. Never returns addresses. */
  attackOrigins(): Promise<{ country: string; count: number }[]>
  operations(): Promise<OperationsStatus>
  listAudit(limit: number): Promise<AuditEntry[]>
  close(): Promise<void>
}

/** What an administrator should make of a device now. Worked out by the server so every reader agrees. */
export type EndpointCause = 'full_disk_access' | 'daily_limit'
export type EndpointCondition = 'waiting' | 'starting' | 'reporting' | 'no_records' | 'quiet' | 'revoked'
export type Endpoint = {
  id: string; hostName: string; platform: 'macos' | 'windows' | 'linux'; osVersion: string; agentVersion: string
  status: 'pending' | 'active' | 'revoked'; enrolledAt: string; approvedAt: string | null; revokedAt: string | null
  lastSeenAt: string | null; lastRecordAt: string | null; 
  /** Counting stops at 10,001. */
  recordsLastDay: number; droppedEvents: number
  condition: EndpointCondition; cause: EndpointCause | null
}
export type EndpointProcess = {
  id: string; startedAt: string; receivedAt: string; pid: number; parentPid: number | null; path: string; commandLine: string
  redacted: boolean; userName: string | null; signingId: string | null; codeDirectoryHash: string | null
}
export type EndpointProcessQuery = { from: string; to: string; limit: number; cursor?: string }
export interface EndpointStore {
  listEndpoints(): Promise<Endpoint[]>
  listEndpointProcesses(id: string, query: EndpointProcessQuery): Promise<PageResult<EndpointProcess>>
  /** Null when the caller is not an administrator or a workspace limit is reached. */
  issueEndpointEnrolment(input: { id: string; codeHash: string }): Promise<{ expiresAt: string } | null>
  approveEndpoint(id: string): Promise<boolean>
  revokeEndpoint(id: string): Promise<boolean>
}

export type UptimeState = 'waiting' | 'up' | 'failing' | 'down'
export type UptimeOutage = { startedAt: string; endedAt: string | null; reason: CheckReason; status: number | null }
export type UptimeMonitor = {
  id: string; url: string; host: string; state: UptimeState; createdAt: string; lastCheckedAt: string | null; lastMs: number | null
  certificateExpiresAt: string | null
  /** Oldest first, UTC days, missing when nothing was checked. */
  days: { day: string; checks: number; downChecks: number }[]
  outages: UptimeOutage[]
}
export type UptimeAlert = {
  id: string; monitorId: string; host: string; kind: 'down' | 'up' | 'certificate'; createdAt: string; unread: boolean
  outage: UptimeOutage | null; certificateExpiresAt: string | null; emailedAt: string | null; emailCount: number
}
export type UptimeOverview = { monitors: UptimeMonitor[]; alerts: UptimeAlert[]; unread: number }
export type UptimeAdded = 'added' | 'denied' | 'limit' | 'host_limit' | 'duplicate'
export interface UptimeStore {
  uptimeOverview(): Promise<UptimeOverview>
  addUptimeMonitor(input: { id: string; url: string; host: string }): Promise<UptimeAdded>
  removeUptimeMonitor(id: string): Promise<boolean>
  /** Marks everything up to and including this alert, so one that arrived since stays new. */
  readUptimeAlerts(newest: string): Promise<boolean>
}
/** One rule on one app. Later findings within six hours only raise the count. */
export type FindingAlert = { id: string; ruleId: string; name: string; severity: 'high' | 'medium'; source: string; firstSeenAt: string; lastSeenAt: string; count: number; unread: boolean; emailedAt: string | null; emailCount: number }
export type FindingEmailLevel = 'medium' | 'high' | 'off'
export interface FindingAlertStore {
  findingAlerts(): Promise<{ level: FindingEmailLevel; weekly: boolean; alerts: FindingAlert[]; unread: number }>
  /** False when the caller is not an administrator or the audit log is full. */
  setFindingEmailLevel(level: FindingEmailLevel): Promise<boolean>
  /** Refused for the same reasons. */
  setWeeklyEmail(on: boolean): Promise<'changed' | 'same' | 'refused'>
  readFindingAlerts(until: string): Promise<boolean>
}
export type FindingEmail = { workspaceId: string; id: string; ruleId: string; name: string; severity: 'high' | 'medium'; source: string; firstSeenAt: string; count: number }
/** Works across workspaces, so it is used by the server's own schedule and never by a request. */
export interface FindingAlertSchedule {
  claimFindingEmails(limit: number): Promise<FindingEmail[]>
  finishFindingEmail(email: FindingEmail, sent: number): Promise<void>
}
/** `week` is the Monday it is sent on, about the seven days before. `most` holds at most three, the most frequent first. */
export type WeeklyEmail = { workspaceId: string; week: string; events: number; high: number; medium: number; low: number; open: number; most: { name: string; source: string; count: number }[]; stopped: string[]; /** 1 is full. */ fullness: number; /** Some events found no space that week, so nothing checked them. */ refused: boolean }
/** Also across workspaces, and also only for the server's own schedule. */
export interface WeeklyEmailSchedule {
  claimWeeklyEmail(): Promise<WeeklyEmail | null>
  finishWeeklyEmail(workspaceId: string, sent: number): Promise<void>
}
/** As above. */
export interface ConnectionWatchStore { raiseConnectionAlerts(): Promise<void> }
export type UptimeCheck = { workspaceId: string; monitorId: string; url: string; lease: string }
export type UptimeEmail = { workspaceId: string; id: string; kind: UptimeAlert['kind']; host: string; outage: UptimeOutage | null; certificateExpiresAt: string | null }
/** Used only by the timer in the application, never by a request. */
export interface UptimeSchedule {
  claimUptimeChecks(limit: number): Promise<UptimeCheck[]>
  recordUptimeCheck(check: UptimeCheck, result: CheckResult): Promise<void>
  claimUptimeEmails(limit: number): Promise<UptimeEmail[]>
  finishUptimeEmail(email: UptimeEmail, sent: number): Promise<void>
}

export type WorkspaceLimits = { maxEvents: number; maxEventBytes: number; maxCases: number; maxAuditEntries: number; retentionDays: number }
export type OperationsStatus = {
  limits: WorkspaceLimits
  usage: { eventCount: number; eventBytes: number; caseCount: number; auditCount: number }
  retention: { cutoff: string; eligibleEvents: number; heldEvents: number }
}
export type AuditEntry = {
  id: string
  occurredAt: string
  action: 'events.ingested' | 'case.created' | 'case.updated' | 'case.reported' | 'retention.applied' | 'limits.updated' | 'collector.issued' | 'collector.revoked' | 'finding.triaged' | 'endpoint.code_issued' | 'endpoint.enrolled' | 'endpoint.approved' | 'endpoint.revoked' | 'uptime.added' | 'uptime.removed' | 'member.invited' | 'member.invite_cancelled' | 'member.joined' | 'member.left' | 'member.changed' | 'member.removed' | 'ai.enabled' | 'ai.disabled'
  actor: 'operator-service' | 'maintenance' | 'user' | 'collector' | 'endpoint'
  resourceId: string | null
  details: Record<string, string | number | boolean | null>
}
export type WorkspaceAnalytics = {
  from: string
  to: string
  buckets: { timestamp: string; count: number }[]
  sources: { source: string; count: number }[]
  severities: { severity: SeverityLevel; count: number }[]
  /** Findings of the last eight days by when their event happened, in quarter hours so every time zone can add up its own days. Empty quarters are left out. */
  findingTimes: { timestamp: string; severity: SeverityLevel; count: number }[]
}
