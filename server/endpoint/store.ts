import { Pool } from 'pg'
import type { PoolClient } from 'pg'
import { makePoolOptions } from '../storage/postgres-store.js'
import type { Enrolment, HealthReason, ProcessRow } from './contract.js'
import type { DeviceMatch } from './detections.js'

export type EndpointAccess = null | { status: 'pending' | 'active' | 'revoked'; allowed: boolean; retryAfterSeconds: number; workspaceKey: string }
export type EndpointIngest = { accepted: number; duplicates: number; dropped: number }
export interface EndpointReceiverStore {
  enroll(input: Enrolment & { codeHash: string; id: string; keyHash: string }): Promise<boolean>
  authorize(keyHash: string): Promise<EndpointAccess>
  /** Null when the device was revoked between the authorization check and this write. */
  ingest(keyHash: string, rows: ProcessRow[], dropped: number): Promise<EndpointIngest | null>
  /** Safe to repeat: a device that sends a batch again raises nothing twice. */
  raiseFindings(keyHash: string, workspaceKey: string, matches: DeviceMatch[]): Promise<void>
  reportHealth(keyHash: string, reason: HealthReason): Promise<void>
}

/** The receiver's whole view of the database: five functions, no tables. */
export class PostgresEndpointStore implements EndpointReceiverStore {
  private readonly pool: Pool
  private roleChecked = false
  private readonly raising = new Map<string, Promise<unknown>>()

  constructor(options: { connectionString: string; allowLocalInsecure: boolean }) {
    this.pool = new Pool(makePoolOptions(options.connectionString, options.allowLocalInsecure))
    this.pool.on('error', () => {})
    // A connection in use has no other listener, and an unhandled error there would stop the whole process.
    this.pool.on('connect', client => { client.on('error', () => {}) })
  }

  private async run<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      if (!this.roleChecked) {
        // Refuse to serve devices through a role that could read anything if this process were taken over.
        const role = (await client.query<{ safe: boolean }>(`SELECT current_user = 'sentinel_endpoint' AND NOT r.rolsuper AND NOT r.rolbypassrls
          AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
          AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m')
            AND has_table_privilege(c.oid, 'SELECT,INSERT,UPDATE,DELETE')) AS safe FROM pg_roles r WHERE r.rolname = current_user`)).rows[0]
        if (!role?.safe) throw new Error('Endpoint database role is not restricted')
        this.roleChecked = true
      }
      return await operation(client)
    } finally { client.release() }
  }

  enroll(input: Enrolment & { codeHash: string; id: string; keyHash: string }) {
    return this.run(async client => (await client.query<{ ok: boolean }>('SELECT public.enroll_endpoint($1,$2,$3,$4,$5,$6,$7) AS ok',
      [input.codeHash, input.id, input.keyHash, input.hostName, input.platform, input.osVersion, input.agentVersion])).rows[0].ok)
  }

  authorize(keyHash: string) {
    return this.run(async client => {
      const row = (await client.query<{ device_status: 'pending' | 'active' | 'revoked'; allowed: boolean; retry_after: number; workspace_key: string }>('SELECT * FROM public.authorize_endpoint($1)', [keyHash])).rows[0]
      return row ? { status: row.device_status, allowed: row.allowed, retryAfterSeconds: row.retry_after, workspaceKey: row.workspace_key } : null
    })
  }

  ingest(keyHash: string, rows: ProcessRow[], dropped: number) {
    return this.run(async client => (await client.query<EndpointIngest>('SELECT * FROM public.ingest_endpoint_processes($1,$2::jsonb,$3)', [keyHash, JSON.stringify(rows), dropped])).rows[0] ?? null)
  }

  async raiseFindings(keyHash: string, workspaceKey: string, matches: DeviceMatch[]) {
    // This waits for the workspace's lock. One at a time for each workspace, so a busy one cannot hold every connection.
    const turn = (this.raising.get(workspaceKey) ?? Promise.resolve()).catch(() => {}).then(() =>
      this.run(client => client.query('SELECT public.raise_device_findings($1,$2::jsonb)', [keyHash, JSON.stringify(matches)])))
    this.raising.set(workspaceKey, turn)
    try { await turn } finally { if (this.raising.get(workspaceKey) === turn) this.raising.delete(workspaceKey) }
  }

  reportHealth(keyHash: string, reason: HealthReason) {
    return this.run(async client => { await client.query('SELECT public.report_endpoint_health($1,$2)', [keyHash, reason]) })
  }

  close() { return this.pool.end() }
}
