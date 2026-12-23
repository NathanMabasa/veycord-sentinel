-- Endpoint collection. Devices reach these tables only through three functions granted to the separate
-- sentinel_endpoint role (db/endpoint-setup.ts), which holds no table privilege at all.
CREATE TABLE endpoints (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  host_name varchar(255) NOT NULL CHECK (char_length(host_name) >= 1),
  platform varchar(16) NOT NULL CHECK (platform IN ('macos','windows','linux')),
  os_version varchar(120) NOT NULL DEFAULT '',
  agent_version varchar(40) NOT NULL DEFAULT '',
  status varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  dropped_events bigint NOT NULL DEFAULT 0 CHECK (dropped_events >= 0),
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX endpoints_workspace_enrolled_idx ON endpoints (workspace_id, enrolled_at DESC, id);

CREATE TABLE endpoint_enrolments (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  code_hash char(64) NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  used_at timestamptz
);
CREATE INDEX endpoint_enrolments_workspace_idx ON endpoint_enrolments (workspace_id, expires_at);

-- Kept apart from endpoints so the web application can read devices without being able to read any hash.
CREATE TABLE endpoint_credentials (
  endpoint_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  window_start timestamptz,
  request_count integer NOT NULL DEFAULT 0,
  usage_day date,
  usage_events integer NOT NULL DEFAULT 0,
  usage_bytes bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, endpoint_id),
  FOREIGN KEY (workspace_id, endpoint_id) REFERENCES endpoints(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE endpoint_processes (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  endpoint_id uuid NOT NULL,
  event_hash char(64) NOT NULL CHECK (event_hash ~ '^[a-f0-9]{64}$'),
  started_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  pid bigint NOT NULL CHECK (pid >= 0),
  parent_pid bigint CHECK (parent_pid >= 0),
  path varchar(1024) NOT NULL,
  command_line varchar(4096) NOT NULL DEFAULT '',
  redacted boolean NOT NULL DEFAULT false,
  user_name varchar(255),
  signing_id varchar(255),
  code_directory_hash varchar(128),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, endpoint_id, event_hash),
  FOREIGN KEY (workspace_id, endpoint_id) REFERENCES endpoints(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX endpoint_processes_timeline_idx ON endpoint_processes (workspace_id, endpoint_id, started_at DESC, id DESC);
CREATE INDEX endpoint_processes_retention_idx ON endpoint_processes (workspace_id, received_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['endpoints','endpoint_enrolments','endpoint_credentials','endpoint_processes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %I USING (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid)', t);
  END LOOP;
END
$$;
GRANT SELECT ON endpoints, endpoint_processes TO sentinel_app;

ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_actor_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_actor_check
  CHECK (actor IN ('operator-service','maintenance','user','collector','endpoint'));
ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_action_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_action_check
  CHECK (action IN ('events.ingested','case.created','case.updated','case.reported','retention.applied','limits.updated','collector.issued','collector.revoked','finding.triaged','endpoint.code_issued','endpoint.enrolled','endpoint.approved','endpoint.revoked'));

-- PostgreSQL looks in a session's temporary schema first unless it is listed last, so a login that can create temporary
-- types could run its own code as a function's owner. Every function below lists pg_temp last; taking the privilege away
-- also covers the definer functions that came before this migration. No runtime role uses temporary tables.
DO $$ BEGIN EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database()); END $$;

-- Device functions -------------------------------------------------------------------------------------------

CREATE FUNCTION public.enroll_endpoint(
  p_code_hash text, p_endpoint_id uuid, p_token_hash text, p_host_name text, p_platform text, p_os_version text, p_agent_version text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid;
  v_maximum integer;
BEGIN
  SELECT e.workspace_id INTO v_workspace FROM public.endpoint_enrolments e
   WHERE e.code_hash = p_code_hash AND e.used_at IS NULL AND e.expires_at > clock_timestamp();
  IF v_workspace IS NULL THEN RETURN false; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.max_audit_entries INTO v_maximum FROM public.workspaces w WHERE w.id = v_workspace FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum
     OR (SELECT count(*) FROM public.endpoints d WHERE d.workspace_id = v_workspace AND d.status <> 'revoked') >= 500 THEN
    RETURN false;
  END IF;
  -- Rechecked under the lock: two devices racing with one code must not both enrol.
  UPDATE public.endpoint_enrolments SET used_at = clock_timestamp()
   WHERE code_hash = p_code_hash AND used_at IS NULL AND expires_at > clock_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.endpoints (id, workspace_id, host_name, platform, os_version, agent_version)
  VALUES (p_endpoint_id, v_workspace, p_host_name, p_platform, p_os_version, p_agent_version);
  INSERT INTO public.endpoint_credentials (endpoint_id, workspace_id, token_hash)
  VALUES (p_endpoint_id, v_workspace, p_token_hash);
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'endpoint.enrolled', 'endpoint', p_endpoint_id, jsonb_build_object('platform', p_platform));
  RETURN true;
END
$$;

-- Counts one request and says whether this device may send. No row means the key is unknown.
CREATE FUNCTION public.authorize_endpoint(p_token_hash text) RETURNS TABLE(device_status text, allowed boolean, retry_after integer, workspace_key uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_workspace uuid;
  v_endpoint uuid;
  v_count integer;
BEGIN
  UPDATE public.endpoint_credentials c SET
    request_count = CASE WHEN c.window_start = date_trunc('minute', v_now) THEN LEAST(c.request_count + 1, 31) ELSE 1 END,
    window_start = date_trunc('minute', v_now)
   WHERE c.token_hash = p_token_hash
  RETURNING c.workspace_id, c.endpoint_id, c.request_count INTO v_workspace, v_endpoint, v_count;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT d.status::text, v_count <= 30,
    GREATEST(1, ceil(extract(epoch FROM date_trunc('minute', v_now) + interval '1 minute' - v_now))::integer), v_workspace
    FROM public.endpoints d WHERE d.workspace_id = v_workspace AND d.id = v_endpoint;
END
$$;

-- Workspace and device come only from the credential. Rows that are too old, over a daily limit or beyond the batch
-- size are counted as dropped rather than refused, because a refused batch would be retried by the device forever.
-- Rows older than 7 days are refused and stored rows live 14, so a deleted row can never be replayed.
CREATE FUNCTION public.ingest_endpoint_processes(p_token_hash text, p_rows jsonb, p_dropped integer)
RETURNS TABLE(accepted integer, duplicates integer, dropped integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid;
  v_endpoint uuid;
  v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_used integer;
  v_room integer;
  v_used_bytes bigint;
  v_room_bytes bigint;
  v_stored_bytes bigint;
  v_total integer;
  v_timely integer;
  v_fresh integer;
  v_accepted integer;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' OR p_dropped IS NULL OR p_dropped NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'invalid batch'; END IF;
  v_total := jsonb_array_length(p_rows);
  IF v_total > 1024 THEN RAISE EXCEPTION 'invalid batch'; END IF;

  SELECT c.workspace_id, c.endpoint_id, CASE WHEN c.usage_day = v_today THEN c.usage_events ELSE 0 END,
         CASE WHEN c.usage_day = v_today THEN c.usage_bytes ELSE 0 END
    INTO v_workspace, v_endpoint, v_used, v_used_bytes
    FROM public.endpoint_credentials c WHERE c.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.endpoints d WHERE d.workspace_id = v_workspace AND d.id = v_endpoint AND d.status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- The workspace figure is read without a workspace lock, so parallel devices can pass it by a few batches.
  v_room := GREATEST(0, LEAST(20000 - v_used, 250000 - (
    SELECT COALESCE(sum(c.usage_events), 0) FROM public.endpoint_credentials c WHERE c.workspace_id = v_workspace AND c.usage_day = v_today)::integer));
  -- Rows alone do not cap storage. A day of activity may use a fifth of the workspace's event storage, so small
  -- (self-service) workspaces get a small share, and 14 days can never pass about three times that storage.
  SELECT GREATEST(0, LEAST(w.max_event_bytes / 5, 209715200) - (
      SELECT COALESCE(sum(c.usage_bytes), 0) FROM public.endpoint_credentials c WHERE c.workspace_id = v_workspace AND c.usage_day = v_today))::bigint
    INTO v_room_bytes FROM public.workspaces w WHERE w.id = v_workspace;

  WITH input AS (
    SELECT r.*, i.position FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS i(item, position)
     CROSS JOIN LATERAL jsonb_to_record(i.item) AS r(
       event_hash text, started_at timestamptz, pid bigint, parent_pid bigint, path text, command_line text,
       redacted boolean, user_name text, signing_id text, code_directory_hash text)
  ), timely AS (
    SELECT * FROM input WHERE started_at BETWEEN clock_timestamp() - interval '7 days' AND clock_timestamp() + interval '5 minutes'
  ), fresh AS (
    SELECT DISTINCT ON (t.event_hash) t.* FROM timely t WHERE NOT EXISTS (
      SELECT 1 FROM public.endpoint_processes p WHERE p.workspace_id = v_workspace AND p.endpoint_id = v_endpoint AND p.event_hash = t.event_hash)
     ORDER BY t.event_hash, t.position
  ), sized AS (
    SELECT f.*, sum(400 + octet_length(f.path) + octet_length(f.command_line) + COALESCE(octet_length(f.user_name), 0) + COALESCE(octet_length(f.signing_id), 0)) OVER (ORDER BY f.position) AS running_bytes
      FROM fresh f
  ), eligible AS (
    SELECT * FROM sized WHERE running_bytes <= v_room_bytes ORDER BY position LIMIT v_room
  ), inserted AS (
    INSERT INTO public.endpoint_processes (id, workspace_id, endpoint_id, event_hash, started_at, pid, parent_pid, path, command_line, redacted, user_name, signing_id, code_directory_hash)
    SELECT gen_random_uuid(), v_workspace, v_endpoint, e.event_hash, e.started_at, e.pid, e.parent_pid, e.path, e.command_line, e.redacted, e.user_name, e.signing_id, e.code_directory_hash
      FROM eligible e
    ON CONFLICT (workspace_id, endpoint_id, event_hash) DO NOTHING
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM timely), (SELECT count(*) FROM fresh), (SELECT count(*) FROM inserted),
         (SELECT COALESCE(max(running_bytes), 0) FROM eligible) INTO v_timely, v_fresh, v_accepted, v_stored_bytes;

  accepted := v_accepted;
  duplicates := v_timely - v_fresh;
  dropped := p_dropped + (v_total - v_timely) + (v_fresh - v_accepted);
  UPDATE public.endpoint_credentials c SET usage_day = v_today, usage_events = v_used + v_accepted, usage_bytes = v_used_bytes + v_stored_bytes WHERE c.token_hash = p_token_hash;
  UPDATE public.endpoints d SET last_seen_at = clock_timestamp(), dropped_events = d.dropped_events + dropped
   WHERE d.workspace_id = v_workspace AND d.id = v_endpoint;
  -- Bounded clean-up on the write path keeps storage capped even if the scheduled retention job is never set up.
  DELETE FROM public.endpoint_processes p WHERE p.workspace_id = v_workspace AND p.id IN (
    SELECT o.id FROM public.endpoint_processes o WHERE o.workspace_id = v_workspace AND o.received_at < clock_timestamp() - interval '14 days'
     ORDER BY o.received_at LIMIT 2000);
  RETURN NEXT;
END
$$;

-- Administrator functions ------------------------------------------------------------------------------------

CREATE FUNCTION public.endpoint_admin_workspace(p_actor text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, sentinel_identity, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
BEGIN
  IF v_workspace IS NULL OR p_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM sentinel_identity.memberships m
     WHERE m.workspace_id = v_workspace AND m.user_id = p_actor AND m.active = true AND m.role = 'admin'
  ) THEN RETURN NULL; END IF;
  RETURN v_workspace;
END
$$;

CREATE FUNCTION public.issue_endpoint_enrolment(p_id uuid, p_code_hash text, p_actor text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
  v_maximum integer;
  v_expires timestamptz;
BEGIN
  IF v_workspace IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.max_audit_entries INTO v_maximum FROM public.workspaces w WHERE w.id = v_workspace FOR NO KEY UPDATE;
  DELETE FROM public.endpoint_enrolments e WHERE e.workspace_id = v_workspace AND e.expires_at < clock_timestamp() - interval '1 day';
  IF (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum
     OR (SELECT count(*) FROM public.endpoint_enrolments e WHERE e.workspace_id = v_workspace AND e.used_at IS NULL AND e.expires_at > clock_timestamp()) >= 50 THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.endpoint_enrolments (id, workspace_id, code_hash, expires_at)
  VALUES (p_id, v_workspace, p_code_hash, clock_timestamp() + interval '1 hour') RETURNING expires_at INTO v_expires;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'endpoint.code_issued', 'user', p_id, jsonb_build_object('actorId', p_actor));
  RETURN v_expires;
END
$$;

CREATE FUNCTION public.approve_endpoint(p_id uuid, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
  v_maximum integer;
BEGIN
  IF v_workspace IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.max_audit_entries INTO v_maximum FROM public.workspaces w WHERE w.id = v_workspace FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum THEN RETURN false; END IF;
  UPDATE public.endpoints SET status = 'active', approved_at = clock_timestamp()
   WHERE workspace_id = v_workspace AND id = p_id AND status = 'pending';
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'endpoint.approved', 'user', p_id, jsonb_build_object('actorId', p_actor));
  RETURN true;
END
$$;

-- Works even when the audit quota is full. Each device can be revoked once and needed an audit entry to enrol, so
-- the overshoot is bounded by the number of devices. It takes no workspace lock, so maintenance cannot delay it.
CREATE FUNCTION public.revoke_endpoint(p_id uuid, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
BEGIN
  IF v_workspace IS NULL THEN RETURN false; END IF;
  UPDATE public.endpoints SET status = 'revoked', revoked_at = clock_timestamp()
   WHERE workspace_id = v_workspace AND id = p_id AND status <> 'revoked';
  IF NOT FOUND THEN
    RETURN EXISTS (SELECT 1 FROM public.endpoints WHERE workspace_id = v_workspace AND id = p_id);
  END IF;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'endpoint.revoked', 'user', p_id, jsonb_build_object('actorId', p_actor));
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.enroll_endpoint(text,uuid,text,text,text,text,text), public.authorize_endpoint(text), public.ingest_endpoint_processes(text,jsonb,integer), public.endpoint_admin_workspace(text), public.issue_endpoint_enrolment(uuid,text,text), public.approve_endpoint(uuid,text), public.revoke_endpoint(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_endpoint_enrolment(uuid,text,text), public.approve_endpoint(uuid,text), public.revoke_endpoint(uuid,text) TO sentinel_app;
