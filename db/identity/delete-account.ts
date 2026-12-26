import { deletionRefusal, readPlan } from '../../server/identity/account-deletion.js'
import { createAdminPool, localInsecureFromEnv, requiredEnv } from '../admin-connection.js'

/**
 * Deletes one account, and every workspace that nobody else uses, at the owner's request.
 * Reads {"email": "...", "workspaces": ["..."]} from standard input, so the address never appears in the process list.
 * Without --apply it only reports. With --apply, "workspaces" must name exactly the workspaces the preview listed.
 */
const MAX_INPUT = 4096
/** Longer than any workspace needs. The connection's own limit is ten seconds. */
const DELETE_TIMEOUT_MS = 600_000

class Refusal extends Error {}
class Unknown extends Error {}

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
      await client.query("SELECT set_config('statement_timeout', $1, true)", [String(DELETE_TIMEOUT_MS)])
      const user = (await client.query<{ id: string }>('SELECT id FROM sentinel_identity."user" WHERE email = $1 FOR NO KEY UPDATE', [email])).rows[0]
      if (!user) throw new Refusal('No account uses that email address')
      const installation = requiredEnv('SENTINEL_WORKSPACE_ID').toLowerCase()
      const plan = readPlan((await client.query('SELECT * FROM sentinel_identity.plan_account_deletion($1, $2)', [user.id, installation])).rows)
      if (apply) {
        const statement = { text: 'SELECT sentinel_identity.erase_account($1, $2, $3::uuid[], $4) AS logged', values: [user.id, installation, workspaces, 'operator.account_deleted'], query_timeout: DELETE_TIMEOUT_MS + 5000 }
        const { logged } = (await client.query<{ logged: boolean }>(statement)).rows[0]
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
  else process.stderr.write(`${error instanceof Refusal ? error.message : deletionRefusal(error)?.message ?? 'The request failed; database details were suppressed'}. Nothing was deleted.\n`)
  process.exitCode = 1
})
