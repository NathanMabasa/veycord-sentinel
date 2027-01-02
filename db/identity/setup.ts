import { IDENTITY_SCHEMA_VERSION } from '../../server/identity/schema-version.js'
import { readFile } from 'node:fs/promises'
import { createAdminPool, requiredEnv, localInsecureFromEnv } from '../admin-connection.js'

const password=requiredEnv('SENTINEL_AUTH_RUNTIME_PASSWORD')
if(!/^[A-Za-z0-9_-]{43,128}$/.test(password))throw new Error('Identity runtime password must be a separately generated base64url secret')
const url=new URL(requiredEnv('DATABASE_ADMIN_URL'));url.searchParams.set('options','-c search_path=sentinel_identity')
const pool=createAdminPool(url.toString(),localInsecureFromEnv('DATABASE_ADMIN_ALLOW_LOCAL_INSECURE'))
try {
  const client=await pool.connect()
  try {
    await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(728240036)')
    const existing=(await client.query("SELECT 1 FROM pg_roles WHERE rolname='sentinel_identity_app'")).rowCount
    const formatted=(await client.query<{sql:string}>('SELECT format($1::text,$2::text) AS sql',[(existing?'ALTER':'CREATE')+' ROLE sentinel_identity_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD %L',password])).rows[0].sql
    await client.query(formatted)
    await client.query('CREATE SCHEMA IF NOT EXISTS sentinel_identity')
    await client.query('REVOKE ALL ON SCHEMA sentinel_identity FROM PUBLIC')
    await client.query('CREATE TABLE IF NOT EXISTS sentinel_identity.schema_version (version integer PRIMARY KEY)')
    const applied = (await client.query<{version:number}>('SELECT version FROM sentinel_identity.schema_version ORDER BY version')).rows.map(row=>row.version)
    if (applied.some((version,index)=>version!==index+1) || applied.length>IDENTITY_SCHEMA_VERSION) throw new Error('Unsupported identity schema version')
    const migrations = ['001_schema.sql', '002_workspace_budgets.sql', '003_telemetry_user_lookup.sql', '004_signup_invites.sql', '005_email_verification.sql', '006_verify_existing_members.sql', '007_request_budget_cleanup_index.sql', '008_open_signup.sql', '009_password_reset.sql', '010_retention_and_replay.sql', '011_attack_origins_and_bug_reports.sql', '012_invited_confirmation.sql', '013_team_management.sql', '014_signup_fairness.sql', '015_signup_codes.sql', '016_account_deletion.sql', '017_join_with_existing_account.sql', '018_leave_workspace.sql']
    for (let index=applied.length;index<IDENTITY_SCHEMA_VERSION;index++) {
      await client.query(await readFile(new URL(migrations[index],import.meta.url),'utf8'))
      await client.query('INSERT INTO sentinel_identity.schema_version VALUES ($1)',[index+1])
    }
    await client.query('GRANT USAGE ON SCHEMA sentinel_identity TO sentinel_identity_app')
    await client.query('GRANT SELECT,INSERT,UPDATE,DELETE ON sentinel_identity."user",sentinel_identity.session,sentinel_identity.account,sentinel_identity.verification,sentinel_identity."twoFactor",sentinel_identity."rateLimit",sentinel_identity.request_budget,sentinel_identity.password_failures TO sentinel_identity_app')
    await client.query('GRANT SELECT,INSERT,UPDATE ON sentinel_identity.workspace_budget TO sentinel_identity_app')
    await client.query('GRANT SELECT ON sentinel_identity.memberships,sentinel_identity.schema_version TO sentinel_identity_app')
    await client.query('GRANT SELECT ON sentinel_identity.workspace_directory TO sentinel_identity_app')
    await client.query('GRANT EXECUTE ON FUNCTION sentinel_identity.signup_invite_valid(text,text), sentinel_identity.issue_signup_invite(text,uuid,text,text,text), sentinel_identity.reserve_signup_invite(text,text,text), sentinel_identity.redeem_reserved_signup_invite(text,text) TO sentinel_identity_app')
    await client.query('GRANT EXECUTE ON FUNCTION sentinel_identity.claim_open_signup_slot(integer), sentinel_identity.release_open_signup_slot(), sentinel_identity.release_unconfirmed_open_signup(text), sentinel_identity.open_signup_confirmation_allowed(text,text), sentinel_identity.claim_verification_send(text), sentinel_identity.claim_password_reset_send(text), sentinel_identity.record_open_signup(text,text,text,text,text), sentinel_identity.provision_open_signup_workspace(text,text), sentinel_identity.purge_expired_open_signups(), sentinel_identity.claim_existing_account_notice(text) TO sentinel_identity_app')
    await client.query('GRANT EXECUTE ON FUNCTION sentinel_identity.list_workspace_invites(text,uuid), sentinel_identity.cancel_workspace_invites(text,uuid,text), sentinel_identity.set_workspace_member(text,uuid,text,text), sentinel_identity.claim_open_signup(integer,text,text[]), sentinel_identity.claim_invited_signup(text), sentinel_identity.pending_invitation(text), sentinel_identity.remove_unconfirmed_invitee(text), sentinel_identity.issue_signup_code(text,text), sentinel_identity.confirm_signup_code(text,text,text), sentinel_identity.preview_own_account_deletion(text,text,uuid), sentinel_identity.delete_own_account(text,text,uuid,uuid[]), sentinel_identity.preview_invitation(text,text,text), sentinel_identity.accept_invitation(text,text,text), sentinel_identity.leave_workspace(text,text,uuid) TO sentinel_identity_app')
    await client.query('GRANT SELECT ON sentinel_identity.memberships TO sentinel_app')
    await client.query('GRANT SELECT (id,name) ON sentinel_identity."user" TO sentinel_app')
    await client.query('GRANT INSERT ON sentinel_identity.security_audit TO sentinel_identity_app')
    await client.query('COMMIT')
    process.stdout.write('Identity schema and separate restricted runtime role are ready. No accounts were created.\n')
  } catch {await client.query('ROLLBACK');throw new Error('Identity setup failed; private database details suppressed')} finally {client.release()}
} catch {process.stderr.write('Identity setup failed. Verify the administrator configuration and reviewed SQL.\n');process.exitCode=1} finally {await pool.end()}
