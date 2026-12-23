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
export type StoredFinding = DetectionMatch & { id: string; eventId: string; timestamp: string; host: string; status: 'new' | 'investigating' | 'resolved' }
export type CaseDisposition = 'undetermined' | 'benign' | 'confirmed' | 'escalated'
export type StoredCase = { id: string; title: string; note: string; status: 'open' | 'closed'; disposition: CaseDisposition; assigneeId: string | null; assigneeName: string | null; version: number; findingId: string | null; createdAt: string; updatedAt: string }
export type CaseActivity = { id: string; kind: 'created' | 'note' | 'status' | 'disposition' | 'assignment' | 'evidence'; actorId: string | null; actorName: string; occurredAt: string; summary: string; findingId: string | null; eventId: string | null }
export type CaseReport = { generatedAt: string; case: StoredCase; activity: CaseActivity[]; linkedFinding: StoredFinding | null; linkedEvent: StoredEvent | null }
export type WorkspaceMember = { id: string; name: string; role: 'admin' | 'analyst' | 'viewer' }
export type CollectorSource = { id: string; source: string; createdAt: string; expiresAt: string; revokedAt: string | null }
export type SourceHealth = { source: string; eventsLast24Hours: number; lastReceivedAt: string | null; credentialStatus: 'active' | 'expired' | 'revoked' | 'unmanaged' }
export type EventQuery = { q?: string; source?: string; severity?: SeverityLevel; from: string; to: string; limit: number; cursor?: string }
export type PageResult<T> = { data: T[]; nextCursor: string | null }
export type StoreSummary = { eventCount: number; findingCount: number; openCaseCount: number; latestEventAt: string | null }
export interface DataStore {
  ping(): Promise<void>
  summary(): Promise<StoreSummary>
  ingest(events: EventInput[], matches: DetectionMatch[][]): Promise<{ accepted: number; duplicates: number; findings: number }>
  listEvents(query: EventQuery): Promise<PageResult<StoredEvent>>
  listFindings(limit: number): Promise<StoredFinding[]>
  updateFindingStatus(id: string, status: StoredFinding['status']): Promise<StoredFinding | null>
  listCases(limit: number): Promise<StoredCase[]>
  listMembers(): Promise<WorkspaceMember[]>
  listCollectorSources(): Promise<CollectorSource[]>
  listSourceHealth(): Promise<SourceHealth[]>
  issueCollectorSource(input: { source: string; tokenHash: string; ttlHours: number; id: string }): Promise<CollectorSource | null>
  revokeCollectorSource(id: string): Promise<boolean>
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

export type WorkspaceLimits = { maxEvents: number; maxEventBytes: number; maxCases: number; maxAuditEntries: number; retentionDays: number }
export type OperationsStatus = {
  limits: WorkspaceLimits
  usage: { eventCount: number; eventBytes: number; caseCount: number; auditCount: number }
  retention: { cutoff: string; eligibleEvents: number; heldEvents: number }
}
export type AuditEntry = {
  id: string
  occurredAt: string
  action: 'events.ingested' | 'case.created' | 'case.updated' | 'case.reported' | 'retention.applied' | 'limits.updated' | 'collector.issued' | 'collector.revoked' | 'finding.triaged'
  actor: 'operator-service' | 'maintenance' | 'user' | 'collector'
  resourceId: string | null
  details: Record<string, string | number | boolean | null>
}
export type WorkspaceAnalytics = {
  from: string
  to: string
  buckets: { timestamp: string; count: number }[]
  sources: { source: string; count: number }[]
  severities: { severity: SeverityLevel; count: number }[]
}
