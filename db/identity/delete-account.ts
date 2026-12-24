import type { PoolClient } from 'pg'
import { createAdminPool, localInsecureFromEnv, requiredEnv } from '../admin-connection.js'

/**
 * Deletes one account, and every workspace that nobody else uses, at the owner's request.
 * Reads {"email": "...", "workspaces": ["..."]} from standard input, so the address never appears in the process list.
 * Without --apply it only reports. With --apply, "workspaces" must name exactly the workspaces the preview listed.
 */
const DELETE_BATCH = 5000
const MAX_INPUT = 4096
/** Children first. Rows that belong to these rows go with them. */
const WORKSPACE_TABLES = ['case_activity', 'cases', 'findings', 'events', 'audit_entries', 'collector_credentials', 'endpoint_enrolments', 'endpoint_credentials', 'endpoint_processes', 'endpoints', 'uptime_monitors', 'uptime_reads', 'uptime_email_days', 'ai_requests', 'ai_days', 'ai_settings', 'finding_alerts', 'finding_alert_reads', 'finding_email_days'] as const
/** Tables that can be too large for one statement. */
const BATCHED: readonly string[] = ['case_activity', 'findings', 'events', 'audit_entries', 'endpoint_processes']

class Refusal extends Error {}
class Unknown extends Error {}
const CHANGED = 'Something changed since the preview. Run the preview again'
type Plan = { workspaceId: string; name: string; deletes: boolean; members: number; events: number; cases: number }

async function readInput(): Promise<{ email: string; workspaces: string[] }> {
  let text = ''
  for await (const chunk of process.stdin) {
    text += String(chunk)
    if (text.length > MAX_INPUT) throw new Refusal('The input is too long')
  }
  let data: { email?: unknown; workspaces?: unknown }
  try { data = JSON.parse(text) } catch { throw new Refusal('The input is not valid') }
  const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Refusal('The email address is not valid')
  const workspaces = data.workspaces ?? []
  if (!Array.isArray(workspaces) || workspaces.some((id) => typeof id !== 'string')) throw new Refusal('The input is not valid')
  return { email, workspaces: workspaces as string[] }
}

async function makePlan(client: PoolClient, userId: string): Promise<Plan[]> {
  const installation = requiredEnv('SENTINEL_WORKSPACE_ID').toLowerCase()
  await client.query("SELECT set_config('app.workspace_id', $1, true)", [installation])
  if (!(await client.query('SELECT 1 FROM public.workspaces WHERE id = $1', [installation])).rowCount) throw new Refusal('SENTINEL_WORKSPACE_ID does not name a workspace, so the one to protect is unknown')
  const mine = (await client.query<{ workspace_id: string; role: string; active: boolean }>(
    'SELECT workspace_id, role, active FROM sentinel_identity.memberships WHERE user_id = $1 ORDER BY workspace_id', [userId])).rows
  const countOthers = async (id: string) => (await client.query<{ members: number; admins: number }>(
    `SELECT count(*)::int AS members, count(*) FILTER (WHERE role = 'admin')::int AS admins
       FROM sentinel_identity.memberships WHERE workspace_id = $1 AND user_id <> $2 AND active`, [id, userId])).rows[0]
  const plans: Plan[] = []
  for (const membership of mine) {
    const id = membership.workspace_id
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [id])
    // Holds back role changes and new invitations.
    await client.query('SELECT pg_advisory_xact_lock(728240039, hashtext($1))', [id])
    let others = await countOthers(id)
    if (others.members === 0 && membership.active) {
      // The lock every write to a workspace takes first, so a delivery in progress finishes before this starts.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 74203031))', [id])
      // This row lock is what stops an accepted invitation from adding someone; whoever got in before it is counted now.
      await client.query('SELECT 1 FROM public.workspaces WHERE id = $1 FOR UPDATE', [id])
      others = await countOthers(id)
    }
    const workspace = (await client.query<{ name: string }>('SELECT name FROM public.workspaces WHERE id = $1', [id])).rows[0]
    if (!workspace) throw new Refusal('A workspace could not be read')
    // Its owner chose the name, and refusals are printed to a terminal.
    const label = workspace.name.replace(/\p{C}/gu, '')
    // Someone who was already removed from a workspace has no say over it.
    const deletes = others.members === 0 && membership.active
    if (membership.active && membership.role === 'admin' && others.members > 0 && others.admins === 0) {
      throw new Refusal(`"${label}" has other members and no other administrator. Make someone else an administrator first`)
    }
    if (deletes && id === installation) throw new Refusal(`"${label}" is this installation's own workspace and cannot be deleted here`)
    const size = (await client.query<{ events: number; cases: number }>(
      'SELECT (SELECT count(*)::int FROM public.events WHERE workspace_id = $1) AS events, (SELECT count(*)::int FROM public.cases WHERE workspace_id = $1) AS cases', [id])).rows[0]
    plans.push({ workspaceId: id, name: workspace.name, deletes, members: others.members, ...size })
  }
  return plans
}

async function deleteWorkspace(client: PoolClient, id: string) {
  await client.query("SELECT set_config('app.workspace_id', $1, true)", [id])
  for (const table of WORKSPACE_TABLES) {
    if (!BATCHED.includes(table)) { await client.query(`DELETE FROM public.${table} WHERE workspace_id = $1`, [id]); continue }
    for (let removed = DELETE_BATCH; removed === DELETE_BATCH;) {
      removed = (await client.query(`DELETE FROM public.${table} WHERE workspace_id = $1 AND id IN (SELECT id FROM public.${table} WHERE workspace_id = $1 LIMIT $2)`, [id, DELETE_BATCH])).rowCount ?? 0
    }
  }
  await client.query('DELETE FROM sentinel_identity.auth_failure_origins WHERE workspace_id = $1', [id])
  // A report by someone else stays with its author; it only loses the link to this workspace.
  await client.query('UPDATE sentinel_identity.bug_reports SET workspace_id = NULL WHERE workspace_id = $1', [id])
  await client.query('UPDATE sentinel_identity.open_signups SET workspace_id = NULL, provisioned_at = NULL WHERE workspace_id = $1', [id])
  await client.query('DELETE FROM sentinel_identity.memberships WHERE workspace_id = $1', [id])
  // Any table missing from the list above still points here, which makes this statement fail and undoes everything.
  const removed = await client.query('DELETE FROM public.workspaces WHERE id = $1', [id])
  if (removed.rowCount !== 1) throw new Refusal('A workspace could not be deleted')
}

async function deleteAccount(client: PoolClient, userId: string, email: string, staying: string[]): Promise<boolean> {
  await client.query('SELECT pg_advisory_xact_lock(74203034)')
  for (const { workspace_id: id } of (await client.query<{ workspace_id: string }>('SELECT workspace_id FROM sentinel_identity.memberships WHERE user_id = $1', [userId])).rows) {
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [id])
    await client.query('DELETE FROM public.uptime_reads WHERE workspace_id = $1 AND user_id = $2', [id, userId])
    await client.query('DELETE FROM public.finding_alert_reads WHERE workspace_id = $1 AND user_id = $2', [id, userId])
    await client.query('DELETE FROM public.ai_requests WHERE workspace_id = $1 AND user_id = $2', [id, userId])
    await client.query('DELETE FROM public.ai_days WHERE workspace_id = $1 AND user_id = $2', [id, userId])
    await client.query('UPDATE public.cases SET assignee_id = NULL WHERE workspace_id = $1 AND assignee_id = $2', [id, userId])
  }
  // Any workspace that once invited this address logged it. The entry stays, without the address. Forced row-level
  // security can hide other workspaces from this role, so each one is visited by its own id.
  const all = await client.query<{ id: string }>('SELECT id FROM public.workspaces UNION SELECT workspace_id FROM sentinel_identity.workspace_directory UNION SELECT workspace_id FROM sentinel_identity.memberships')
  for (const { id } of all.rows) {
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [id])
    await client.query(`UPDATE public.audit_entries SET details = jsonb_set(details, '{email}', '"deleted account"') WHERE workspace_id = $1 AND lower(details->>'email') = $2`, [id, email])
  }
  // From here a sign-in by this person has to wait. Every sign-in takes this lock before it needs the account row, so
  // taking both in that order cannot deadlock, and everyone else waits only for the few statements below.
  await client.query('SELECT pg_advisory_xact_lock(728240035)')
  await client.query('SELECT 1 FROM sentinel_identity."user" WHERE id = $1 FOR UPDATE', [userId])
  const left = (await client.query<{ workspace_id: string }>('SELECT workspace_id FROM sentinel_identity.memberships WHERE user_id = $1', [userId])).rows.map((row) => row.workspace_id)
  if (JSON.stringify(left.sort()) !== JSON.stringify([...staying].sort())) throw new Refusal(CHANGED)
  await client.query('DELETE FROM sentinel_identity.signup_invites WHERE email = $1 OR (issued_by = $2 AND redeemed_at IS NULL)', [email, userId])
  await client.query('DELETE FROM sentinel_identity.verification WHERE strpos(value, $1) > 0', [userId])
  if ((await client.query('DELETE FROM sentinel_identity."user" WHERE id = $1', [userId])).rowCount !== 1) throw new Refusal('The account could not be deleted')
  // Holds the random account number only. Security entries are kept for 365 days, as the privacy notice says.
  await client.query('SAVEPOINT logged')
  try {
    await client.query("INSERT INTO sentinel_identity.security_audit(action, user_id, success) VALUES ('operator.account_deleted', $1, true)", [userId])
    return true
  } catch {
    // A full security log must not keep someone's data here.
    await client.query('ROLLBACK TO SAVEPOINT logged')
    return false
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length > 1 || args.some((arg) => arg !== '--apply')) throw new Refusal('Use no arguments for a preview, or --apply to delete')
  const apply = args.length === 1
  const { email, workspaces } = await readInput()
  const pool = createAdminPool(requiredEnv('DATABASE_ADMIN_URL'), localInsecureFromEnv('DATABASE_ADMIN_ALLOW_LOCAL_INSECURE'))
  try {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(728240037)')
      const user = (await client.query<{ id: string }>('SELECT id FROM sentinel_identity."user" WHERE email = $1 FOR NO KEY UPDATE', [email])).rows[0]
      if (!user) throw new Refusal('No account uses that email address')
      const plan = await makePlan(client, user.id)
      if (apply) {
        const expected = plan.filter((item) => item.deletes).map((item) => item.workspaceId)
        if (JSON.stringify([...workspaces].sort()) !== JSON.stringify([...expected].sort())) throw new Refusal(CHANGED)
        for (const id of expected) await deleteWorkspace(client, id)
        const logged = await deleteAccount(client, user.id, email, plan.filter((item) => !item.deletes).map((item) => item.workspaceId))
        await client.query('COMMIT').catch(() => { throw new Unknown() })
        if (!logged) process.stderr.write('The security log is full, so this deletion was not recorded in it.\n')
      } else await client.query('ROLLBACK')
      process.stdout.write(`${JSON.stringify({ mode: apply ? 'deleted' : 'preview', workspaces: plan })}\n`)
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally { client.release() }
  } finally { await pool.end() }
}

main().catch((error) => {
  if (error instanceof Unknown) process.stderr.write('The connection was lost at the last step. Run the preview again to see whether the account is gone.\n')
  else process.stderr.write(`${error instanceof Refusal ? error.message : 'The request failed; database details were suppressed'}. Nothing was deleted.\n`)
  process.exitCode = 1
})
