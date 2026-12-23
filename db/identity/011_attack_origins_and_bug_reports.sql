-- Country-level counts of refused sign-in and authenticator attempts, and in-app bug reports.
-- No addresses are stored: the gateway resolves a country in-process and discards the address.

-- workspace_id is the workspace of the account that was targeted. Attempts against unknown accounts or accounts
-- with no membership belong to no workspace and are not stored. ZZ means the country could not be resolved.
CREATE TABLE auth_failure_origins (
  day date NOT NULL,
  workspace_id uuid NOT NULL,
  country char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  failures integer NOT NULL CHECK (failures > 0),
  CONSTRAINT auth_failure_origins_key UNIQUE (day, workspace_id, country)
);
CREATE INDEX auth_failure_origins_workspace_day_idx ON auth_failure_origins(workspace_id, day);

-- Returns false when the row cap refused a new key, so the caller can raise an alert.
CREATE FUNCTION record_auth_failure(p_user_id text, p_email text, p_country text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE today date := (statement_timestamp() AT TIME ZONE 'UTC')::date; target text; code char(2); at_cap boolean; added integer;
BEGIN
  code := CASE WHEN p_country ~ '^[A-Z]{2}$' THEN p_country ELSE 'ZZ' END;
  target := p_user_id;
  IF target IS NULL AND p_email IS NOT NULL AND length(p_email) <= 254 THEN
    SELECT id INTO target FROM sentinel_identity."user" WHERE email = lower(trim(p_email));
  END IF;
  -- Rows grow with days x workspaces x countries, never with attempts. The cap is a backstop for a long outage of
  -- the retention sweep. It reads the planner's row estimate, not count(*), so a credential-stuffing run does not
  -- turn each refused sign-in into a table scan. At the cap, keys that already exist keep counting.
  at_cap := COALESCE((SELECT c.reltuples FROM pg_catalog.pg_class c WHERE c.oid = 'sentinel_identity.auth_failure_origins'::regclass), 0) >= 200000;
  INSERT INTO sentinel_identity.auth_failure_origins AS existing (day, workspace_id, country, failures)
  SELECT today, k.workspace_id, code, 1
    FROM (SELECT m.workspace_id FROM sentinel_identity.memberships m
           WHERE target IS NOT NULL AND m.user_id = target AND m.active = true
           ORDER BY m.workspace_id LIMIT 20) k
   WHERE NOT at_cap
      OR EXISTS (SELECT 1 FROM sentinel_identity.auth_failure_origins o
                  WHERE o.day = today AND o.workspace_id = k.workspace_id AND o.country = code)
  ON CONFLICT ON CONSTRAINT auth_failure_origins_key
  DO UPDATE SET failures = LEAST(existing.failures + 1, 2000000000);
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN NOT at_cap OR added > 0
      OR NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id = target AND m.active = true);
END $$;
REVOKE ALL ON FUNCTION record_auth_failure(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_auth_failure(text,text,text) TO sentinel_identity_app;

-- The workspace comes from the server's authorization of the caller, and membership is checked again here.
CREATE FUNCTION workspace_auth_failure_origins(p_user_id text, p_workspace_id uuid, p_days integer)
RETURNS TABLE(country text, failures bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  SELECT o.country::text, sum(o.failures)::bigint
    FROM sentinel_identity.auth_failure_origins o
   WHERE p_days BETWEEN 1 AND 30
     AND o.workspace_id = p_workspace_id
     AND o.day > (statement_timestamp() AT TIME ZONE 'UTC')::date - p_days
     AND EXISTS (SELECT 1 FROM sentinel_identity.memberships m
                  WHERE m.user_id = p_user_id AND m.workspace_id = p_workspace_id AND m.active = true)
   GROUP BY o.country
   ORDER BY 2 DESC, 1
   LIMIT 250
$$;
REVOKE ALL ON FUNCTION workspace_auth_failure_origins(text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION workspace_auth_failure_origins(text,uuid,integer) TO sentinel_identity_app;

-- Bug reports are plain text written by signed-in users. They are never rendered as HTML.
CREATE TABLE bug_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- Free text can hold personal details, so a report goes with the account that wrote it.
  user_id text REFERENCES "user"(id) ON DELETE CASCADE,
  workspace_id uuid,
  page varchar(32) NOT NULL CHECK (page IN ('overview','url','sources','events','findings','cases','operations','account','other')),
  summary varchar(120) NOT NULL CHECK (char_length(summary) BETWEEN 3 AND 120),
  details varchar(2000) NOT NULL CHECK (char_length(details) <= 2000)
);
CREATE INDEX bug_reports_created_idx ON bug_reports(created_at DESC);
CREATE INDEX bug_reports_user_created_idx ON bug_reports(user_id, created_at);

-- Limits: 5 an hour and 20 a day per account, 200 a day and 5,000 stored for the installation.
CREATE FUNCTION submit_bug_report(p_user_id text, p_workspace_id uuid, p_page text, p_summary text, p_details text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE workspace uuid; created uuid;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM sentinel_identity."user" WHERE id = p_user_id AND "emailVerified") THEN
    RETURN NULL;
  END IF;
  workspace := CASE WHEN EXISTS (SELECT 1 FROM sentinel_identity.memberships
                                  WHERE user_id = p_user_id AND workspace_id = p_workspace_id AND active = true)
                    THEN p_workspace_id END;
  PERFORM pg_advisory_xact_lock(728240041);
  IF (SELECT count(*) FROM sentinel_identity.bug_reports WHERE user_id = p_user_id AND created_at > statement_timestamp() - interval '1 hour') >= 5
     OR (SELECT count(*) FROM sentinel_identity.bug_reports WHERE user_id = p_user_id AND created_at > statement_timestamp() - interval '1 day') >= 20
     OR (SELECT count(*) FROM sentinel_identity.bug_reports WHERE created_at > statement_timestamp() - interval '1 day') >= 200
     OR (SELECT count(*) FROM sentinel_identity.bug_reports) >= 5000 THEN
    RAISE EXCEPTION 'Bug report limit reached' USING ERRCODE = 'P0001', HINT = 'bug_report_limit';
  END IF;
  INSERT INTO sentinel_identity.bug_reports (user_id, workspace_id, page, summary, details)
  VALUES (p_user_id, workspace, p_page, p_summary, p_details)
  RETURNING id INTO created;
  RETURN created;
END $$;
REVOKE ALL ON FUNCTION submit_bug_report(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION submit_bug_report(text,uuid,text,text,text) TO sentinel_identity_app;

-- Read only by the installation owner; the gateway checks ownership and fresh MFA before calling.
CREATE FUNCTION list_bug_reports(p_limit integer)
RETURNS TABLE(id uuid, created_at timestamptz, reporter_name text, reporter_email text, workspace_id uuid, page text, summary text, details text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  SELECT b.id, b.created_at, u.name, u.email, b.workspace_id, b.page::text, b.summary::text, b.details::text
    FROM sentinel_identity.bug_reports b
    LEFT JOIN sentinel_identity."user" u ON u.id = b.user_id
   ORDER BY b.created_at DESC, b.id DESC
   LIMIT LEAST(GREATEST(p_limit, 1), 100)
$$;
REVOKE ALL ON FUNCTION list_bug_reports(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION list_bug_reports(integer) TO sentinel_identity_app;

-- Thirty days of attempt counts and 180 days of bug reports, removed in bounded batches by the periodic sweep.
CREATE FUNCTION purge_dashboard_retention() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE removed integer := 0; batch integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(728240042) THEN RETURN 0; END IF;
  DELETE FROM sentinel_identity.auth_failure_origins
   WHERE ctid IN (SELECT ctid FROM sentinel_identity.auth_failure_origins
                   WHERE day < (statement_timestamp() AT TIME ZONE 'UTC')::date - 30 LIMIT 5000);
  GET DIAGNOSTICS batch = ROW_COUNT; removed := removed + batch;
  DELETE FROM sentinel_identity.bug_reports
   WHERE id IN (SELECT id FROM sentinel_identity.bug_reports
                 WHERE created_at < statement_timestamp() - interval '180 days' ORDER BY created_at LIMIT 1000);
  GET DIAGNOSTICS batch = ROW_COUNT; removed := removed + batch;
  RETURN removed;
END $$;
REVOKE ALL ON FUNCTION purge_dashboard_retention() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_dashboard_retention() TO sentinel_identity_app;
