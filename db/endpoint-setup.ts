import { createAdminPool, localInsecureFromEnv, requiredEnv } from './admin-connection.js'

const password = requiredEnv('SENTINEL_ENDPOINT_DB_PASSWORD')
if (!/^[A-Za-z0-9_-]{43,128}$/.test(password)) throw new Error('SENTINEL_ENDPOINT_DB_PASSWORD must be a separately generated base64url secret')
const pool = createAdminPool(requiredEnv('DATABASE_ADMIN_URL'), localInsecureFromEnv('DATABASE_ADMIN_ALLOW_LOCAL_INSECURE'))
try {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(728240038)')
    const exists = (await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'sentinel_endpoint'")).rowCount
    const role = await client.query<{ sql: string }>('SELECT format($1::text, $2::text) AS sql', [`${exists ? 'ALTER' : 'CREATE'} ROLE sentinel_endpoint WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD %L`, password])
    await client.query(role.rows[0].sql)
    await client.query((await client.query<{ sql: string }>("SELECT format('GRANT CONNECT ON DATABASE %I TO sentinel_endpoint', current_database()) AS sql")).rows[0].sql)
    await client.query('GRANT USAGE ON SCHEMA public TO sentinel_endpoint')
    await client.query('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM sentinel_endpoint')
    await client.query('GRANT EXECUTE ON FUNCTION public.enroll_endpoint(text,uuid,text,text,text,text,text), public.authorize_endpoint(text), public.ingest_endpoint_processes(text,jsonb,integer), public.report_endpoint_health(text,text), public.raise_device_findings(text,jsonb) TO sentinel_endpoint')
    await client.query('COMMIT')
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error } finally { client.release() }
  process.stdout.write('Endpoint role is ready. It can call five functions and has no table access.\n')
} catch {
  process.stderr.write('Endpoint setup failed. Run db:migrate first, then check the administrator configuration.\n')
  process.exitCode = 1
} finally { await pool.end() }
