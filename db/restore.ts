import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { decryptArchiveFile, parseBackupKey, parseLoopbackAdminUrl } from './backup-format.js';
import { createAdminPool } from './admin-connection.js';
import { applyMigrations, listMigrationFiles } from './migration-runner.js';

const execFile = promisify(execFileCallback);

const EMPTY_DATABASE_SQL = `
SELECT CASE WHEN
  NOT EXISTS (
    SELECT 1 FROM pg_namespace
    WHERE nspname NOT IN ('pg_catalog','pg_toast','information_schema','public') AND nspname !~ '^pg_(toast_)?temp_[0-9]+$'
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f', 'i', 'I')
  )
  AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public')
  AND NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'c', 'r', 'm') AND t.typrelid = 0
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname <> 'plpgsql'
  )
  AND NOT EXISTS (SELECT 1 FROM pg_collation c JOIN pg_namespace n ON n.oid=c.collnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_operator o JOIN pg_namespace n ON n.oid=o.oprnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_opclass o JOIN pg_namespace n ON n.oid=o.opcnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_opfamily o JOIN pg_namespace n ON n.oid=o.opfnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_ts_config t JOIN pg_namespace n ON n.oid=t.cfgnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_ts_dict t JOIN pg_namespace n ON n.oid=t.dictnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_ts_parser t JOIN pg_namespace n ON n.oid=t.prsnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_ts_template t JOIN pg_namespace n ON n.oid=t.tmplnamespace WHERE n.nspname='public')
  AND NOT EXISTS (SELECT 1 FROM pg_foreign_server)
  AND NOT EXISTS (SELECT 1 FROM pg_largeobject_metadata)
THEN 'empty' ELSE 'not-empty' END;
`;

const REAPPLY_RUNTIME_GRANTS_SQL = `
DO $$
DECLARE
  runtime_oid oid;
  fn record;
  fn_name text;
BEGIN
  SELECT oid INTO runtime_oid FROM pg_roles WHERE rolname = 'sentinel_app';
  IF runtime_oid IS NULL THEN
    RAISE EXCEPTION 'restricted runtime role is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE oid = runtime_oid
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolinherit OR rolreplication)
  ) OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = runtime_oid) THEN
    RAISE EXCEPTION 'restricted runtime role has unsafe attributes or memberships';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relowner = runtime_oid
  ) OR EXISTS (
    SELECT 1 FROM pg_namespace n
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND n.nspowner = runtime_oid
  ) THEN
    RAISE EXCEPTION 'restricted runtime role owns application objects';
  END IF;
  IF EXISTS (
    SELECT expected.name
    FROM (VALUES ('workspaces'), ('events'), ('findings'), ('cases'), ('audit_entries'), ('case_activity')) AS expected(name)
    LEFT JOIN pg_class c ON c.relnamespace = 'public'::regnamespace AND c.relname = expected.name AND c.relkind IN ('r', 'p')
    WHERE c.oid IS NULL OR NOT c.relrowsecurity OR NOT c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'restored schema is missing expected forced row security';
  END IF;
  EXECUTE 'GRANT CONNECT ON DATABASE ' || quote_ident(current_database()) || ' TO sentinel_app';
  EXECUTE 'REVOKE CREATE ON SCHEMA public FROM PUBLIC';
  EXECUTE 'REVOKE CREATE ON SCHEMA public FROM sentinel_app';
  EXECUTE 'GRANT USAGE ON SCHEMA public TO sentinel_app';
  EXECUTE 'GRANT SELECT ON workspaces TO sentinel_app';
  EXECUTE 'GRANT SELECT, INSERT ON events, findings, audit_entries TO sentinel_app';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE ON cases TO sentinel_app';
  EXECUTE 'GRANT UPDATE (status) ON findings TO sentinel_app';
  IF to_regclass('public.case_activity') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.case_activity'::regclass AND relrowsecurity AND relforcerowsecurity) THEN
      RAISE EXCEPTION 'case activity requires forced row security';
    END IF;
    EXECUTE 'GRANT SELECT, INSERT ON case_activity TO sentinel_app';
  END IF;
  IF to_regclass('public.collector_credentials') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.collector_credentials'::regclass AND relrowsecurity AND relforcerowsecurity) THEN
      RAISE EXCEPTION 'collector credentials require forced row security';
    END IF;
    EXECUTE 'GRANT SELECT ON collector_credentials TO sentinel_app';
    EXECUTE 'GRANT UPDATE (window_start, request_count) ON collector_credentials TO sentinel_app';
    -- Restoring an old snapshot must not resurrect a credential revoked after that snapshot.
    EXECUTE 'UPDATE collector_credentials SET revoked_at=COALESCE(revoked_at,now())';
  END IF;
  IF to_regclass('public.endpoints') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.endpoints'::regclass,'public.endpoint_enrolments'::regclass,'public.endpoint_credentials'::regclass,'public.endpoint_processes'::regclass)
                AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
      RAISE EXCEPTION 'endpoint tables require forced row security';
    END IF;
    EXECUTE 'GRANT SELECT ON endpoints, endpoint_processes TO sentinel_app';
    -- As above: devices revoked, and codes used, after the snapshot must stay unusable. Devices enrol again.
    EXECUTE 'UPDATE endpoints SET status=''revoked'', revoked_at=COALESCE(revoked_at,now())';
    EXECUTE 'UPDATE endpoint_enrolments SET used_at=COALESCE(used_at,now())';
  END IF;
  IF to_regclass('public.uptime_monitors') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.uptime_monitors'::regclass,'public.uptime_days'::regclass,'public.uptime_outages'::regclass,'public.uptime_alerts'::regclass,'public.uptime_reads'::regclass,'public.uptime_email_days'::regclass)
                AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
      RAISE EXCEPTION 'uptime tables require forced row security';
    END IF;
    EXECUTE 'GRANT SELECT ON uptime_monitors, uptime_days, uptime_outages, uptime_alerts, uptime_reads TO sentinel_app';
  END IF;
  IF to_regclass('public.ai_settings') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.ai_settings'::regclass,'public.ai_requests'::regclass,'public.ai_days'::regclass) AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
      RAISE EXCEPTION 'AI tables require forced row security';
    END IF;
    EXECUTE 'GRANT SELECT ON ai_settings, ai_requests, ai_days TO sentinel_app';
    -- A workspace may have turned AI off after the snapshot. Its administrator can turn it on again.
    EXECUTE 'UPDATE ai_settings SET enabled=false, changed_at=now()';
  END IF;
  IF to_regclass('public.finding_alerts') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.finding_alerts'::regclass,'public.finding_alert_reads'::regclass,'public.finding_email_days'::regclass) AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
      RAISE EXCEPTION 'finding alert tables require forced row security';
    END IF;
    EXECUTE 'GRANT SELECT ON finding_alerts, finding_alert_reads TO sentinel_app';
  END IF;
  -- --no-acl drops every REVOKE ... FROM PUBLIC, so restored functions fall back to PUBLIC EXECUTE.
  FOR fn IN
    SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prosecdef AND n.nspname IN ('public', 'sentinel_identity')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn.signature);
  END LOOP;
  FOREACH fn_name IN ARRAY ARRAY['public.resolve_collector_workspace(text)', 'public.issue_collector_credential(uuid,text,text,integer,text)', 'public.revoke_collector_credential(uuid,text)', 'public.set_failed_sign_in_threshold(integer,text)', 'public.make_room_for_events(text,boolean,integer,bigint)', 'public.raise_storage_alert(text)', 'public.record_ingest(uuid,integer,integer,integer,bigint)', 'public.issue_endpoint_enrolment(uuid,text,text)', 'public.approve_endpoint(uuid,text)', 'public.revoke_endpoint(uuid,text)', 'public.add_uptime_monitor(uuid,text,text,text)', 'public.remove_uptime_monitor(uuid,text)', 'public.read_uptime_alerts(text,uuid)', 'public.claim_uptime_checks(integer)', 'public.record_uptime_check(uuid,uuid,uuid,text,integer,integer,text,timestamptz)', 'public.claim_uptime_emails(integer)', 'public.finish_uptime_email(uuid,uuid,integer)', 'public.raise_finding_alerts(uuid[])', 'public.set_finding_email_level(text,text)', 'public.read_finding_alerts(text,timestamptz)', 'public.claim_finding_emails(integer)', 'public.raise_connection_alerts()', 'public.finish_finding_email(uuid,uuid,integer)', 'public.claim_weekly_email()', 'public.weekly_email_summary(uuid,date)', 'public.finish_weekly_email(uuid,integer)', 'public.set_weekly_email(boolean,text)', 'public.set_ai_enabled(boolean,text)', 'public.claim_ai_request(uuid,text,text,uuid,text,text)', 'public.finish_ai_request(uuid,text,text,text,integer,integer,jsonb)'] LOOP
    IF to_regprocedure(fn_name) IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sentinel_app', to_regprocedure(fn_name));
    END IF;
  END LOOP;
  -- A database-level privilege, so the archive does not carry it. See migration 012.
  EXECUTE 'REVOKE TEMPORARY ON DATABASE ' || quote_ident(current_database()) || ' FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sentinel_endpoint') THEN
    EXECUTE 'GRANT CONNECT ON DATABASE ' || quote_ident(current_database()) || ' TO sentinel_endpoint';
    EXECUTE 'GRANT USAGE ON SCHEMA public TO sentinel_endpoint';
    FOREACH fn_name IN ARRAY ARRAY['public.enroll_endpoint(text,uuid,text,text,text,text,text)', 'public.authorize_endpoint(text)', 'public.ingest_endpoint_processes(text,jsonb,integer)', 'public.report_endpoint_health(text,text)'] LOOP
      IF to_regprocedure(fn_name) IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sentinel_endpoint', to_regprocedure(fn_name));
      END IF;
    END LOOP;
  END IF;
  IF to_regnamespace('sentinel_identity') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sentinel_identity_app') THEN
      FOREACH fn_name IN ARRAY ARRAY[
        'sentinel_identity.signup_invite_valid(text,text)', 'sentinel_identity.issue_signup_invite(text,uuid,text,text,text)',
        'sentinel_identity.reserve_signup_invite(text,text,text)', 'sentinel_identity.redeem_reserved_signup_invite(text,text)',
        'sentinel_identity.claim_open_signup(integer,text,text[])', 'sentinel_identity.claim_invited_signup(text)', 'sentinel_identity.pending_invitation(text)', 'sentinel_identity.remove_unconfirmed_invitee(text)', 'sentinel_identity.issue_signup_code(text,text)', 'sentinel_identity.confirm_signup_code(text,text,text)', 'sentinel_identity.preview_own_account_deletion(text,text,uuid)', 'sentinel_identity.delete_own_account(text,text,uuid,uuid[])', 'sentinel_identity.preview_invitation(text,text,text)', 'sentinel_identity.accept_invitation(text,text,text)', 'sentinel_identity.leave_workspace(text,text,uuid)',
        'sentinel_identity.claim_open_signup_slot(integer)', 'sentinel_identity.release_open_signup_slot()',
        'sentinel_identity.release_unconfirmed_open_signup(text)', 'sentinel_identity.open_signup_confirmation_allowed(text,text)',
        'sentinel_identity.claim_verification_send(text)', 'sentinel_identity.claim_password_reset_send(text)', 'sentinel_identity.claim_totp_code(text,text)', 'sentinel_identity.purge_identity_retention()', 'sentinel_identity.record_open_signup(text,text,text,text,text)',
        'sentinel_identity.provision_open_signup_workspace(text,text)', 'sentinel_identity.purge_expired_open_signups()',
        'sentinel_identity.claim_existing_account_notice(text)', 'sentinel_identity.record_auth_failure(text,text,text)',
        'sentinel_identity.workspace_auth_failure_origins(text,uuid,integer)',
        'sentinel_identity.submit_bug_report(text,uuid,text,text,text)', 'sentinel_identity.list_bug_reports(integer)', 'sentinel_identity.purge_dashboard_retention()',
        'sentinel_identity.list_workspace_invites(text,uuid)', 'sentinel_identity.cancel_workspace_invites(text,uuid,text)', 'sentinel_identity.set_workspace_member(text,uuid,text,text)'
      ] LOOP
        IF to_regprocedure(fn_name) IS NOT NULL THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sentinel_identity_app', to_regprocedure(fn_name));
        END IF;
      END LOOP;
    END IF;
    -- A snapshot must not bring back sign-ins or invitations that were revoked after it was taken.
    IF to_regclass('sentinel_identity.session') IS NOT NULL THEN
      EXECUTE 'DELETE FROM sentinel_identity.session';
    END IF;
    -- Reset and MFA challenge tokens in a recent snapshot may already have been used or revoked.
    IF to_regclass('sentinel_identity.verification') IS NOT NULL THEN
      EXECUTE 'DELETE FROM sentinel_identity.verification';
    END IF;
    IF to_regclass('sentinel_identity.signup_invites') IS NOT NULL THEN
      EXECUTE 'UPDATE sentinel_identity.signup_invites SET expires_at = GREATEST(now(), created_at + interval ''1 microsecond'') WHERE redeemed_at IS NULL AND expires_at > now()';
    END IF;
  END IF;
END
$$;
`;

const PUBLIC_DEFINER_EXECUTE_SQL = `
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
       LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
   WHERE p.prosecdef AND n.nspname IN ('public', 'sentinel_identity') AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
) THEN 'exposed' ELSE 'restricted' END;
`;

async function runTool(command: string, args: string[], env: NodeJS.ProcessEnv, maxBuffer = 1024 * 1024): Promise<string> {
  try {
    const { stdout } = await execFile(command, args, {
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10 * 60 * 1000,
      maxBuffer,
    });
    return stdout;
  } catch {
    throw new Error('PostgreSQL restore validation failed; check local database access, PostgreSQL tools, and the target database');
  }
}

async function assertRuntimeRoleIsReady(env: NodeJS.ProcessEnv): Promise<void> {
  const sql = `SELECT CASE WHEN EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname = 'sentinel_app' AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreatedb
      AND NOT r.rolcreaterole AND NOT r.rolbypassrls AND NOT r.rolinherit AND NOT r.rolreplication
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
  ) THEN 'ready' ELSE 'not-ready' END;`;
  const result = await runTool('psql', [
    '--no-password', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1', '--command', sql,
  ], env, 16 * 1024);
  if (result.trim() !== 'ready') {
    throw new Error('The target cluster must have the restricted sentinel_app runtime role prepared before restore');
  }
}

async function assertDatabaseIsEmpty(env: NodeJS.ProcessEnv): Promise<void> {
  const result = await runTool('psql', [
    '--no-password', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1', '--command', EMPTY_DATABASE_SQL,
  ], env, 16 * 1024);
  if (result.trim() !== 'empty') {
    throw new Error('Restore refused: target database contains user schemas or data');
  }
}

async function assertSupportedArchiveMigrations(archivePath: string, env: NodeJS.ProcessEnv): Promise<void> {
  const files = await listMigrationFiles();
  if (files.length === 0 || files[0] !== '001_initial_schema.sql') {
    throw new Error('Backup archive cannot be checked against the supported Sentinel migration baseline');
  }
  const toc = await runTool('pg_restore', ['--list', '--no-password', '--no-owner', '--no-acl', archivePath], env, 8 * 1024 * 1024);
  if (!/TABLE public schema_migrations\b/.test(toc) || !/TABLE DATA public schema_migrations\b/.test(toc)) {
    throw new Error('Backup archive is missing Sentinel migration history');
  }
  // pg_restore writes a SQL representation to stdout here; it parses but does not execute the archive's SQL.
  const historySql = await runTool('pg_restore', [
    '--no-password', '--no-owner', '--no-acl', '--data-only', '--table=schema_migrations', '--file=-', archivePath,
  ], env, 1024 * 1024);
  const copy = historySql.match(/COPY\s+public\.schema_migrations\s*\([^)]*\)\s+FROM\s+stdin;\r?\n([\s\S]*?)\r?\n\\\.\r?\n/i);
  if (!copy) throw new Error('Backup archive does not contain readable Sentinel migration history');
  const versions = new Set(copy[1].split(/\r?\n/).filter(Boolean).map((row) => row.split('\t', 1)[0]));
  const supported = new Set(files);
  if (!versions.has(files[0]) || [...versions].some((version) => !supported.has(version))) {
    throw new Error('Backup archive has an unsupported or newer Sentinel migration version');
  }
}

/** Authenticate a full archive before inspecting PostgreSQL or applying any restore command. */
export async function restoreDatabaseBackup(options: {
  connectionString: string;
  allowLocalInsecure: boolean;
  backupKey: Buffer;
  backupPath: string;
}): Promise<void> {
  const backupPath = resolve(options.backupPath);
  const backupStat = await stat(backupPath);
  if (!backupStat.isFile()) throw new Error('Encrypted backup file is invalid');
  const env = parseLoopbackAdminUrl(options.connectionString, options.allowLocalInsecure);
  if (options.backupKey.length !== 32) throw new Error('Backup encryption key is invalid');
  const tempDirectory = await mkdtemp(resolve(tmpdir(), 'veycord-restore-'));
  const archivePath = resolve(tempDirectory, 'authenticated.dump');
  try {
    await decryptArchiveFile(backupPath, archivePath, options.backupKey);
    // This reads archive metadata only, after GCM has authenticated every byte.
    await assertSupportedArchiveMigrations(archivePath, env);
    await assertRuntimeRoleIsReady(env);
    await assertDatabaseIsEmpty(env);
    await runTool('pg_restore', [
      '--no-password', '--no-owner', '--no-acl', '--exit-on-error', '--single-transaction', `--dbname=${env.PGDATABASE}`, archivePath,
    ], env, 1024 * 1024);
    const pool = createAdminPool(options.connectionString, options.allowLocalInsecure);
    try {
      await applyMigrations({ pool, requireBaseline: true });
    } catch {
      throw new Error('Backup schema migration failed after restore; quarantine the target database and do not resume service');
    } finally {
      await pool.end();
    }
    await runTool('psql', [
      '--no-password', '--quiet', '--set=ON_ERROR_STOP=1', '--command', REAPPLY_RUNTIME_GRANTS_SQL,
    ], env, 32 * 1024);
    const definerAccess = await runTool('psql', [
      '--no-password', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1', '--command', PUBLIC_DEFINER_EXECUTE_SQL,
    ], env, 16 * 1024);
    if (definerAccess.trim() !== 'restricted') {
      throw new Error('Backup restore left a privileged database function executable by every role; quarantine the target database and do not resume service');
    }
    // An archive carries no statistics. Without them the first deliveries can take seconds and be refused.
    await runTool('psql', ['--no-password', '--quiet', '--set=ON_ERROR_STOP=1', '--command', 'ANALYZE'], env, 1024 * 1024);
  } catch (error) {
    if (error instanceof Error && /^(Backup|Encrypted|Restore refused|The target cluster|PostgreSQL)/.test(error.message)) throw error;
    throw new Error('Could not restore the authenticated archive to the empty target database');
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

export async function runRestoreCli(args = process.argv.slice(2), env = process.env): Promise<void> {
  if (args.length !== 2 || args[0] !== '--confirm-empty-target') {
    throw new Error('Usage: restore.ts --confirm-empty-target <encrypted-backup-file>');
  }
  const backupPath = args[1];
  if (!backupPath || backupPath.startsWith('-')) throw new Error('An encrypted backup path is required');
  const connectionString = env.RESTORE_DATABASE_ADMIN_URL;
  if (!connectionString || connectionString.length > 4096) throw new Error('RESTORE_DATABASE_ADMIN_URL is missing or invalid');
  const key = parseBackupKey(env.SENTINEL_BACKUP_KEY);
  const allowLocalInsecure = env.RESTORE_DATABASE_ADMIN_ALLOW_LOCAL_INSECURE === 'true';
  if (env.RESTORE_DATABASE_ADMIN_ALLOW_LOCAL_INSECURE && env.RESTORE_DATABASE_ADMIN_ALLOW_LOCAL_INSECURE !== 'true' && env.RESTORE_DATABASE_ADMIN_ALLOW_LOCAL_INSECURE !== 'false') {
    throw new Error('RESTORE_DATABASE_ADMIN_ALLOW_LOCAL_INSECURE must be true or false');
  }
  await restoreDatabaseBackup({ connectionString, allowLocalInsecure, backupKey: key, backupPath });
  process.stdout.write('Authenticated database archive restored; restricted runtime grants were re-applied. Verify application access and expected records before treating recovery as complete.\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runRestoreCli().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'Database restore failed'}\n`);
    process.exitCode = 1;
  });
}
