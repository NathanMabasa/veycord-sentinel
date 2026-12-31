-- Tells administrators when an app stops reporting, because silence looks the same as safety. Three alerts, shown under
-- the bell and emailed like a finding, with the same daily limits: an app went quiet, its key ends within a week, its key
-- has ended. Contact is the last time the app used a key, not the last stored event: a workspace that is nearly full
-- acknowledges some events without keeping them, and an app can send events with a wrong clock.
--
-- How long an app may be quiet depends on the seven days before its last contact. One that sent something every day is
-- reported after a day. One that sent on four to six days is reported after three, so that a shop that is closed at the
-- weekend is not. Any other is reported after seven, and at most once in 30 days.
--
-- The caller chooses nothing and learns only which workspaces have something new.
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
             (array_agg(c.expires_at - c.created_at ORDER BY c.expires_at DESC) FILTER (WHERE c.revoked_at IS NULL))[1] AS lasts
        FROM public.collector_credentials c GROUP BY c.workspace_id, c.source
    ), due AS (
      -- Someone who picks a key for a week or less knows that it ends soon.
      SELECT a.workspace_id, a.source, 'VC-KEY-ENDING' AS rule, 'medium' AS severity, a.ends AS moment
        FROM apps a WHERE a.contact IS NOT NULL AND a.ends > v_now AND a.ends <= v_now + interval '7 days' AND a.lasts > interval '8 days'
      UNION ALL
      SELECT a.workspace_id, a.source, 'VC-KEY-ENDED', 'high', a.ends
        FROM apps a WHERE a.contact IS NOT NULL AND a.ends <= v_now AND a.ends > v_now - interval '1 day'
      UNION ALL
      -- Only for a week after it became news, so apps that stopped long ago are not reported when this starts.
      SELECT a.workspace_id, a.source, 'VC-APP-QUIET', CASE WHEN active.days = 7 THEN 'high' ELSE 'medium' END, a.contact
        FROM apps a
       CROSS JOIN LATERAL (
         SELECT count(*) AS days FROM generate_series(0, 6) d WHERE EXISTS (
           SELECT 1 FROM public.events e WHERE e.workspace_id = a.workspace_id AND e.source = a.source
              AND e.timestamp > a.contact - make_interval(days => d + 1) AND e.timestamp <= a.contact - make_interval(days => d) + interval '1 minute')
       ) active
       CROSS JOIN LATERAL (SELECT CASE WHEN active.days = 7 THEN interval '1 day' WHEN active.days >= 4 THEN interval '3 days' ELSE interval '7 days' END AS allowed) wait
       WHERE a.ends > v_now AND a.contact < v_now - interval '1 day' AND a.contact > v_now - interval '14 days'
         AND a.contact < v_now - wait.allowed AND a.contact > v_now - wait.allowed - interval '7 days'
    )
    SELECT d.*, w.finding_email_level AS level, seen.id AS seen_id, seen.email_state, seen.last_seen_at
      FROM due d JOIN public.workspaces w ON w.id = d.workspace_id
      -- The moment names the silence or the key, so each is reported once.
      LEFT JOIN LATERAL (
        SELECT x.id, x.email_state, x.last_seen_at FROM public.finding_alerts x
         WHERE x.workspace_id = d.workspace_id AND x.rule_id = d.rule AND x.source = d.source AND x.first_seen_at = d.moment LIMIT 1
      ) seen ON true
     WHERE seen.id IS NULL OR (seen.email_state IN ('skipped','failed') AND seen.last_seen_at < v_now - interval '1 hour')
  LOOP
    v_wanted := r.level = 'medium' OR (r.level = 'high' AND r.severity = 'high');
    IF r.seen_id IS NOT NULL THEN
      -- As for storage: an email that a daily limit held back is tried again each hour while this lasts.
      CONTINUE WHEN NOT v_wanted;
      UPDATE public.finding_alerts a SET email_state = 'pending', email_attempts = 0, email_lease_until = NULL, last_seen_at = date_trunc('milliseconds', v_now)
       WHERE a.workspace_id = r.workspace_id AND a.id = r.seen_id;
    ELSE
      CONTINUE WHEN r.rule = 'VC-APP-QUIET' AND r.severity = 'medium' AND EXISTS (
        SELECT 1 FROM public.finding_alerts x WHERE x.workspace_id = r.workspace_id AND x.rule_id = r.rule AND x.source = r.source
           AND x.severity = 'medium' AND x.created_at > v_now - interval '30 days');
      INSERT INTO public.finding_alerts (id, workspace_id, rule_id, name, severity, source, first_seen_at, finding_count, email_state)
      VALUES (gen_random_uuid(), r.workspace_id, r.rule, CASE r.rule WHEN 'VC-APP-QUIET' THEN 'An app went quiet' WHEN 'VC-KEY-ENDING' THEN 'An app key ends soon' ELSE 'An app key has ended' END,
              r.severity, r.source, r.moment, 1, CASE WHEN v_wanted THEN 'pending' ELSE 'skipped' END);
    END IF;
    v_changed := v_changed || r.workspace_id;
  END LOOP;
  RETURN QUERY SELECT DISTINCT changed.id FROM unnest(v_changed) AS changed(id);
END
$$;
REVOKE ALL ON FUNCTION public.raise_connection_alerts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.raise_connection_alerts() TO sentinel_app;
