-- A device that macOS blocks from recording still connects, so contact and records are tracked apart. Otherwise an
-- administrator reads silence as safety.
ALTER TABLE endpoints ADD COLUMN health_reason varchar(32) CHECK (health_reason IN ('full_disk_access','daily_limit'));
ALTER TABLE endpoints ADD COLUMN health_reported_at timestamptz;
ALTER TABLE endpoints ADD CONSTRAINT endpoints_health_check CHECK ((health_reason IS NULL) = (health_reported_at IS NULL));

-- As in 012, and it now records contact, including from a device that is still waiting for approval.
CREATE OR REPLACE FUNCTION public.authorize_endpoint(p_token_hash text) RETURNS TABLE(device_status text, allowed boolean, retry_after integer, workspace_key uuid)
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
  -- Refused requests do not write here, so a device over its allowance cannot add load.
  IF v_count <= 30 THEN
    UPDATE public.endpoints d SET last_seen_at = v_now WHERE d.workspace_id = v_workspace AND d.id = v_endpoint AND d.status <> 'revoked';
  END IF;
  RETURN QUERY SELECT d.status::text, v_count <= 30,
    GREATEST(1, ceil(extract(epoch FROM date_trunc('minute', v_now) + interval '1 minute' - v_now))::integer), v_workspace
    FROM public.endpoints d WHERE d.workspace_id = v_workspace AND d.id = v_endpoint;
END
$$;

-- As in 012, with a per-device share of the daily storage, and a reason kept when a limit discards records.
CREATE OR REPLACE FUNCTION public.ingest_endpoint_processes(p_token_hash text, p_rows jsonb, p_dropped integer)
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
  -- One device may use half of that, so a noisy or hostile one cannot silence every other device until midnight.
  SELECT GREATEST(0, LEAST(v_room_bytes, LEAST(w.max_event_bytes / 5, 209715200) / 2 - v_used_bytes))::bigint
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
  UPDATE public.endpoints d SET last_seen_at = clock_timestamp(), dropped_events = d.dropped_events + dropped,
    health_reason = CASE WHEN v_fresh > v_accepted THEN 'daily_limit' ELSE d.health_reason END,
    health_reported_at = CASE WHEN v_fresh > v_accepted THEN clock_timestamp() ELSE d.health_reported_at END
   WHERE d.workspace_id = v_workspace AND d.id = v_endpoint;
  -- Bounded clean-up on the write path keeps storage capped even if the scheduled retention job is never set up.
  DELETE FROM public.endpoint_processes p WHERE p.workspace_id = v_workspace AND p.id IN (
    SELECT o.id FROM public.endpoint_processes o WHERE o.workspace_id = v_workspace AND o.received_at < clock_timestamp() - interval '14 days'
     ORDER BY o.received_at LIMIT 2000);
  RETURN NEXT;
END
$$;

-- Stores one known reason, never the device's own text. The device comes only from the credential.
CREATE FUNCTION public.report_endpoint_health(p_token_hash text, p_reason text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  UPDATE public.endpoints d SET health_reason = p_reason, health_reported_at = clock_timestamp()
    FROM public.endpoint_credentials c
   WHERE c.token_hash = p_token_hash AND p_reason = 'full_disk_access' AND d.workspace_id = c.workspace_id AND d.id = c.endpoint_id AND d.status = 'active'
$$;
REVOKE ALL ON FUNCTION public.report_endpoint_health(text,text) FROM PUBLIC;
-- An installation that already runs the receiver would otherwise fail until its role setup was repeated.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sentinel_endpoint') THEN
    GRANT EXECUTE ON FUNCTION public.report_endpoint_health(text,text) TO sentinel_endpoint;
  END IF;
END $$;
