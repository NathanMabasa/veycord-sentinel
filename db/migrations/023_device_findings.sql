-- Device records can now raise findings. The receiver faces the internet, so it may only say that a rule matched a record
-- which is already stored for that device. Everything a person reads comes from here: a receiver that is taken over
-- cannot write its own text, name another device, or raise anything in a workspace whose device key it has not seen.
--
-- Viewers may read findings but not program activity, so a finding names the program and leaves out its command, its
-- folder and its user. The record can be found on the Devices page through its time.
CREATE FUNCTION public.raise_device_findings(p_token_hash text, p_matches jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid;
  v_endpoint uuid;
  v_host text;
  v_source text;
  v_event uuid;
  v_finding uuid;
  v_event_id text;
  v_attributes jsonb;
  v_raised uuid[] := '{}';
  r record;
BEGIN
  IF p_matches IS NULL OR jsonb_typeof(p_matches) <> 'array' OR jsonb_array_length(p_matches) > 200 THEN RAISE EXCEPTION 'invalid matches'; END IF;
  SELECT c.workspace_id, c.endpoint_id INTO v_workspace, v_endpoint FROM public.endpoint_credentials c WHERE c.token_hash = p_token_hash;
  IF NOT FOUND THEN RETURN 0; END IF;
  -- The lock that storing events holds, taken before anything is read, so two deliveries cannot both raise the first finding.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT d.host_name INTO v_host FROM public.endpoints d WHERE d.workspace_id = v_workspace AND d.id = v_endpoint AND d.status = 'active';
  IF NOT FOUND THEN RETURN 0; END IF;
  -- The functions called below read the workspace from this setting. It ends with this transaction.
  PERFORM set_config('app.workspace_id', v_workspace::text, true);
  -- Capitals and a space, so it can never be the name of an app. The id keeps two devices with one name apart. At most
  -- 79 characters, because the event filter takes 80.
  v_source := 'Device: ' || left(v_host, 60) || ' (' || left(v_endpoint::text, 8) || ')';

  BEGIN
    FOR r IN
      SELECT DISTINCT rule.*, p.id AS process_id, p.event_hash, p.started_at, p.pid,
             left(COALESCE(NULLIF(regexp_replace(p.path, '^.*/', ''), ''), 'Unknown program'), 255) AS program
        FROM jsonb_to_recordset(p_matches) AS m(event_hash text, rule_id text)
        JOIN (VALUES
      ('VC-DEV-001', '1.0.0', 'Downloaded or hidden code run at once', 'medium', 'T1059.004', 'A shell was told to download or decode something and run it straight away, so nobody could read it first. Some installers also work this way.'),
      ('VC-DEV-002', '1.0.0', 'Shell connected to another computer', 'high', 'T1059.004', 'A shell was started with its input or output connected to a network address. This is a common way to control a computer from elsewhere.'),
      ('VC-DEV-003', '1.0.0', 'Script asked for a password', 'high', 'T1056.002', 'A script showed its own window with a hidden answer field. Software that steals passwords uses this to imitate a macOS prompt.'),
      ('VC-DEV-004', '1.0.0', 'Keychain listed or copied', 'high', 'T1555.001', 'A program listed or copied the macOS keychain, where passwords are saved. Ordinary apps ask the keychain for one password at a time.'),
      ('VC-DEV-005', '1.0.0', 'macOS app checks switched off', 'medium', 'T1553.001', 'A command tried to switch off Gatekeeper, which checks apps before they open for the first time.'),
      ('VC-DEV-006', '1.0.0', 'Download warning removed from a file', 'low', 'T1553.001', 'A command removed the mark that makes macOS check a downloaded file. Developers and installers do this too, so it matters most together with other findings.'),
      ('VC-DEV-007', '1.0.0', 'System logs deleted', 'high', 'T1070.002', 'A command deleted logs that show what happened on the computer. This can hide earlier activity.'),
      ('VC-DEV-008', '1.0.0', 'Background program added from a shared folder', 'high', 'T1543.001', 'A program was registered to run in the background from a folder that every program can write to. Installed software normally uses a Library folder.')
        ) AS rule(rule_id, version, name, severity, technique, reason) ON rule.rule_id = m.rule_id
        JOIN public.endpoint_processes p ON p.workspace_id = v_workspace AND p.endpoint_id = v_endpoint AND p.event_hash = m.event_hash
       -- Newest first, so a backlog of several days cannot use up today's limit.
       ORDER BY p.started_at DESC, p.event_hash, rule.rule_id
    LOOP
      -- An open finding covers the same program for a day, in the time of the device: a record that arrives days late raises
      -- no alert, so it must not cover a new one. The limit is for each rule, so filling one hides no other.
      CONTINUE WHEN EXISTS (
        SELECT 1 FROM public.findings f JOIN public.events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
         WHERE f.workspace_id = v_workspace AND f.rule_id = r.rule_id AND f.status <> 'resolved' AND f.created_at > clock_timestamp() - interval '1 day'
           AND e.timestamp > r.started_at - interval '1 day' AND e.source = v_source AND e.attributes->>'processName' = r.program)
        OR (SELECT count(*) FROM public.findings f JOIN public.events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
         WHERE f.workspace_id = v_workspace AND f.rule_id = r.rule_id AND f.created_at > clock_timestamp() - interval '1 day' AND e.source = v_source) >= 10;

      v_event_id := 'device-' || v_endpoint || '-' || r.event_hash;
      v_attributes := jsonb_build_object('category', 'process_start', 'deviceId', v_endpoint, 'processId', r.process_id, 'processName', r.program);
      INSERT INTO public.events (id, workspace_id, event_id, timestamp, event, source, host, severity, attributes, quota_bytes)
      VALUES (gen_random_uuid(), v_workspace, v_event_id, r.started_at, 'Program started', v_source, v_host, r.severity, v_attributes,
        octet_length(jsonb_build_object('eventId', v_event_id, 'timestamp', to_char(r.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'event', 'Program started', 'source', v_source, 'host', v_host, 'user', NULL, 'srcIp', NULL, 'severity', r.severity, 'outcome', NULL, 'attributes', v_attributes, 'raw', NULL)::text))
      ON CONFLICT (workspace_id, source, event_id) DO NOTHING;
      SELECT e.id INTO v_event FROM public.events e WHERE e.workspace_id = v_workspace AND e.source = v_source AND e.event_id = v_event_id;

      INSERT INTO public.findings (id, workspace_id, event_uuid, rule_id, name, severity, technique_id, reason, evidence, rule_version)
      VALUES (gen_random_uuid(), v_workspace, v_event, r.rule_id, r.name, r.severity, r.technique, r.reason,
        jsonb_build_array('Device: ' || v_host, 'Program: ' || r.program, 'Started: ' || to_char(r.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') || ' UTC', 'Process number: ' || r.pid), r.version)
      ON CONFLICT (workspace_id, event_uuid, rule_id) DO NOTHING RETURNING id INTO v_finding;
      IF FOUND THEN v_raised := v_raised || v_finding; END IF;
    END LOOP;

    IF cardinality(v_raised) = 0 THEN RETURN 0; END IF;
    IF public.workspace_is_over_limit(v_workspace) THEN
      PERFORM public.make_room_for_events(v_source, false, 0, 0);
      IF public.workspace_is_over_limit(v_workspace) THEN RAISE EXCEPTION 'workspace is full' USING ERRCODE = 'VCF01'; END IF;
    END IF;
  EXCEPTION WHEN SQLSTATE 'VCF01' THEN
    -- Only the findings are undone. The device's records stay, and the workspace is told, as when an app is refused.
    PERFORM public.raise_storage_alert('full');
    RETURN 0;
  END;
  PERFORM public.raise_finding_alerts(v_raised);
  RETURN cardinality(v_raised);
END
$$;

CREATE FUNCTION public.workspace_is_over_limit(p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT count(e.id) > w.max_events OR COALESCE(sum(e.quota_bytes), 0) > w.max_event_bytes
    FROM public.workspaces w LEFT JOIN public.events e ON e.workspace_id = w.id WHERE w.id = p_workspace GROUP BY w.id
$$;
REVOKE ALL ON FUNCTION public.workspace_is_over_limit(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.raise_device_findings(text,jsonb) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sentinel_endpoint') THEN
    GRANT EXECUTE ON FUNCTION public.raise_device_findings(text,jsonb) TO sentinel_endpoint;
  END IF;
END $$;

-- As in 021, except that devices are not counted as apps. A device that asks for room counts as one, or the share of a
-- single app would be the whole workspace and a flood in it would silence every device. Twenty devices would otherwise cut the equal share of two
-- apps from a half to a twenty-second, and a small app could no longer take room from one that floods the workspace.
CREATE OR REPLACE FUNCTION public.make_room_for_events(p_source text, p_share boolean, p_events integer, p_bytes bigint) RETURNS TABLE(event_source text, removed integer, removed_bytes bigint)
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
  SELECT GREATEST(count(*) + (p_source LIKE 'Device: %')::integer, 1) INTO v_apps FROM (
    SELECT e.source FROM public.events e WHERE e.workspace_id = v_workspace AND e.source NOT LIKE 'Device: %'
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
