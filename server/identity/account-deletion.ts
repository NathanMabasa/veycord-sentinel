import type { Pool, PoolClient } from 'pg'

export type DeletionPlan = { workspaceId: string; name: string; deletes: boolean; members: number; events: number; cases: number }
type PlanRow = { workspace_id: string; workspace_name: string; deletes: boolean; members: number; events: number; cases: number }

export const readPlan = (rows: PlanRow[]): DeletionPlan[] => rows.map(({ workspace_id, workspace_name, ...counts }) => ({ workspaceId: workspace_id, name: workspace_name, ...counts }))

/** The reason the database gave for refusing, in words, or null when it was not a refusal. */
export function deletionRefusal(error: unknown): { code: string; message: string } | null {
  const { hint, detail } = (error ?? {}) as { hint?: string; detail?: string }
  // Its owner chose the name, and refusals are also printed to a terminal.
  const name = (detail ?? '').replace(/\p{C}/gu, '')
  const messages: Record<string, string> = {
    no_account: 'No account uses that email address',
    changed: 'Something changed since the preview. Run the preview again',
    only_administrator: `"${name}" has other members and no other administrator. Make someone else an administrator first`,
    installation_workspace: `"${name}" is this installation's own workspace and cannot be deleted here`,
    installation_unknown: 'SENTINEL_WORKSPACE_ID does not name a workspace, so the one to protect is unknown',
    workspace_unreadable: 'A workspace could not be read or deleted',
    not_recent: 'Verify an authenticator code first',
    busy: 'Another account is being deleted. Try again in a minute',
  }
  return hint && Object.hasOwn(messages, hint) ? { code: hint, message: messages[hint] } : null
}

/** The connection broke while saving, so the account may or may not be gone. */
export class DeletionOutcomeUnknown extends Error {}

const DELETE_TIMEOUT_MS = 60_000
export type OwnSession = { userId: string; sessionId: string; installation: string }

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let failure: Error | undefined
  try {
    await client.query('BEGIN')
    // A full workspace takes longer than the ten seconds other statements get.
    await client.query("SELECT set_config('statement_timeout',$1,true)", [String(DELETE_TIMEOUT_MS)])
    const result = await work(client)
    await client.query('COMMIT').catch(() => { throw new DeletionOutcomeUnknown() })
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch((broken: Error) => { failure = broken })
    throw error
  } finally { client.release(failure) }
}

/** Nothing changes: this only says what deleting the account would remove. */
export function previewOwnDeletion(pool: Pool, { userId, sessionId, installation }: OwnSession): Promise<DeletionPlan[]> {
  return inTransaction(pool, async client => readPlan((await client.query<PlanRow>('SELECT * FROM sentinel_identity.preview_own_account_deletion($1,$2,$3)', [userId, sessionId, installation])).rows))
}

/** `approved` must name exactly the workspaces the preview said would go. Returns whether the security log recorded it. */
export function deleteOwnAccount(pool: Pool, { userId, sessionId, installation }: OwnSession, approved: string[]): Promise<boolean> {
  return inTransaction(pool, async client => {
    const statement = { text: 'SELECT sentinel_identity.delete_own_account($1,$2,$3,$4::uuid[]) AS logged', values: [userId, sessionId, installation, approved], query_timeout: DELETE_TIMEOUT_MS + 5000 }
    return (await client.query<{ logged: boolean }>(statement)).rows[0].logged
  })
}
