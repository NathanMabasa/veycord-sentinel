-- Anyone can cause failed sign-ins through a customer's own login form. A slow trickle of them could fill a workspace, and
-- a full workspace refused every event, so the next real attack made no finding. Now the oldest failed sign-ins make
-- room. The application still cannot delete events: it may only ask this function, which works out by itself whether the
-- workspace is over its limit and how much has to go.
--
-- Never removed: a finding's event and the failed sign-ins that led to it, an event in a case, and anything that arrived in
-- the last hour, which may still be part of an attack that has not reached the number a finding needs. An app makes room
-- from its own events. While it holds less than an equal share, it may also take from an app that holds more than one. Otherwise one stolen
-- key could push out what the other apps recorded. When nothing may go, the events are refused.
CREATE INDEX events_failed_sign_in_received_idx ON events (workspace_id, received_at, id)
  WHERE lower(attributes->>'category') = 'authentication'
    AND (lower(outcome) IN ('failure','failed','denied') OR lower(attributes->>'action') = 'login_failed')
    AND attributes->>'failureCount' IS NULL;

-- Every removed event is checked against this table, by the function below and by its foreign key.
CREATE INDEX case_activity_event_idx ON case_activity (workspace_id, event_id) WHERE event_id IS NOT NULL;

ALTER TABLE workspaces ADD COLUMN storage_refused_at timestamptz;

-- The use of space is added up on every delivery and for the dashboard. With this index that does not read the events.
CREATE INDEX events_quota_idx ON events (workspace_id, source) INCLUDE (quota_bytes);

-- p_source is the app that needs room: inside its own share when p_share is true, which must match SOURCE_SHARE in
-- postgres-store.ts, and otherwise in the whole workspace. p_events and p_bytes are what the rest of the same delivery may need.
CREATE FUNCTION public.make_room_for_events(p_source text, p_share boolean, p_events integer, p_bytes bigint) RETURNS TABLE(event_source text, removed integer, removed_bytes bigint)
-- A plan made for any values would search the array of evidence once for every event.
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET plan_cache_mode = force_custom_plan
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_max_events numeric;
  v_max_bytes numeric;
  v_threshold integer;
  v_apps integer;
  v_reached uuid[];
  v_evidence uuid[];
  v_going uuid[];
  v_events bigint;
  v_bytes bigint;
BEGIN
  IF v_workspace IS NULL OR p_source IS NULL OR p_share IS NULL OR p_events IS NULL OR p_events NOT BETWEEN 0 AND 1000 OR p_bytes IS NULL OR p_bytes < 0 THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.max_events, w.max_event_bytes, w.failed_sign_in_threshold INTO v_max_events, v_max_bytes, v_threshold FROM public.workspaces w WHERE w.id = v_workspace;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT count(*) - floor(v_max_events * CASE WHEN p_share THEN 0.8 ELSE 1 END), COALESCE(sum(e.quota_bytes), 0) - floor(v_max_bytes * CASE WHEN p_share THEN 0.8 ELSE 1 END)
    INTO v_events, v_bytes FROM public.events e WHERE e.workspace_id = v_workspace AND (NOT p_share OR e.source = p_source);
  IF v_events <= 0 AND v_bytes <= 0 THEN RETURN; END IF;
  v_events := GREATEST(v_events + p_events, 0);
  v_bytes := GREATEST(v_bytes + LEAST(p_bytes, 10000000), 0);
  SELECT count(*) INTO v_apps FROM (
    SELECT e.source FROM public.events e WHERE e.workspace_id = v_workspace
    UNION SELECT c.source FROM public.collector_credentials c WHERE c.workspace_id = v_workspace AND c.revoked_at IS NULL AND c.expires_at > now()) apps;

  -- Ids are collected in arrays instead of joined. During a flood the planner still believes that the table is small, and
  -- then it compared every event with every candidate: 84 seconds for 60,000 events, while the workspace was locked.
  v_reached := ARRAY(SELECT f.event_uuid FROM public.findings f WHERE f.workspace_id = v_workspace AND f.rule_id = 'VC-008');
  v_evidence := ARRAY(SELECT f.event_uuid FROM public.findings f WHERE f.workspace_id = v_workspace
      UNION SELECT a.event_id FROM public.case_activity a WHERE a.workspace_id = v_workspace AND a.event_id IS NOT NULL)
    || ARRAY(SELECT led.id FROM public.events reached CROSS JOIN LATERAL (
        SELECT p.id FROM public.events p
         WHERE p.workspace_id = v_workspace AND p.source = reached.source AND p.timestamp <= reached.timestamp AND p.timestamp > reached.timestamp - interval '5 minutes'
           AND lower(p.attributes->>'category') = 'authentication'
           AND (lower(p.outcome) IN ('failure','failed','denied') OR lower(p.attributes->>'action') = 'login_failed')
           AND p.attributes->>'failureCount' IS NULL
         ORDER BY p.timestamp DESC LIMIT v_threshold) led
      WHERE reached.workspace_id = v_workspace AND reached.id = ANY(v_reached));

  WITH spare AS (
    SELECT u.source, u.source = p_source AS own, count(*) - floor(v_max_events / v_apps) AS events, sum(u.quota_bytes) - floor(v_max_bytes / v_apps) AS bytes
      FROM public.events u WHERE u.workspace_id = v_workspace AND (NOT p_share OR u.source = p_source) GROUP BY u.source
  ), candidates AS (
    SELECT e.id, e.source, e.received_at, e.quota_bytes FROM public.events e JOIN spare s ON s.source = e.source
       AND (s.own OR ((s.events > 0 OR s.bytes > 0) AND NOT EXISTS (SELECT 1 FROM spare mine WHERE mine.own AND (mine.events > 0 OR mine.bytes > 0))))
     WHERE e.workspace_id = v_workspace
       AND lower(e.attributes->>'category') = 'authentication'
       AND (lower(e.outcome) IN ('failure','failed','denied') OR lower(e.attributes->>'action') = 'login_failed')
       AND e.attributes->>'failureCount' IS NULL
       AND e.received_at < now() - interval '1 hour'
       AND e.id <> ALL(v_evidence)
     ORDER BY e.received_at, e.id LIMIT 5000
  ), placed AS (
    SELECT c.*, row_number() OVER w AS place, sum(c.quota_bytes) OVER w - c.quota_bytes AS bytes_before
      FROM candidates c WINDOW w AS (PARTITION BY c.source ORDER BY c.received_at, c.id)
  ), counted AS (
    SELECT p.id, row_number() OVER w AS place, sum(p.quota_bytes) OVER w - p.quota_bytes AS bytes_before
      FROM placed p JOIN spare s ON s.source = p.source AND (s.own OR p.place <= s.events OR p.bytes_before < s.bytes)
    WINDOW w AS (ORDER BY p.received_at, p.id)
  )
  SELECT ARRAY(SELECT c.id FROM counted c WHERE c.place <= v_events OR c.bytes_before < v_bytes) INTO v_going;

  FOR event_source, removed, removed_bytes IN
  WITH gone AS (DELETE FROM public.events e WHERE e.workspace_id = v_workspace AND e.id = ANY(v_going) RETURNING e.source, e.quota_bytes)
  SELECT g.source::text, count(*)::integer, sum(g.quota_bytes)::bigint FROM gone g GROUP BY g.source
  LOOP
    -- One row a day for each app with a running total, so a removal is always on record and cannot fill the log.
    UPDATE public.audit_entries a SET details = a.details || jsonb_build_object('deletedEvents', removed + CASE WHEN a.details->>'deletedEvents' ~ '^[0-9]{1,15}$' THEN (a.details->>'deletedEvents')::bigint ELSE 0 END)
     WHERE a.workspace_id = v_workspace AND a.id = (
       SELECT r.id FROM public.audit_entries r
        WHERE r.workspace_id = v_workspace AND r.occurred_at >= date_trunc('day', now(), 'UTC') AND r.action = 'retention.applied' AND r.details ? 'madeRoom' AND r.details->>'source' = event_source
        ORDER BY r.occurred_at DESC LIMIT 1);
    IF NOT FOUND THEN
      INSERT INTO public.audit_entries (id, workspace_id, action, actor, details)
      VALUES (gen_random_uuid(), v_workspace, 'retention.applied', 'maintenance', jsonb_build_object('madeRoom', true, 'source', event_source, 'deletedEvents', removed));
    END IF;
    RETURN NEXT;
  END LOOP;
END
$$;

-- Shown under the bell and emailed like a finding, with the same daily limits. 'low' once a week; 'full' and 'share', when
-- events were refused, once a day each. The name has capitals and a space, so it can never be the name of an app.
CREATE FUNCTION public.raise_storage_alert(p_kind text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_level text;
  v_wanted boolean;
  v_rule text := CASE p_kind WHEN 'full' THEN 'VC-STORAGE-FULL' WHEN 'share' THEN 'VC-STORAGE-SHARE' WHEN 'low' THEN 'VC-STORAGE-LOW' END;
BEGIN
  IF v_workspace IS NULL OR v_rule IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  -- At most once a minute, because a sender that is refused keeps trying.
  IF p_kind <> 'low' THEN UPDATE public.workspaces w SET storage_refused_at = clock_timestamp() WHERE w.id = v_workspace AND (w.storage_refused_at IS NULL OR w.storage_refused_at < clock_timestamp() - interval '1 minute'); END IF;
  SELECT w.finding_email_level INTO v_level FROM public.workspaces w WHERE w.id = v_workspace;
  IF NOT FOUND THEN RETURN false; END IF;
  v_wanted := v_level = 'medium' OR (v_level = 'high' AND p_kind <> 'low');
  -- An email that a daily limit held back, or that could not be delivered, is tried again each hour while this lasts.
  -- Otherwise someone could use up the limit first, and nobody would be told for a day or a week.
  UPDATE public.finding_alerts a SET email_state = 'pending', email_attempts = 0, email_lease_until = NULL, last_seen_at = date_trunc('milliseconds', clock_timestamp())
   WHERE v_wanted AND a.workspace_id = v_workspace AND a.rule_id = v_rule AND a.email_state IN ('skipped','failed')
     AND a.last_seen_at < clock_timestamp() - interval '1 hour' AND a.created_at > clock_timestamp() - CASE p_kind WHEN 'low' THEN interval '7 days' ELSE interval '1 day' END;
  IF FOUND THEN RETURN true; END IF;
  IF EXISTS (SELECT 1 FROM public.finding_alerts a WHERE a.workspace_id = v_workspace AND a.rule_id = v_rule
               AND a.created_at > clock_timestamp() - CASE p_kind WHEN 'low' THEN interval '7 days' ELSE interval '1 day' END) THEN RETURN false; END IF;
  INSERT INTO public.finding_alerts (id, workspace_id, rule_id, name, severity, source, first_seen_at, finding_count, email_state)
  VALUES (gen_random_uuid(), v_workspace, v_rule, CASE p_kind WHEN 'full' THEN 'Your workspace is full' WHEN 'share' THEN 'An app used up its share of the space' ELSE 'Your workspace is almost full' END,
          CASE p_kind WHEN 'low' THEN 'medium' ELSE 'high' END, 'Workspace storage', clock_timestamp(), 1, CASE WHEN v_wanted THEN 'pending' ELSE 'skipped' END);
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.make_room_for_events(text,boolean,integer,bigint), public.raise_storage_alert(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.make_room_for_events(text,boolean,integer,bigint), public.raise_storage_alert(text) TO sentinel_app;

-- As in 019, with the limit on reductions kept here instead of in the memory of one server.
CREATE OR REPLACE FUNCTION public.set_finding_email_level(p_level text, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
  v_previous text;
  v_maximum integer;
BEGIN
  IF v_workspace IS NULL OR p_level IS NULL OR p_level NOT IN ('medium','high','off') THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.finding_email_level, w.max_audit_entries INTO v_previous, v_maximum FROM public.workspaces w WHERE w.id = v_workspace FOR NO KEY UPDATE;
  IF v_previous = p_level THEN RETURN true; END IF;
  -- Fewer emails can hide an attack, so that never happens without a record. More emails are always possible: each step
  -- up needed a step down, so the log goes over its limit by two rows at most.
  IF array_position(ARRAY['off','high','medium'], p_level) < array_position(ARRAY['off','high','medium'], v_previous) AND (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum THEN RETURN false; END IF;
  -- Every administrator is emailed about a reduction, so there are at most five in 24 hours. Counted from the activity
  -- log, which the application cannot change, so a restart does not start the count again.
  IF array_position(ARRAY['off','high','medium'], p_level) < array_position(ARRAY['off','high','medium'], v_previous) AND (
    SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace AND a.action = 'limits.updated' AND a.occurred_at > now() - interval '24 hours'
      AND array_position(ARRAY['off','high','medium'], a.details->>'findingEmails') < array_position(ARRAY['off','high','medium'], a.details->>'previous')) >= 5
  THEN RETURN false; END IF;
  UPDATE public.workspaces SET finding_email_level = p_level WHERE id = v_workspace;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'limits.updated', 'user', NULL, jsonb_build_object('findingEmails', p_level, 'previous', v_previous, 'actorId', p_actor));
  RETURN true;
END
$$;
