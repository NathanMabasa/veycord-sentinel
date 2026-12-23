-- One noisy workspace could use up the shared 500 emails a day and silence everyone else's outage alerts. The first
-- five alerts a day of every workspace now go out until 1,500 in all, which protects the sender that sign-in emails share. Same signature as 014, so existing grants carry over.
CREATE OR REPLACE FUNCTION public.claim_uptime_emails(p_limit integer) RETURNS TABLE(
  workspace_key uuid, alert_id uuid, alert_kind text, monitor_host text, outage_started timestamptz, outage_ended timestamptz, outage_reason text, outage_status integer, certificate_expires timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  a public.uptime_alerts%ROWTYPE;
  v_total bigint;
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
      SELECT COALESCE(sum(e.sent), 0) INTO v_total FROM public.uptime_email_days e WHERE e.day = v_today;
      v_allowed := (v_total < 500
        OR v_total < 1500 AND COALESCE((SELECT e.sent FROM public.uptime_email_days e WHERE e.day = v_today AND e.workspace_id = a.workspace_id), 0) < 5)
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

-- Changes to who can enter a workspace belong in the log its administrators can read.
ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_action_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_action_check
  CHECK (action IN ('events.ingested','case.created','case.updated','case.reported','retention.applied','limits.updated','collector.issued','collector.revoked','finding.triaged','endpoint.code_issued','endpoint.enrolled','endpoint.approved','endpoint.revoked','uptime.added','uptime.removed','member.invited','member.invite_cancelled','member.changed','member.removed'));

-- Strangers could fill the shared limit for a website and lock its owner out. Everyone may now always watch one page of
-- a website; only further pages count against the limit. The rest is unchanged from 014.
CREATE OR REPLACE FUNCTION public.add_uptime_monitor(p_id uuid, p_url text, p_host text, p_actor text) RETURNS text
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
     OR (EXISTS (SELECT 1 FROM public.uptime_monitors m WHERE m.host = p_host AND m.workspace_id = v_workspace)
         AND (SELECT count(*) FROM public.uptime_monitors m WHERE m.host = p_host) >= 25) THEN RETURN 'host_limit'; END IF;
  INSERT INTO public.uptime_monitors (id, workspace_id, url, host) VALUES (p_id, v_workspace, p_url, p_host);
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'uptime.added', 'user', p_id, jsonb_build_object('actorId', p_actor, 'host', p_host));
  RETURN 'added';
END
$$;
