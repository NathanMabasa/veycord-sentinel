import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { createAdminPool, localInsecureFromEnv, requiredEnv } from './admin-connection.js'

const DELETE_BATCH = 5000
/** Short transactions let events keep arriving. A larger backlog continues on the next run. */
const MAX_BATCHES_PER_RUN = 100
const PROCESS_BATCH = 20_000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const configuredWorkspaceId = process.env.SENTINEL_WORKSPACE_ID
if (configuredWorkspaceId !== undefined && !UUID_PATTERN.test(configuredWorkspaceId)) {
  throw new Error('SENTINEL_WORKSPACE_ID must be a UUID')
}
const args = process.argv.slice(2)
if (args.some((arg) => arg !== '--apply') || args.length > 1) throw new Error('Use no arguments for a dry run or pass --apply to delete eligible events')
const apply = args.includes('--apply')
const pool = createAdminPool(requiredEnv('DATABASE_ADMIN_URL'), localInsecureFromEnv('DATABASE_ADMIN_ALLOW_LOCAL_INSECURE'))

type WorkspaceResult =
  | { workspaceId: string; cutoff: string; retentionDays: number; eligibleEvents: number; heldEvents: number; deletedEvents: number; remainingEligibleEvents: number }
  | { workspaceId: string; error: string; deletedEvents?: number }

async function listWorkspaces(adminPool: Pool): Promise<string[]> {
  const client = await adminPool.connect()
  try {
    const ids = new Set<string>()
    if (configuredWorkspaceId) ids.add(configuredWorkspaceId.toLowerCase())
    // A migration owner without BYPASSRLS sees no rows here under forced RLS, so the identity directory is what lists self-service workspaces.
    for (const row of (await client.query<{ id: string }>('SELECT id FROM public.workspaces')).rows) ids.add(row.id)
    const directory = await client.query<{ present: boolean }>("SELECT to_regclass('sentinel_identity.workspace_directory') IS NOT NULL AS present")
    if (directory.rows[0]?.present) {
      for (const row of (await client.query<{ id: string }>('SELECT workspace_id AS id FROM sentinel_identity.workspace_directory')).rows) ids.add(row.id)
    }
    return [...ids].sort()
  } finally {
    client.release()
  }
}

async function retainWorkspace(adminPool: Pool, workspaceId: string): Promise<WorkspaceResult> {
  const client = await adminPool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId])
    if (apply) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 74203031))', [workspaceId])
    const snapshot = await client.query<{
      cutoff: Date
      retention_days: number
      eligible: string
      held: string
    }>(
      `WITH workspace AS (
         SELECT id, retention_days, now() - make_interval(days => retention_days) AS cutoff
           FROM workspaces WHERE id = $1
       )
       SELECT w.cutoff, w.retention_days,
              count(*) FILTER (WHERE e.received_at < w.cutoff AND NOT EXISTS (
                SELECT 1 FROM findings f JOIN cases c ON c.workspace_id = f.workspace_id AND c.finding_id = f.id
                 WHERE f.workspace_id = e.workspace_id AND f.event_uuid = e.id
              )) AS eligible,
              count(*) FILTER (WHERE e.received_at < w.cutoff AND EXISTS (
                SELECT 1 FROM findings f JOIN cases c ON c.workspace_id = f.workspace_id AND c.finding_id = f.id
                 WHERE f.workspace_id = e.workspace_id AND f.event_uuid = e.id
              )) AS held
         FROM workspace w LEFT JOIN events e ON e.workspace_id = w.id
        GROUP BY w.cutoff, w.retention_days`,
      [workspaceId],
    )
    if (snapshot.rowCount === 0) throw new Error('Workspace was not found')
    const row = snapshot.rows[0]
    let deleted = 0
    let remaining = Number(row.eligible)
    if (apply) {
      const result = await client.query<{ id: string }>(
        `WITH candidates AS (
           SELECT e.id FROM events e
            WHERE e.workspace_id = $1 AND e.received_at < $2
              AND NOT EXISTS (
                SELECT 1 FROM findings f JOIN cases c ON c.workspace_id = f.workspace_id AND c.finding_id = f.id
                 WHERE f.workspace_id = e.workspace_id AND f.event_uuid = e.id
              )
            ORDER BY e.received_at, e.id
            LIMIT $3 FOR UPDATE SKIP LOCKED
         )
         DELETE FROM events e USING candidates c
          WHERE e.workspace_id = $1 AND e.id = c.id
         RETURNING e.id`,
        [workspaceId, row.cutoff, DELETE_BATCH],
      )
      deleted = result.rowCount ?? 0
      remaining = Math.max(0, Number(row.eligible) - deleted)
      // Written even when the log is full: deleting old data on time is a promise, and this adds one row per batch.
      await client.query(
        `INSERT INTO audit_entries (id, workspace_id, action, actor, details)
         VALUES ($1, $2, 'retention.applied', 'maintenance', $3::jsonb)`,
        [randomUUID(), workspaceId, JSON.stringify({ deletedEvents: deleted, remainingEligibleEvents: remaining, heldEvents: Number(row.held), cutoff: row.cutoff.toISOString() })],
      )
    }
    await client.query('COMMIT')
    return {
      workspaceId,
      cutoff: row.cutoff.toISOString(),
      retentionDays: row.retention_days,
      eligibleEvents: Number(row.eligible),
      heldEvents: Number(row.held),
      deletedEvents: deleted,
      remainingEligibleEvents: remaining,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    const known = error instanceof Error && /^Workspace was not found/.test(error.message)
    return { workspaceId, error: known ? error.message : 'Retention operation failed; database details were suppressed' }
  } finally {
    client.release()
  }
}

async function applyRetention(adminPool: Pool, workspaceId: string): Promise<WorkspaceResult> {
  const first = await retainWorkspace(adminPool, workspaceId)
  if (!apply || 'error' in first) return first
  let latest = first
  let deletedEvents = first.deletedEvents
  for (let batch = 1; batch < MAX_BATCHES_PER_RUN && latest.deletedEvents > 0 && latest.remainingEligibleEvents > 0; batch += 1) {
    const next = await retainWorkspace(adminPool, workspaceId)
    // Earlier batches are already gone, so the report says how many even though the run failed.
    if ('error' in next) return { ...next, deletedEvents }
    latest = next
    deletedEvents += next.deletedEvents
  }
  return { ...latest, eligibleEvents: first.eligibleEvents, deletedEvents }
}

/** Process activity has its own fixed 14-day life, kept apart so a full audit log cannot extend it. A dry run only counts it. */
async function expireProcessActivity(adminPool: Pool, workspaceId: string): Promise<number> {
  const client = await adminPool.connect()
  let deleted = 0
  try {
    const table = await client.query<{ present: boolean }>("SELECT to_regclass('public.endpoint_processes') IS NOT NULL AS present")
    if (!table.rows[0].present) return 0
    if (!apply) {
      await client.query('BEGIN READ ONLY')
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId])
      const expired = await client.query<{ count: string }>("SELECT count(*) FROM endpoint_processes WHERE workspace_id = $1 AND received_at < now() - interval '14 days'", [workspaceId])
      await client.query('COMMIT')
      return Number(expired.rows[0].count)
    }
    for (let removed = PROCESS_BATCH; removed === PROCESS_BATCH;) {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId])
      removed = (await client.query(`DELETE FROM endpoint_processes WHERE workspace_id = $1 AND id IN (
        SELECT id FROM endpoint_processes WHERE workspace_id = $1 AND received_at < now() - interval '14 days' ORDER BY received_at LIMIT $2)`, [workspaceId, PROCESS_BATCH])).rowCount ?? 0
      await client.query('COMMIT')
      deleted += removed
    }
    return deleted
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error } finally { client.release() }
}

/** Rows that only count events are removed with those events. Everything people did stays in the log. */
async function expireDeliveryCounts(adminPool: Pool, workspaceId: string): Promise<void> {
  if (!apply) return
  const client = await adminPool.connect()
  try {
    for (let removed = DELETE_BATCH; removed === DELETE_BATCH;) {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId])
      removed = (await client.query(`DELETE FROM audit_entries WHERE workspace_id = $1 AND id IN (
        SELECT a.id FROM audit_entries a JOIN workspaces w ON w.id = a.workspace_id
         WHERE a.workspace_id = $1 AND a.action = 'events.ingested' AND a.actor <> 'user' AND a.occurred_at < now() - make_interval(days => w.retention_days)
         ORDER BY a.occurred_at LIMIT $2)`, [workspaceId, DELETE_BATCH])).rowCount ?? 0
      await client.query('COMMIT')
    }
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error } finally { client.release() }
}

/** AI answers live 30 days, also when nobody uses AI any more. Daily counts are needed for one day only. */
async function expireAiAnswers(adminPool: Pool, workspaceId: string): Promise<void> {
  const client = await adminPool.connect()
  try {
    if (!apply || !(await client.query<{ present: boolean }>("SELECT to_regclass('public.ai_requests') IS NOT NULL AS present")).rows[0].present) return
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId])
    await client.query("DELETE FROM ai_requests WHERE workspace_id = $1 AND created_at < now() - interval '30 days'", [workspaceId])
    await client.query("DELETE FROM ai_days WHERE workspace_id = $1 AND day < (now() AT TIME ZONE 'UTC')::date - 7", [workspaceId])
    await client.query('COMMIT')
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error } finally { client.release() }
}

try {
  const workspaceIds = await listWorkspaces(pool)
  if (workspaceIds.length === 0) throw new Error('No workspaces were found')
  const workspaces: WorkspaceResult[] = []
  // Sequential and in separate transactions, so a refusal or failure in one workspace never blocks or rolls back another.
  for (const workspaceId of workspaceIds) workspaces.push(await applyRetention(pool, workspaceId))
  let processRecords = 0
  let failedProcessPurges = 0
  for (const workspaceId of workspaceIds) {
    try { processRecords += await expireProcessActivity(pool, workspaceId) } catch { failedProcessPurges += 1 }
  }
  let failedCountPurges = 0
  for (const workspaceId of workspaceIds) {
    try { await expireDeliveryCounts(pool, workspaceId) } catch { failedCountPurges += 1 }
  }
  let failedAiPurges = 0
  for (const workspaceId of workspaceIds) {
    try { await expireAiAnswers(pool, workspaceId) } catch { failedAiPurges += 1 }
  }
  const failedWorkspaces = workspaces.filter((workspace) => 'error' in workspace).length
  process.stdout.write(`${JSON.stringify({ mode: apply ? 'applied' : 'dry-run', maxDeletesPerRun: DELETE_BATCH * MAX_BATCHES_PER_RUN, failedWorkspaces, eligibleProcessRecords: apply ? undefined : processRecords, deletedProcessRecords: apply ? processRecords : 0, failedProcessPurges, workspaces })}\n`)
  if (failedCountPurges > 0) {
    process.stderr.write(`Delivery count clean-up failed for ${failedCountPurges} workspace(s)\n`)
    process.exitCode = 1
  }
  if (failedAiPurges > 0) {
    process.stderr.write(`AI answer clean-up failed for ${failedAiPurges} workspace(s)\n`)
    process.exitCode = 1
  }
  if (failedProcessPurges > 0) {
    process.stderr.write(`Process activity clean-up failed for ${failedProcessPurges} workspace(s)\n`)
    process.exitCode = 1
  }
  if (failedWorkspaces > 0) {
    process.stderr.write(`Retention did not complete for ${failedWorkspaces} workspace(s); see the per-workspace errors\n`)
    process.exitCode = 1
  }
} catch (error) {
  const message = error instanceof Error && /^(No workspaces|Use no arguments|SENTINEL_WORKSPACE_ID)/.test(error.message)
    ? error.message
    : 'Retention operation failed; verify private admin configuration and server availability'
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
} finally {
  await pool.end()
}
