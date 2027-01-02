-- A summary for administrators on Monday morning: what was found, which apps stopped, and how full the workspace is. It
-- also comes after a calm week, because that shows that Veycord still receives something.
-- The columns are on the workspace, so they go with it when it is deleted.
ALTER TABLE workspaces
  ADD COLUMN weekly_email boolean NOT NULL DEFAULT true,
  -- The Monday of the last summary that was started, how often it was tried, and when it may be tried again. Nothing
  -- in the last one means that this summary is finished.
  ADD COLUMN weekly_email_week date,
  ADD COLUMN weekly_email_tries smallint NOT NULL DEFAULT 0,
  ADD COLUMN weekly_email_next timestamptz;

-- Hands out one summary that is due, never an email address or event text. Due from Monday 07:00 in South Africa for 24
-- hours, so a server that was off does not send old news later in the week. Only for a workspace with an app that was
-- connected before then and was in contact within 30 days: an unused workspace has nothing to tell.
-- The moment is an argument for the tests. The application can only call the function below, which uses the clock.
CREATE FUNCTION public.claim_weekly_email_at(p_now timestamptz) RETURNS TABLE(
  workspace_key uuid, week date, kept bigint, high integer, medium integer, low integer, unresolved integer, most jsonb, stopped jsonb, fullness float8)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_shifted timestamp := (p_now AT TIME ZONE 'Africa/Johannesburg') - interval '7 hours';
  v_week date := date_trunc('week', v_shifted)::date;
  v_until timestamptz := (v_week + time '07:00') AT TIME ZONE 'Africa/Johannesburg';
  v_from timestamptz := v_until - interval '7 days';
  v_workspace uuid;
BEGIN
  IF v_shifted::date <> v_week THEN RETURN; END IF;
  SELECT w.id INTO v_workspace FROM public.workspaces w
   WHERE w.weekly_email
     AND (w.weekly_email_week IS DISTINCT FROM v_week OR (w.weekly_email_next <= p_now AND w.weekly_email_tries < 3))
     AND EXISTS (SELECT 1 FROM public.collector_credentials c WHERE c.workspace_id = w.id AND c.created_at < v_until AND c.window_start > v_until - interval '30 days')
   ORDER BY w.id LIMIT 1 FOR NO KEY UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.workspaces w SET weekly_email_tries = CASE WHEN w.weekly_email_week = v_week THEN w.weekly_email_tries + 1 ELSE 1 END,
         weekly_email_week = v_week, weekly_email_next = p_now + interval '5 minutes'
   WHERE w.id = v_workspace;
  RETURN QUERY
    WITH found AS (
      SELECT f.name, f.severity, f.status, e.source FROM public.findings f JOIN public.events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
       WHERE f.workspace_id = v_workspace AND f.created_at >= v_from AND f.created_at < v_until
    ), apps AS (
      -- An app whose keys were all cancelled was switched off on purpose.
      SELECT c.source, max(c.window_start) AS contact FROM public.collector_credentials c WHERE c.workspace_id = v_workspace
       GROUP BY c.source HAVING bool_or(c.revoked_at IS NULL) AND max(c.window_start) > v_until - interval '30 days'
    )
    SELECT v_workspace, v_week,
      (SELECT count(*) FROM public.events e WHERE e.workspace_id = v_workspace AND e.received_at >= v_from AND e.received_at < v_until),
      (SELECT count(*)::integer FROM found WHERE severity = 'high'),
      (SELECT count(*)::integer FROM found WHERE severity = 'medium'),
      (SELECT count(*)::integer FROM found WHERE severity = 'low'),
      (SELECT count(*)::integer FROM found WHERE status <> 'resolved'),
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', m.name, 'source', m.source, 'count', m.times) ORDER BY m.times DESC, m.name, m.source), '[]')
         FROM (SELECT x.name, x.source, count(*) AS times FROM found x GROUP BY x.name, x.source ORDER BY times DESC, x.name, x.source LIMIT 3) m),
      -- Told about under the bell already, and still silent: nothing came in since the moment that alert is about.
      (SELECT COALESCE(jsonb_agg(a.source ORDER BY a.source), '[]') FROM apps a WHERE EXISTS (
         SELECT 1 FROM public.finding_alerts s WHERE s.workspace_id = v_workspace AND s.source = a.source
            AND s.rule_id IN ('VC-APP-QUIET','VC-KEY-ENDED') AND s.first_seen_at >= a.contact)),
      (SELECT GREATEST((SELECT count(*) FROM public.events e WHERE e.workspace_id = v_workspace)::float8 / w.max_events,
                       (SELECT COALESCE(sum(e.quota_bytes), 0) FROM public.events e WHERE e.workspace_id = v_workspace)::float8 / w.max_event_bytes)
         FROM public.workspaces w WHERE w.id = v_workspace);
END
$$;

CREATE FUNCTION public.claim_weekly_email() RETURNS TABLE(
  workspace_key uuid, week date, kept bigint, high integer, medium integer, low integer, unresolved integer, most jsonb, stopped jsonb, fullness float8)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT * FROM public.claim_weekly_email_at(clock_timestamp()) $$;

CREATE FUNCTION public.finish_weekly_email(p_workspace uuid, p_sent integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  UPDATE public.workspaces w SET weekly_email_next = CASE WHEN p_sent > 0 OR w.weekly_email_tries >= 3 THEN NULL ELSE clock_timestamp() + interval '10 minutes' END
   WHERE w.id = p_workspace AND w.weekly_email_next IS NOT NULL
$$;

CREATE FUNCTION public.set_weekly_email(p_on boolean, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
  v_previous boolean;
  v_maximum integer;
BEGIN
  IF v_workspace IS NULL OR p_on IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.weekly_email, w.max_audit_entries INTO v_previous, v_maximum FROM public.workspaces w WHERE w.id = v_workspace FOR NO KEY UPDATE;
  IF v_previous = p_on THEN RETURN true; END IF;
  -- As for finding emails: never off without a record, and back on is always possible.
  IF NOT p_on AND (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum THEN RETURN false; END IF;
  UPDATE public.workspaces SET weekly_email = p_on WHERE id = v_workspace;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'limits.updated', 'user', NULL, jsonb_build_object('weeklyEmail', p_on, 'actorId', p_actor));
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.claim_weekly_email_at(timestamptz), public.claim_weekly_email(), public.finish_weekly_email(uuid,integer), public.set_weekly_email(boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_weekly_email(), public.finish_weekly_email(uuid,integer), public.set_weekly_email(boolean,text) TO sentinel_app;
