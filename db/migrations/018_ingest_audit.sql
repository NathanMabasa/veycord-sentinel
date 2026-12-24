-- One audit row per request let a single app, or anyone holding its key, fill the workspace's log within days. A full
-- log then refused events from every app. Each key now has one row an hour that carries the totals, and receiving
-- events no longer depends on room in the log. The nightly clean-up removes these rows with the events they describe.
CREATE FUNCTION public.record_ingest(p_collector uuid, p_accepted integer, p_duplicates integer, p_findings integer, p_bytes bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
BEGIN
  IF v_workspace IS NULL OR p_accepted IS NULL OR p_accepted NOT BETWEEN 1 AND 1000 OR p_duplicates IS NULL OR p_duplicates NOT BETWEEN 0 AND 1000
     OR p_findings IS NULL OR p_findings NOT BETWEEN 0 AND 100000 OR p_bytes IS NULL OR p_bytes NOT BETWEEN 0 AND 100000000
     OR NOT EXISTS (SELECT 1 FROM public.collector_credentials c WHERE c.workspace_id = v_workspace AND c.id = p_collector) THEN RETURN false; END IF;
  -- Counts only ever go up, and only in this hour's row, so the runtime login still cannot rewrite the log.
  UPDATE public.audit_entries a SET details = a.details || jsonb_build_object(
      'requests', (a.details->>'requests')::bigint + 1, 'accepted', (a.details->>'accepted')::bigint + p_accepted,
      'duplicates', (a.details->>'duplicates')::bigint + p_duplicates, 'findings', (a.details->>'findings')::bigint + p_findings,
      'bytes', (a.details->>'bytes')::bigint + p_bytes)
   WHERE a.workspace_id = v_workspace AND a.id = (
     SELECT r.id FROM public.audit_entries r
      WHERE r.workspace_id = v_workspace AND r.occurred_at >= date_trunc('hour', now()) AND r.action = 'events.ingested' AND r.resource_id = p_collector AND r.details ? 'requests'
      ORDER BY r.occurred_at DESC LIMIT 1);
  IF NOT FOUND THEN
    INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
    VALUES (gen_random_uuid(), v_workspace, 'events.ingested', 'collector', p_collector, jsonb_build_object(
      'collectorId', p_collector, 'requests', 1, 'accepted', p_accepted, 'duplicates', p_duplicates, 'findings', p_findings, 'bytes', p_bytes));
  END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.record_ingest(uuid,integer,integer,integer,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ingest(uuid,integer,integer,integer,bigint) TO sentinel_app;

-- Takes one waiting website from every workspace before a second one from any, so slow websites in some workspaces
-- cannot hold up everyone else's outage alerts. Same signature as 014, so existing grants carry over.
CREATE OR REPLACE FUNCTION public.claim_uptime_checks(p_limit integer) RETURNS TABLE(workspace_key uuid, monitor_id uuid, check_url text, check_lease uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, sentinel_identity, pg_temp
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.uptime_monitors m SET lease = gen_random_uuid(), lease_until = clock_timestamp() + interval '1 minute'
   WHERE (m.workspace_id, m.id) IN (
     SELECT d.workspace_id, d.id FROM public.uptime_monitors d
       JOIN (SELECT w.workspace_id, w.id, row_number() OVER (PARTITION BY w.workspace_id ORDER BY w.next_check_at) AS turn
               FROM public.uptime_monitors w
              WHERE w.next_check_at <= clock_timestamp() AND (w.lease_until IS NULL OR w.lease_until < clock_timestamp())) q
         ON q.workspace_id = d.workspace_id AND q.id = d.id
      WHERE d.next_check_at <= clock_timestamp() AND (d.lease_until IS NULL OR d.lease_until < clock_timestamp())
        AND EXISTS (SELECT 1 FROM sentinel_identity.memberships s WHERE s.workspace_id = d.workspace_id AND s.active = true)
      ORDER BY q.turn, d.next_check_at LIMIT LEAST(GREATEST(p_limit, 1), 50) FOR UPDATE OF d SKIP LOCKED)
  RETURNING m.workspace_id, m.id, m.url::text, m.lease;
END
$$;

-- Stopping a stolen key must always work. The old check refused it once a full log had grown by 32 rows, which delivery
-- and clean-up rows can now cause. A key is revoked once and a workspace has at most 32, so this stays bounded.
CREATE OR REPLACE FUNCTION public.revoke_collector_credential(p_id uuid, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, sentinel_identity
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_changed integer;
BEGIN
  IF v_workspace IS NULL OR p_id IS NULL OR p_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM sentinel_identity.memberships m
        WHERE m.workspace_id = v_workspace AND m.user_id = p_actor
          AND m.active = true AND m.role = 'admin'
     ) THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  PERFORM 1 FROM public.workspaces w WHERE w.id = v_workspace FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.collector_credentials SET revoked_at = statement_timestamp()
   WHERE workspace_id = v_workspace AND id = p_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed = 0 THEN
    RETURN EXISTS (SELECT 1 FROM public.collector_credentials WHERE workspace_id = v_workspace AND id = p_id);
  END IF;

  INSERT INTO public.audit_entries (id,workspace_id,action,actor,resource_id,details)
  VALUES (gen_random_uuid(),v_workspace,'collector.revoked','user',p_id,jsonb_build_object('actorId',p_actor));
  RETURN true;
END
$$;
