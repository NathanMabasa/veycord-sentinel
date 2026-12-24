-- Veycord AI. Off for every workspace until an administrator turns it on. The application reads these tables and changes
-- them only through the functions below, so the limits hold even if the application misbehaves.
CREATE TABLE ai_settings (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id),
  enabled boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

-- One row per request. The answer is kept as the model wrote it, with labels such as "Person 1" in place of real names.
CREATE TABLE ai_requests (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  user_id varchar(128) NOT NULL,
  kind varchar(16) NOT NULL CHECK (kind IN ('explain','spread','gaps','report','case','briefing')),
  subject_id uuid,
  style varchar(16) NOT NULL CHECK (style IN ('plain','technical')),
  facts_hash char(64) NOT NULL CHECK (facts_hash ~ '^[0-9a-f]{64}$'),
  state varchar(16) NOT NULL DEFAULT 'running' CHECK (state IN ('running','allowed','blocked','failed')),
  reason varchar(24) CHECK (reason IN ('evidence','unsafe','shape','unavailable','switched_off')),
  hidden integer NOT NULL DEFAULT 0 CHECK (hidden BETWEEN 0 AND 10000),
  removed integer NOT NULL DEFAULT 0 CHECK (removed BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  answer jsonb CHECK (octet_length(answer::text) <= 12288),
  PRIMARY KEY (workspace_id, id),
  CHECK ((state = 'allowed') = (answer IS NOT NULL))
);
CREATE INDEX ai_requests_answer_idx ON ai_requests (workspace_id, kind, subject_id, style, facts_hash) WHERE state = 'allowed';
CREATE INDEX ai_requests_time_idx ON ai_requests (workspace_id, created_at DESC, id);
CREATE INDEX ai_requests_running_idx ON ai_requests (created_at) WHERE state = 'running';

-- Counted apart from the requests, so clearing those never hands out a new allowance.
CREATE TABLE ai_days (
  day date NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  user_id varchar(128) NOT NULL,
  used integer NOT NULL CHECK (used > 0),
  PRIMARY KEY (day, workspace_id, user_id)
);

-- "What else did this address do?" would otherwise read every event of the last month.
CREATE INDEX events_workspace_address_time_idx ON events (workspace_id, src_ip, timestamp) WHERE src_ip IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_settings','ai_requests','ai_days'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY workspace_isolation ON %I USING (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid) WITH CHECK (workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid)', t);
  END LOOP;
END
$$;
GRANT SELECT ON ai_settings, ai_requests, ai_days TO sentinel_app;

ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_action_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_action_check
  CHECK (action IN ('events.ingested','case.created','case.updated','case.reported','retention.applied','limits.updated','collector.issued','collector.revoked','finding.triaged','endpoint.code_issued','endpoint.enrolled','endpoint.approved','endpoint.revoked','uptime.added','uptime.removed','member.invited','member.invite_cancelled','member.changed','member.removed','ai.enabled','ai.disabled'));

CREATE FUNCTION public.set_ai_enabled(p_enabled boolean, p_actor text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := public.endpoint_admin_workspace(p_actor);
  v_maximum integer;
BEGIN
  IF v_workspace IS NULL OR p_enabled IS NULL THEN RETURN 'denied'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  IF p_enabled = COALESCE((SELECT s.enabled FROM public.ai_settings s WHERE s.workspace_id = v_workspace), false) THEN RETURN 'done'; END IF;
  SELECT w.max_audit_entries INTO v_maximum FROM public.workspaces w WHERE w.id = v_workspace FOR NO KEY UPDATE;
  -- Turning it off works with a full audit log. Each "off" needed an "on", so the overshoot is bounded.
  IF p_enabled AND (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum THEN RETURN 'limit'; END IF;
  INSERT INTO public.ai_settings (workspace_id, enabled) VALUES (v_workspace, p_enabled)
  ON CONFLICT (workspace_id) DO UPDATE SET enabled = EXCLUDED.enabled, changed_at = now();
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, CASE WHEN p_enabled THEN 'ai.enabled' ELSE 'ai.disabled' END, 'user', NULL, jsonb_build_object('actorId', p_actor));
  RETURN 'done';
END
$$;

-- Takes one answer from the allowance before anything is sent. Per UTC day: 25 for a person, 50 for a workspace and 120
-- altogether, chosen to fit the free daily amount. The last 30 are kept for workspaces that have had fewer than 3.
CREATE FUNCTION public.claim_ai_request(p_id uuid, p_actor text, p_kind text, p_subject uuid, p_style text, p_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, sentinel_identity, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_recent timestamptz;
  v_person integer; v_team bigint; v_total bigint;
BEGIN
  -- Held for a few short statements, so requests that arrive together are counted one after the other. Deleting an
  -- account takes it too, and membership is checked after it, so no request can appear for someone already deleted.
  PERFORM pg_advisory_xact_lock(74203034);
  IF v_workspace IS NULL OR p_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM sentinel_identity.memberships m WHERE m.workspace_id = v_workspace AND m.user_id = p_actor AND m.active = true
  ) THEN RETURN 'denied'; END IF;
  IF NOT COALESCE((SELECT s.enabled FROM public.ai_settings s WHERE s.workspace_id = v_workspace), false) THEN RETURN 'off'; END IF;
  v_recent := clock_timestamp() - interval '1 minute';
  IF EXISTS (SELECT 1 FROM public.ai_requests r WHERE r.workspace_id = v_workspace AND r.user_id = p_actor AND r.state = 'running' AND r.created_at > v_recent)
     OR (SELECT count(*) FROM public.ai_requests r WHERE r.workspace_id = v_workspace AND r.state = 'running' AND r.created_at > v_recent) >= 3
     OR (SELECT count(*) FROM public.ai_requests r WHERE r.state = 'running' AND r.created_at > v_recent) >= 20 THEN RETURN 'busy'; END IF;
  SELECT COALESCE(sum(d.used) FILTER (WHERE d.workspace_id = v_workspace AND d.user_id = p_actor), 0),
         COALESCE(sum(d.used) FILTER (WHERE d.workspace_id = v_workspace), 0), COALESCE(sum(d.used), 0)
    INTO v_person, v_team, v_total FROM public.ai_days d WHERE d.day = v_today;
  IF v_person >= 25 THEN RETURN 'person_limit'; END IF;
  IF v_team >= 50 THEN RETURN 'workspace_limit'; END IF;
  IF v_total >= 120 OR (v_total >= 90 AND v_team >= 3) THEN RETURN 'service_limit'; END IF;
  INSERT INTO public.ai_days AS d (day, workspace_id, user_id, used) VALUES (v_today, v_workspace, p_actor, 1)
  ON CONFLICT (day, workspace_id, user_id) DO UPDATE SET used = d.used + 1;
  INSERT INTO public.ai_requests (id, workspace_id, user_id, kind, subject_id, style, facts_hash) VALUES (p_id, v_workspace, p_actor, p_kind, p_subject, p_style, p_hash);
  DELETE FROM public.ai_requests r WHERE r.workspace_id = v_workspace AND r.created_at < clock_timestamp() - interval '30 days';
  DELETE FROM public.ai_days d WHERE d.workspace_id = v_workspace AND d.day < v_today - 7;
  RETURN 'claimed';
END
$$;

-- False means the answer must not be shown, for example because AI was turned off while it was being written.
CREATE FUNCTION public.finish_ai_request(p_id uuid, p_actor text, p_state text, p_reason text, p_hidden integer, p_removed integer, p_answer jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_enabled boolean;
BEGIN
  -- Locked, so turning AI off either happens before this and hides the answer, or waits for it.
  SELECT s.enabled INTO v_enabled FROM public.ai_settings s WHERE s.workspace_id = v_workspace FOR SHARE;
  IF NOT COALESCE(v_enabled, false) THEN p_state := 'failed'; p_reason := 'switched_off'; p_answer := NULL; END IF;
  UPDATE public.ai_requests r SET state = p_state, reason = p_reason, answer = p_answer, hidden = LEAST(p_hidden, 10000), removed = LEAST(p_removed, 10000)
   WHERE r.workspace_id = v_workspace AND r.id = p_id AND r.user_id = p_actor AND r.state = 'running';
  RETURN FOUND AND p_state = 'allowed';
END
$$;

REVOKE ALL ON FUNCTION public.set_ai_enabled(boolean,text), public.claim_ai_request(uuid,text,text,uuid,text,text), public.finish_ai_request(uuid,text,text,text,integer,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_ai_enabled(boolean,text), public.claim_ai_request(uuid,text,text,uuid,text,text), public.finish_ai_request(uuid,text,text,text,integer,integer,jsonb) TO sentinel_app;
