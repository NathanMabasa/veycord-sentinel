-- Tells administrators when an app stops reporting, because silence looks the same as safety. Three alerts, shown under
-- the bell and emailed like a finding, with a daily limit of their own: an app went quiet, its key ends within a week, the
-- key it last used has ended. Contact is the last time the app used a key, not the last stored event: a workspace that is nearly full
-- acknowledges some events without keeping them, and an app can send events with a wrong clock.
--
-- How long an app may be quiet depends on the seven days before its last contact. One that sent something every day is
-- reported after 36 hours, because a daily job does not run at the same minute. One that sent on four to six days is
-- reported after three days, so that a shop that is closed at the weekend is not. Any other is reported after seven, and
-- at most once in 30 days. A new key starts the wait again, so nobody is told off while installing it.
--
-- The caller chooses nothing and learns only which workspaces have something new.
ALTER TABLE finding_alerts ADD COLUMN email_retry_at timestamptz;
CREATE INDEX finding_alerts_episode_idx ON finding_alerts (workspace_id, source, rule_id, first_seen_at);
ALTER TABLE finding_email_days ADD COLUMN connections integer NOT NULL DEFAULT 0 CHECK (connections >= 0);
ALTER TABLE finding_email_days DROP CONSTRAINT finding_email_days_sent_check;
ALTER TABLE finding_email_days ADD CONSTRAINT finding_email_days_sent_check CHECK (sent >= 0);

CREATE FUNCTION public.raise_connection_alerts() RETURNS TABLE(workspace_key uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_wanted boolean;
  v_changed uuid[] := '{}';
  r record;
BEGIN
  -- Only one server looks at a time. No workspace lock is needed, because nothing else writes these three rules.
  IF NOT pg_try_advisory_xact_lock(74203040) THEN RETURN; END IF;
  FOR r IN
    WITH apps AS (
      SELECT c.workspace_id, c.source, max(c.window_start) AS contact,
             max(c.expires_at) FILTER (WHERE c.revoked_at IS NULL) AS ends,
             (array_agg(c.expires_at - c.created_at ORDER BY c.expires_at DESC) FILTER (WHERE c.revoked_at IS NULL))[1] AS lasts,
             -- The key the app uses, which can have ended while its replacement was never installed. Null when it was cancelled.
             (array_agg(CASE WHEN c.revoked_at IS NULL THEN c.expires_at END ORDER BY c.window_start DESC NULLS LAST, c.expires_at DESC))[1] AS used_ends,
             GREATEST(max(c.window_start), max(c.created_at) FILTER (WHERE c.revoked_at IS NULL AND c.expires_at > v_now)) AS since
        FROM public.collector_credentials c GROUP BY c.workspace_id, c.source
    ), due AS (
      -- Someone who picks a key for a week or less knows that it ends soon.
      SELECT a.workspace_id, a.source, 'VC-KEY-ENDING' AS rule, 'medium' AS severity, a.ends AS moment, false AS rare
        FROM apps a WHERE a.contact IS NOT NULL AND a.ends > v_now AND a.ends <= v_now + interval '7 days' AND a.lasts > interval '8 days'
      UNION ALL
      SELECT a.workspace_id, a.source, 'VC-KEY-ENDED', 'high', a.used_ends, false
        FROM apps a WHERE a.contact IS NOT NULL AND a.used_ends <= v_now AND a.used_ends > v_now - interval '7 days'
      UNION ALL
      -- Only for a week after it became news, so apps that stopped long ago are not reported when this starts.
      SELECT a.workspace_id, a.source, 'VC-APP-QUIET', CASE WHEN active.days = 7 THEN 'high' ELSE 'medium' END, a.contact, active.days < 4
        FROM apps a
       CROSS JOIN LATERAL (
         SELECT count(*) AS days FROM generate_series(0, 6) d WHERE EXISTS (
           SELECT 1 FROM public.events e WHERE e.workspace_id = a.workspace_id AND e.source = a.source
              AND e.timestamp > a.contact + interval '1 minute' - make_interval(days => d + 1) AND e.timestamp <= a.contact + interval '1 minute' - make_interval(days => d))
       ) active
       CROSS JOIN LATERAL (SELECT CASE WHEN active.days = 7 THEN interval '36 hours' WHEN active.days >= 4 THEN interval '3 days' ELSE interval '7 days' END AS allowed) wait
       WHERE a.ends > v_now AND a.contact IS NOT NULL AND a.since < v_now - interval '36 hours' AND a.since > v_now - interval '14 days'
         AND a.since < v_now - wait.allowed AND a.since > v_now - wait.allowed - interval '7 days'
    )
    SELECT d.*, w.finding_email_level AS level, seen.id AS seen_id
      FROM due d JOIN public.workspaces w ON w.id = d.workspace_id
      -- The moment names the silence or the key, so each is reported once.
      LEFT JOIN LATERAL (
        SELECT x.id, x.email_state, x.email_lease_until, GREATEST(x.last_seen_at, x.email_retry_at) AS tried_at FROM public.finding_alerts x
         WHERE x.workspace_id = d.workspace_id AND x.rule_id = d.rule AND x.source = d.source AND x.first_seen_at = d.moment LIMIT 1
      ) seen ON true
     WHERE seen.id IS NULL OR (seen.email_state <> 'sent' AND seen.tried_at < v_now - interval '1 hour' AND (seen.email_lease_until IS NULL OR seen.email_lease_until < v_now))
  LOOP
    v_wanted := r.level = 'medium' OR (r.level = 'high' AND r.severity = 'high');
    IF r.seen_id IS NOT NULL THEN
      -- An email that a limit held back, or that was not sent because the server stopped, is tried again each hour while
      -- this lasts. The time shown under the bell stays, so an alert that someone has read does not become new again.
      CONTINUE WHEN NOT v_wanted;
      UPDATE public.finding_alerts a SET email_state = 'pending', email_attempts = 0, email_lease_until = NULL, email_retry_at = v_now
       WHERE a.workspace_id = r.workspace_id AND a.id = r.seen_id;
    ELSE
      CONTINUE WHEN r.rare AND EXISTS (
        SELECT 1 FROM public.finding_alerts x WHERE x.workspace_id = r.workspace_id AND x.rule_id = r.rule AND x.source = r.source
           AND x.severity = 'medium' AND x.created_at > v_now - interval '30 days');
      INSERT INTO public.finding_alerts (id, workspace_id, rule_id, name, severity, source, first_seen_at, finding_count, email_state)
      VALUES (gen_random_uuid(), r.workspace_id, r.rule, CASE r.rule WHEN 'VC-APP-QUIET' THEN 'An app went quiet' WHEN 'VC-KEY-ENDING' THEN 'An app key ends soon' ELSE 'An app key has ended' END,
              r.severity, r.source, r.moment, 1, CASE WHEN v_wanted THEN 'pending' ELSE 'skipped' END);
      v_changed := v_changed || r.workspace_id;
    END IF;
  END LOOP;
  DELETE FROM public.finding_alerts a WHERE a.workspace_id = ANY(v_changed) AND a.last_seen_at < v_now - interval '90 days';
  RETURN QUERY SELECT DISTINCT changed.id FROM unnest(v_changed) AS changed(id);
END
$$;
REVOKE ALL ON FUNCTION public.raise_connection_alerts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.raise_connection_alerts() TO sentinel_app;

-- As in 019, with an allowance apart for these three: 5 a day for a workspace and 300 for the installation. One host that
-- fails can silence a dozen apps, and that must not hold back the email about an attack. Findings also go first.
CREATE OR REPLACE FUNCTION public.claim_finding_emails(p_limit integer) RETURNS TABLE(
  workspace_key uuid, alert_id uuid, alert_rule text, alert_name text, alert_severity text, alert_source text, first_seen timestamptz, found integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  a public.finding_alerts%ROWTYPE;
  v_today date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_total bigint;
  v_level text;
  v_allowed boolean;
  v_connection boolean;
  v_given integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(74203035);
  FOR a IN SELECT * FROM public.finding_alerts p
     WHERE (p.last_seen_at > clock_timestamp() - interval '1 hour' OR p.email_retry_at > clock_timestamp() - interval '1 hour') AND p.email_attempts < 3
       AND p.email_state IN ('pending','sending') AND (p.email_lease_until IS NULL OR p.email_lease_until < clock_timestamp())
     ORDER BY p.rule_id IN ('VC-APP-QUIET','VC-KEY-ENDING','VC-KEY-ENDED'), p.severity, p.last_seen_at LIMIT 500 FOR UPDATE SKIP LOCKED
  LOOP
    EXIT WHEN v_given >= LEAST(GREATEST(p_limit, 1), 20);
    -- Asked again here, because the setting may have changed since the alert was raised.
    SELECT w.finding_email_level INTO v_level FROM public.workspaces w WHERE w.id = a.workspace_id;
    v_allowed := v_level = 'medium' OR (v_level = 'high' AND a.severity = 'high');
    v_connection := a.rule_id IN ('VC-APP-QUIET','VC-KEY-ENDING','VC-KEY-ENDED');
    IF v_allowed AND a.email_attempts = 0 AND v_connection THEN
      v_allowed := (SELECT COALESCE(sum(e.connections), 0) FROM public.finding_email_days e WHERE e.day = v_today) < 300;
      IF v_allowed THEN
        INSERT INTO public.finding_email_days AS e (workspace_id, day, sent, connections) VALUES (a.workspace_id, v_today, 0, 1)
        ON CONFLICT (day, workspace_id) DO UPDATE SET connections = e.connections + 1 WHERE e.connections < 5;
        v_allowed := FOUND;
        DELETE FROM public.finding_email_days e WHERE e.workspace_id = a.workspace_id AND e.day < v_today - 7;
      END IF;
    ELSIF v_allowed AND a.email_attempts = 0 THEN
      SELECT COALESCE(sum(e.sent), 0) INTO v_total FROM public.finding_email_days e WHERE e.day = v_today;
      v_allowed := v_total < 500
        OR (v_total < 1000 AND COALESCE((SELECT e.sent FROM public.finding_email_days e WHERE e.day = v_today AND e.workspace_id = a.workspace_id), 0) < 3);
      v_allowed := v_allowed AND (SELECT count(*) FROM public.finding_alerts o WHERE o.workspace_id = a.workspace_id AND o.source = a.source AND o.email_attempts > 0
        AND o.rule_id NOT IN ('VC-APP-QUIET','VC-KEY-ENDING','VC-KEY-ENDED')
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
