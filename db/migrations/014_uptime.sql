-- Website uptime. The application reads these tables and changes them only through the functions below.
CREATE TABLE uptime_monitors (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  url varchar(500) NOT NULL,
  host varchar(253) NOT NULL CHECK (host = lower(host)),
  state varchar(16) NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','up','failing','down')),
  created_at timestamptz NOT NULL DEFAULT now(),
  next_check_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  lease_until timestamptz,
  failing_since timestamptz,
  last_checked_at timestamptz,
  last_ms integer CHECK (last_ms BETWEEN 0 AND 60000),
  last_status integer CHECK (last_status BETWEEN 0 AND 999),
  last_reason varchar(40),
  certificate_expires_at timestamptz,
  certificate_warned_for timestamptz,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, url)
);
CREATE INDEX uptime_monitors_due_idx ON uptime_monitors (next_check_at);
CREATE INDEX uptime_monitors_host_idx ON uptime_monitors (host);

CREATE TABLE uptime_days (
  workspace_id uuid NOT NULL,
  monitor_id uuid NOT NULL,
  day date NOT NULL,
  checks integer NOT NULL DEFAULT 0 CHECK (checks >= 0),
  down_checks integer NOT NULL DEFAULT 0 CHECK (down_checks BETWEEN 0 AND checks),
  PRIMARY KEY (workspace_id, monitor_id, day),
  FOREIGN KEY (workspace_id, monitor_id) REFERENCES uptime_monitors(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE uptime_outages (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  monitor_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz CHECK (ended_at >= started_at),
  reason varchar(40) NOT NULL,
  status_code integer CHECK (status_code BETWEEN 0 AND 999),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, monitor_id) REFERENCES uptime_monitors(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX uptime_outages_open_idx ON uptime_outages (workspace_id, monitor_id) WHERE ended_at IS NULL;
CREATE INDEX uptime_outages_time_idx ON uptime_outages (workspace_id, monitor_id, started_at DESC);

CREATE TABLE uptime_alerts (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  monitor_id uuid NOT NULL,
  outage_id uuid,
  kind varchar(16) NOT NULL CHECK (kind IN ('down','up','certificate')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  certificate_expires_at timestamptz,
  email_state varchar(16) NOT NULL DEFAULT 'pending' CHECK (email_state IN ('pending','sending','sent','failed','skipped')),
  email_attempts smallint NOT NULL DEFAULT 0,
  email_lease_until timestamptz,
  emailed_at timestamptz,
  email_count smallint NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, monitor_id) REFERENCES uptime_monitors(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, outage_id) REFERENCES uptime_outages(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX uptime_alerts_time_idx ON uptime_alerts (workspace_id, created_at DESC, id);
CREATE INDEX uptime_alerts_email_idx ON uptime_alerts (created_at) WHERE email_state IN ('pending','sending');

CREATE TABLE uptime_reads (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  user_id varchar(128) NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

-- Counts emails apart from the alerts, so removing a website does not hand its workspace a new allowance.
CREATE TABLE uptime_email_days (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  day date NOT NULL,
  sent integer NOT NULL CHECK (sent > 0),
  PRIMARY KEY (day, workspace_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['uptime_monitors','uptime_days','uptime_outages','uptime_alerts','uptime_reads','uptime_email_days'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %I USING (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid)', t);
  END LOOP;
END
$$;
GRANT SELECT ON uptime_monitors, uptime_days, uptime_outages, uptime_alerts, uptime_reads TO sentinel_app;

ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_action_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_action_check
  CHECK (action IN ('events.ingested','case.created','case.updated','case.reported','retention.applied','limits.updated','collector.issued','collector.revoked','finding.triaged','endpoint.code_issued','endpoint.enrolled','endpoint.approved','endpoint.revoked','uptime.added','uptime.removed'));

-- People -----------------------------------------------------------------------------------------------------

CREATE FUNCTION public.add_uptime_monitor(p_id uuid, p_url text, p_host text, p_actor text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
  v_maximum integer;
BEGIN
  IF v_workspace IS NULL THEN RETURN 'denied'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  -- Taken after the workspace lock everywhere, so two people adding the same site cannot deadlock.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_host, 74203032));
  SELECT w.max_audit_entries INTO v_maximum FROM public.workspaces w WHERE w.id = v_workspace FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM public.uptime_monitors m WHERE m.workspace_id = v_workspace AND m.url = p_url) THEN RETURN 'duplicate'; END IF;
  IF (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum
     OR (SELECT count(*) FROM public.uptime_monitors m WHERE m.workspace_id = v_workspace) >= 10 THEN RETURN 'limit'; END IF;
  -- Many workspaces pointing at one website would add up to a flood it never agreed to.
  IF (SELECT count(*) FROM public.uptime_monitors m WHERE m.host = p_host AND m.workspace_id = v_workspace) >= 5
     OR (SELECT count(*) FROM public.uptime_monitors m WHERE m.host = p_host) >= 25 THEN RETURN 'host_limit'; END IF;
  INSERT INTO public.uptime_monitors (id, workspace_id, url, host) VALUES (p_id, v_workspace, p_url, p_host);
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'uptime.added', 'user', p_id, jsonb_build_object('actorId', p_actor, 'host', p_host));
  RETURN 'added';
END
$$;

-- Works with a full audit log: each website needed an entry to be added, so the overshoot is bounded.
CREATE FUNCTION public.remove_uptime_monitor(p_id uuid, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
  v_host text;
BEGIN
  IF v_workspace IS NULL THEN RETURN false; END IF;
  DELETE FROM public.uptime_monitors m WHERE m.workspace_id = v_workspace AND m.id = p_id RETURNING m.host INTO v_host;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'uptime.removed', 'user', p_id, jsonb_build_object('actorId', p_actor, 'host', v_host));
  RETURN true;
END
$$;

-- Everything up to the newest alert the person was shown. One that arrived since then stays new.
CREATE FUNCTION public.read_uptime_alerts(p_actor text, p_newest uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, sentinel_identity, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
BEGIN
  IF v_workspace IS NULL OR p_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM sentinel_identity.memberships m WHERE m.workspace_id = v_workspace AND m.user_id = p_actor AND m.active = true
  ) THEN RETURN false; END IF;
  INSERT INTO public.uptime_reads (workspace_id, user_id, read_at) 
  SELECT v_workspace, p_actor, a.created_at FROM public.uptime_alerts a WHERE a.workspace_id = v_workspace AND a.id = p_newest
  ON CONFLICT ON CONSTRAINT uptime_reads_pkey DO UPDATE SET read_at = GREATEST(public.uptime_reads.read_at, EXCLUDED.read_at);
  RETURN true;
END
$$;

-- Schedule ---------------------------------------------------------------------------------------------------

-- A lease, not a lock: if the application stops halfway, the check becomes due again after a minute.
CREATE FUNCTION public.claim_uptime_checks(p_limit integer) RETURNS TABLE(workspace_key uuid, monitor_id uuid, check_url text, check_lease uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, sentinel_identity, pg_temp
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.uptime_monitors m SET lease = gen_random_uuid(), lease_until = clock_timestamp() + interval '1 minute'
   WHERE (m.workspace_id, m.id) IN (
     SELECT d.workspace_id, d.id FROM public.uptime_monitors d
      WHERE d.next_check_at <= clock_timestamp() AND (d.lease_until IS NULL OR d.lease_until < clock_timestamp())
        AND EXISTS (SELECT 1 FROM sentinel_identity.memberships s WHERE s.workspace_id = d.workspace_id AND s.active = true)
      ORDER BY d.next_check_at LIMIT LEAST(GREATEST(p_limit, 1), 50) FOR UPDATE SKIP LOCKED)
  RETURNING m.workspace_id, m.id, m.url::text, m.lease;
END
$$;

-- One outage makes one alert, and only after a second failure a minute after the first.
CREATE FUNCTION public.record_uptime_check(
  p_workspace uuid, p_monitor uuid, p_lease uuid, p_outcome text, p_ms integer, p_status integer, p_reason text, p_certificate timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  m public.uptime_monitors%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_state text;
  v_failing timestamptz;
  v_outage uuid;
  v_down integer := 0;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('up','down','unknown') OR (p_outcome = 'down' AND p_reason IS NULL) THEN RAISE EXCEPTION 'invalid check'; END IF;
  SELECT * INTO m FROM public.uptime_monitors u WHERE u.workspace_id = p_workspace AND u.id = p_monitor AND u.lease = p_lease FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- The checker could not see the internet, so nothing was learned about the website.
  IF p_outcome = 'unknown' THEN
    UPDATE public.uptime_monitors u SET lease = NULL, lease_until = NULL, next_check_at = v_now + interval '1 minute' WHERE u.workspace_id = p_workspace AND u.id = p_monitor;
    RETURN true;
  END IF;

  IF p_outcome = 'up' THEN
    v_state := 'up';
    IF m.state = 'down' THEN
      UPDATE public.uptime_outages o SET ended_at = v_now WHERE o.workspace_id = p_workspace AND o.monitor_id = p_monitor AND o.ended_at IS NULL RETURNING o.id INTO v_outage;
      INSERT INTO public.uptime_alerts (id, workspace_id, monitor_id, outage_id, kind) VALUES (gen_random_uuid(), p_workspace, p_monitor, v_outage, 'up');
    END IF;
    -- Later than the last one warned about: a website whose servers show two old certificates in turn warns twice, not forever.
    IF p_certificate < v_now + interval '14 days' AND p_certificate > COALESCE(m.certificate_warned_for, '-infinity') THEN
      INSERT INTO public.uptime_alerts (id, workspace_id, monitor_id, kind, certificate_expires_at) VALUES (gen_random_uuid(), p_workspace, p_monitor, 'certificate', p_certificate);
      m.certificate_warned_for := p_certificate;
    END IF;
  ELSIF m.state = 'down' THEN
    v_state := 'down'; v_down := 1;
  -- A first failure from before a long pause says nothing about the time in between.
  ELSIF m.state = 'failing' AND m.last_checked_at > v_now - interval '10 minutes' THEN
    v_state := 'down'; v_down := 2; v_outage := gen_random_uuid();
    INSERT INTO public.uptime_outages (id, workspace_id, monitor_id, started_at, reason, status_code) VALUES (v_outage, p_workspace, p_monitor, m.failing_since, p_reason, p_status);
    INSERT INTO public.uptime_alerts (id, workspace_id, monitor_id, outage_id, kind) VALUES (gen_random_uuid(), p_workspace, p_monitor, v_outage, 'down');
  ELSE
    v_state := 'failing'; v_failing := v_now;
  END IF;

  UPDATE public.uptime_monitors u SET
    state = v_state, failing_since = v_failing, lease = NULL, lease_until = NULL, last_checked_at = v_now,
    last_ms = CASE WHEN p_outcome = 'up' THEN LEAST(GREATEST(p_ms, 0), 60000) END, last_status = p_status, last_reason = CASE WHEN p_outcome = 'down' THEN p_reason END,
    certificate_expires_at = COALESCE(p_certificate, u.certificate_expires_at), certificate_warned_for = m.certificate_warned_for,
    next_check_at = v_now + CASE WHEN v_state = 'failing' THEN interval '1 minute' ELSE interval '5 minutes' END
   WHERE u.workspace_id = p_workspace AND u.id = p_monitor;

  -- LEAST: around midnight the first failure was counted on the day before.
  INSERT INTO public.uptime_days AS d (workspace_id, monitor_id, day, checks, down_checks) VALUES (p_workspace, p_monitor, (v_now AT TIME ZONE 'UTC')::date, 1, LEAST(v_down, 1))
  ON CONFLICT (workspace_id, monitor_id, day) DO UPDATE SET checks = d.checks + 1, down_checks = LEAST(d.down_checks + v_down, d.checks + 1);

  -- Bounded clean-up on the write path, so history stays small without a scheduled job.
  DELETE FROM public.uptime_days d WHERE d.workspace_id = p_workspace AND d.monitor_id = p_monitor AND d.day < (v_now AT TIME ZONE 'UTC')::date - 30;
  IF v_outage IS NOT NULL THEN
    DELETE FROM public.uptime_outages o WHERE o.workspace_id = p_workspace AND o.monitor_id = p_monitor AND o.id IN (
      SELECT x.id FROM public.uptime_outages x WHERE x.workspace_id = p_workspace AND x.monitor_id = p_monitor ORDER BY x.started_at DESC, x.id OFFSET 100 LIMIT 100);
  END IF;
  DELETE FROM public.uptime_alerts a WHERE a.workspace_id = p_workspace AND a.monitor_id = p_monitor AND a.created_at < v_now - interval '90 days';
  RETURN true;
END
$$;

-- Hands out alerts to email, never an address: the application login cannot read those. Alerts older than an hour
-- are left alone, so switching email on later does not send old news. Per UTC day: 5 alerts for one website, so a
-- flapping one leaves room for the others, 20 for a workspace, and 500 altogether, because sign-in emails share the sender.
-- "Back up" always follows an emailed "down", or the last email would leave people believing the website is still down.
CREATE FUNCTION public.claim_uptime_emails(p_limit integer) RETURNS TABLE(
  workspace_key uuid, alert_id uuid, alert_kind text, monitor_host text, outage_started timestamptz, outage_ended timestamptz, outage_reason text, outage_status integer, certificate_expires timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  a public.uptime_alerts%ROWTYPE;
  v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_allowed boolean;
  v_given integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(74203033);
  FOR a IN SELECT * FROM public.uptime_alerts p
     WHERE p.created_at > clock_timestamp() - interval '1 hour' AND p.email_attempts < 3
       AND p.email_state IN ('pending','sending') AND (p.email_lease_until IS NULL OR p.email_lease_until < clock_timestamp())
     ORDER BY p.created_at LIMIT 500 FOR UPDATE SKIP LOCKED
  LOOP
    -- Skipped alerts do not count, so a noisy website cannot hold up the queue.
    EXIT WHEN v_given >= LEAST(GREATEST(p_limit, 1), 20);
    IF a.email_attempts = 0 AND a.kind = 'up' AND EXISTS (
      SELECT 1 FROM public.uptime_alerts s WHERE s.workspace_id = a.workspace_id AND s.outage_id = a.outage_id AND s.kind = 'down' AND s.email_attempts > 0
    ) THEN
      INSERT INTO public.uptime_email_days AS e (workspace_id, day, sent) VALUES (a.workspace_id, v_today, 1)
      ON CONFLICT (day, workspace_id) DO UPDATE SET sent = e.sent + 1;
    ELSIF a.email_attempts = 0 THEN
      v_allowed := (SELECT COALESCE(sum(e.sent), 0) FROM public.uptime_email_days e WHERE e.day = v_today) < 500
        AND (SELECT count(*) FROM public.uptime_alerts s WHERE s.workspace_id = a.workspace_id AND s.monitor_id = a.monitor_id AND s.email_attempts > 0
               AND s.created_at >= v_today::timestamp AT TIME ZONE 'UTC') < 5;
      IF v_allowed THEN
        INSERT INTO public.uptime_email_days AS e (workspace_id, day, sent) VALUES (a.workspace_id, v_today, 1)
        ON CONFLICT (day, workspace_id) DO UPDATE SET sent = e.sent + 1 WHERE e.sent < 20;
        v_allowed := FOUND;
        DELETE FROM public.uptime_email_days e WHERE e.workspace_id = a.workspace_id AND e.day < v_today - 7;
      END IF;
      IF NOT v_allowed THEN
        UPDATE public.uptime_alerts s SET email_state = 'skipped' WHERE s.workspace_id = a.workspace_id AND s.id = a.id;
        CONTINUE;
      END IF;
    END IF;
    UPDATE public.uptime_alerts s SET email_state = 'sending', email_attempts = s.email_attempts + 1, email_lease_until = clock_timestamp() + interval '5 minutes'
     WHERE s.workspace_id = a.workspace_id AND s.id = a.id;
    v_given := v_given + 1;
    RETURN QUERY SELECT a.workspace_id, a.id, a.kind::text, m.host::text, o.started_at, o.ended_at, o.reason::text, o.status_code, a.certificate_expires_at
      FROM public.uptime_monitors m LEFT JOIN public.uptime_outages o ON o.workspace_id = a.workspace_id AND o.id = a.outage_id
     WHERE m.workspace_id = a.workspace_id AND m.id = a.monitor_id;
  END LOOP;
END
$$;

CREATE FUNCTION public.finish_uptime_email(p_workspace uuid, p_alert uuid, p_sent integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  UPDATE public.uptime_alerts a SET
    -- Waits a minute, then ten, so a short mail outage does not use up every attempt.
    email_lease_until = CASE WHEN p_sent > 0 OR a.email_attempts >= 3 THEN NULL ELSE clock_timestamp() + CASE a.email_attempts WHEN 1 THEN interval '1 minute' ELSE interval '10 minutes' END END,
    email_count = LEAST(GREATEST(p_sent, 0), 100),
    emailed_at = CASE WHEN p_sent > 0 THEN clock_timestamp() END,
    email_state = CASE WHEN p_sent > 0 THEN 'sent' WHEN a.email_attempts >= 3 THEN 'failed' ELSE 'pending' END
   WHERE a.workspace_id = p_workspace AND a.id = p_alert AND a.email_state = 'sending'
$$;

REVOKE ALL ON FUNCTION public.add_uptime_monitor(uuid,text,text,text), public.remove_uptime_monitor(uuid,text), public.read_uptime_alerts(text,uuid), public.claim_uptime_checks(integer), public.record_uptime_check(uuid,uuid,uuid,text,integer,integer,text,timestamptz), public.claim_uptime_emails(integer), public.finish_uptime_email(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_uptime_monitor(uuid,text,text,text), public.remove_uptime_monitor(uuid,text), public.read_uptime_alerts(text,uuid), public.claim_uptime_checks(integer), public.record_uptime_check(uuid,uuid,uuid,text,integer,integer,text,timestamptz), public.claim_uptime_emails(integer), public.finish_uptime_email(uuid,uuid,integer) TO sentinel_app;
