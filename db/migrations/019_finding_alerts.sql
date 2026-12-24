-- Alerts about new findings, shown under the bell and emailed to administrators. The application reads these tables and
-- changes them only through the functions below. An alert holds no address, account name or event text.
ALTER TABLE workspaces ADD COLUMN finding_email_level varchar(8) NOT NULL DEFAULT 'medium' CHECK (finding_email_level IN ('medium','high','off'));

CREATE TABLE finding_alerts (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  rule_id varchar(120) NOT NULL,
  name varchar(200) NOT NULL,
  severity varchar(16) NOT NULL CHECK (severity IN ('high','medium')),
  source varchar(128) NOT NULL,
  first_seen_at timestamptz NOT NULL,
  finding_count integer NOT NULL CHECK (finding_count > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Whole milliseconds, because the browser sends this back to say what a person has seen.
  last_seen_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', clock_timestamp()),
  email_state varchar(16) NOT NULL DEFAULT 'pending' CHECK (email_state IN ('pending','sending','sent','failed','skipped')),
  email_attempts smallint NOT NULL DEFAULT 0,
  email_lease_until timestamptz,
  emailed_at timestamptz,
  email_count smallint NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX finding_alerts_time_idx ON finding_alerts (workspace_id, last_seen_at DESC, id);
CREATE INDEX finding_alerts_repeat_idx ON finding_alerts (workspace_id, created_at DESC);
CREATE INDEX finding_alerts_email_idx ON finding_alerts (last_seen_at) WHERE email_state IN ('pending','sending');

CREATE TABLE finding_alert_reads (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  user_id varchar(128) NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE finding_email_days (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  day date NOT NULL,
  sent integer NOT NULL CHECK (sent > 0),
  PRIMARY KEY (day, workspace_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['finding_alerts','finding_alert_reads','finding_email_days'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %I USING (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid)', t);
  END LOOP;
END
$$;
GRANT SELECT ON finding_alerts, finding_alert_reads TO sentinel_app;

-- One alert for the same rule, app and severity in six hours; later findings raise its count and mark it as new under
-- the bell. Three things are never hidden behind an earlier alert: something more severe, anything after the earlier
-- findings were resolved, and anything whose email was held back by a limit or the setting, or could not be delivered. Otherwise a small, early
-- attack could be used to silence the alert for a real one. Everything is read from the stored findings, so the
-- caller chooses which ones but not what an alert says. Events older than a day are history, not news.
CREATE FUNCTION public.raise_finding_alerts(p_findings uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_now timestamptz := date_trunc('milliseconds', clock_timestamp());
  v_email boolean;
  v_level text;
  v_raised integer := 0;
  r record;
BEGIN
  IF v_workspace IS NULL OR p_findings IS NULL OR cardinality(p_findings) NOT BETWEEN 1 AND 10000 THEN RETURN 0; END IF;
  -- The lock that storing events already holds, so two deliveries cannot both raise the first alert.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.finding_email_level INTO v_level FROM public.workspaces w WHERE w.id = v_workspace;
  FOR r IN
    SELECT f.rule_id, f.severity, e.source, max(f.name) AS name, count(*)::integer AS found, LEAST(min(e.timestamp), v_now) AS first_seen
      FROM public.findings f JOIN public.events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
     WHERE f.workspace_id = v_workspace AND f.id = ANY(p_findings) AND f.severity IN ('high','medium')
       AND f.created_at > v_now - interval '10 minutes' AND e.timestamp > v_now - interval '1 day'
     GROUP BY f.rule_id, f.severity, e.source ORDER BY f.severity, f.rule_id, e.source
  LOOP
    v_email := v_level = 'medium' OR (v_level = 'high' AND r.severity = 'high');
    UPDATE public.finding_alerts a SET finding_count = LEAST(a.finding_count::bigint + r.found, 1000000), last_seen_at = v_now,
           email_state = CASE WHEN a.email_state IN ('skipped','failed') AND v_email THEN 'pending' ELSE a.email_state END,
           email_attempts = CASE WHEN a.email_state IN ('skipped','failed') AND v_email THEN 0 ELSE a.email_attempts END
     WHERE a.workspace_id = v_workspace AND EXISTS (
       SELECT 1 FROM public.findings f JOIN public.events e ON e.workspace_id = f.workspace_id AND e.id = f.event_uuid
        WHERE f.workspace_id = v_workspace AND f.created_at > v_now - interval '6 hours' AND f.rule_id = r.rule_id AND f.severity = r.severity
          AND e.source = r.source AND f.status <> 'resolved' AND NOT f.id = ANY(p_findings)
     ) AND a.id = (
       SELECT x.id FROM public.finding_alerts x WHERE x.workspace_id = v_workspace AND x.created_at > v_now - interval '6 hours'
          AND x.rule_id = r.rule_id AND x.severity = r.severity AND x.source = r.source ORDER BY x.created_at DESC LIMIT 1);
    CONTINUE WHEN FOUND;
    -- App names can be made up by whoever holds an operator key, so the number of alerts has a limit as well,
    -- counted apart so that medium ones cannot use up the room for high ones.
    CONTINUE WHEN (SELECT count(*) FROM public.finding_alerts x WHERE x.workspace_id = v_workspace AND x.severity = r.severity AND x.created_at > v_now - interval '1 day') >= 200;
    INSERT INTO public.finding_alerts (id, workspace_id, rule_id, name, severity, source, first_seen_at, finding_count, last_seen_at, email_state)
    VALUES (gen_random_uuid(), v_workspace, r.rule_id, r.name, r.severity, r.source, r.first_seen, r.found, v_now, CASE WHEN v_email THEN 'pending' ELSE 'skipped' END);
    v_raised := v_raised + 1;
  END LOOP;
  IF v_raised > 0 THEN DELETE FROM public.finding_alerts a WHERE a.workspace_id = v_workspace AND a.last_seen_at < v_now - interval '90 days'; END IF;
  RETURN v_raised;
END
$$;

CREATE FUNCTION public.set_finding_email_level(p_level text, p_actor text) RETURNS boolean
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
  UPDATE public.workspaces SET finding_email_level = p_level WHERE id = v_workspace;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'limits.updated', 'user', NULL, jsonb_build_object('findingEmails', p_level, 'previous', v_previous, 'actorId', p_actor));
  RETURN true;
END
$$;

-- Everything up to the moment of the newest alert the person was shown. What arrived since then stays new.
CREATE FUNCTION public.read_finding_alerts(p_actor text, p_until timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, sentinel_identity, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
BEGIN
  IF v_workspace IS NULL OR p_actor IS NULL OR p_until IS NULL OR NOT EXISTS (
    SELECT 1 FROM sentinel_identity.memberships m WHERE m.workspace_id = v_workspace AND m.user_id = p_actor AND m.active = true
  ) THEN RETURN false; END IF;
  INSERT INTO public.finding_alert_reads (workspace_id, user_id, read_at)
  VALUES (v_workspace, p_actor, LEAST(p_until, clock_timestamp()))
  ON CONFLICT ON CONSTRAINT finding_alert_reads_pkey DO UPDATE SET read_at = GREATEST(public.finding_alert_reads.read_at, EXCLUDED.read_at);
  RETURN true;
END
$$;

-- As for websites (014): hands out alerts, never an email address, and leaves anything older than an hour alone. Per UTC
-- day 10 alerts for a workspace, of which medium ones may use 6, so they cannot use up the room for high ones. One
-- app may use 6, of which 3 medium, so a stolen app key cannot silence the other apps. 500 for the installation, and up to 1,000 for workspaces that have had fewer than 3, so a
-- noisy workspace cannot silence the others. These are counted apart from website alerts and from sign-in emails.
CREATE FUNCTION public.claim_finding_emails(p_limit integer) RETURNS TABLE(
  workspace_key uuid, alert_id uuid, alert_rule text, alert_name text, alert_severity text, alert_source text, first_seen timestamptz, found integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  a public.finding_alerts%ROWTYPE;
  v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_total bigint;
  v_level text;
  v_allowed boolean;
  v_given integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(74203035);
  FOR a IN SELECT * FROM public.finding_alerts p
     WHERE p.last_seen_at > clock_timestamp() - interval '1 hour' AND p.email_attempts < 3
       AND p.email_state IN ('pending','sending') AND (p.email_lease_until IS NULL OR p.email_lease_until < clock_timestamp())
     ORDER BY p.severity, p.last_seen_at LIMIT 500 FOR UPDATE SKIP LOCKED
  LOOP
    EXIT WHEN v_given >= LEAST(GREATEST(p_limit, 1), 20);
    -- Asked again here, because the setting may have changed since the alert was raised.
    SELECT w.finding_email_level INTO v_level FROM public.workspaces w WHERE w.id = a.workspace_id;
    v_allowed := v_level = 'medium' OR (v_level = 'high' AND a.severity = 'high');
    IF v_allowed AND a.email_attempts = 0 THEN
      SELECT COALESCE(sum(e.sent), 0) INTO v_total FROM public.finding_email_days e WHERE e.day = v_today;
      v_allowed := v_total < 500
        OR (v_total < 1000 AND COALESCE((SELECT e.sent FROM public.finding_email_days e WHERE e.day = v_today AND e.workspace_id = a.workspace_id), 0) < 3);
      v_allowed := v_allowed AND (SELECT count(*) FROM public.finding_alerts o WHERE o.workspace_id = a.workspace_id AND o.source = a.source AND o.email_attempts > 0
        AND COALESCE(o.emailed_at, o.last_seen_at) >= v_today::timestamp AT TIME ZONE 'UTC') < CASE WHEN a.severity = 'high' THEN 6 ELSE 3 END;
      IF v_allowed THEN
        INSERT INTO public.finding_email_days AS e (workspace_id, day, sent) VALUES (a.workspace_id, v_today, 1)
        ON CONFLICT (day, workspace_id) DO UPDATE SET sent = e.sent + 1 WHERE e.sent < CASE WHEN a.severity = 'high' THEN 10 ELSE 6 END;
        v_allowed := FOUND;
        DELETE FROM public.finding_email_days e WHERE e.workspace_id = a.workspace_id AND e.day < v_today - 7;
      END IF;
    END IF;
    IF NOT v_allowed THEN
      UPDATE public.finding_alerts s SET email_state = 'skipped', email_lease_until = NULL WHERE s.workspace_id = a.workspace_id AND s.id = a.id;
      CONTINUE;
    END IF;
    UPDATE public.finding_alerts s SET email_state = 'sending', email_attempts = s.email_attempts + 1, email_lease_until = clock_timestamp() + interval '5 minutes'
     WHERE s.workspace_id = a.workspace_id AND s.id = a.id;
    v_given := v_given + 1;
    RETURN QUERY SELECT a.workspace_id, a.id, a.rule_id::text, a.name::text, a.severity::text, a.source::text, a.first_seen_at, a.finding_count;
  END LOOP;
END
$$;

CREATE FUNCTION public.finish_finding_email(p_workspace uuid, p_alert uuid, p_sent integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  UPDATE public.finding_alerts a SET
    email_lease_until = CASE WHEN p_sent > 0 OR a.email_attempts >= 3 THEN NULL ELSE clock_timestamp() + CASE a.email_attempts WHEN 1 THEN interval '1 minute' ELSE interval '10 minutes' END END,
    email_count = LEAST(GREATEST(p_sent, 0), 100),
    emailed_at = CASE WHEN p_sent > 0 THEN clock_timestamp() END,
    email_state = CASE WHEN p_sent > 0 THEN 'sent' WHEN a.email_attempts >= 3 THEN 'failed' ELSE 'pending' END
   WHERE a.workspace_id = p_workspace AND a.id = p_alert AND a.email_state = 'sending'
$$;

REVOKE ALL ON FUNCTION public.raise_finding_alerts(uuid[]), public.set_finding_email_level(text,text), public.read_finding_alerts(text,timestamptz), public.claim_finding_emails(integer), public.finish_finding_email(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_finding_email_level(text,text), public.read_finding_alerts(text,timestamptz), public.claim_finding_emails(integer), public.finish_finding_email(uuid,uuid,integer) TO sentinel_app;
GRANT EXECUTE ON FUNCTION public.raise_finding_alerts(uuid[]) TO sentinel_app;
