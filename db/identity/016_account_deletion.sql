-- People can delete their own account, and slow password guessing is limited for each account.
-- Everything here can run twice: a failed deployment returns to the previous version by removing this version's row.

-- Wrong passwords in the last day. The key is a keyed hash, so a copy of this table does not hold addresses.
CREATE TABLE IF NOT EXISTS password_failures (
  bucket char(64) PRIMARY KEY CHECK (bucket ~ '^[a-f0-9]{64}$'),
  started_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL CHECK (attempts >= 0),
  -- The same for every browser that tried this address, so a password reset can clear them together.
  address_key char(64) CHECK (address_key ~ '^[a-f0-9]{64}$')
);
CREATE INDEX IF NOT EXISTS password_failures_address_idx ON password_failures(address_key);
CREATE INDEX IF NOT EXISTS password_failures_started_idx ON password_failures(started_at);

-- What deleting this account would remove. It also takes the locks that keep the answer true until the transaction ends.
-- Refusals carry a code in HINT and the workspace name in DETAIL; server/identity/account-deletion.ts turns them into words.
CREATE OR REPLACE FUNCTION plan_account_deletion(p_user_id text,p_installation uuid)
RETURNS TABLE(workspace_id uuid,workspace_name text,deletes boolean,members integer,events integer,cases integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE mine record; others integer; admins integer;
BEGIN
  PERFORM set_config('app.workspace_id',p_installation::text,true);
  PERFORM 1 FROM public.workspaces w WHERE w.id=p_installation;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='installation_unknown'; END IF;
  FOR mine IN SELECT m.workspace_id AS id,m.role,m.active FROM sentinel_identity.memberships m WHERE m.user_id=p_user_id ORDER BY m.workspace_id LOOP
    PERFORM set_config('app.workspace_id',mine.id::text,true);
    -- Holds back role changes and new invitations.
    PERFORM pg_advisory_xact_lock(728240039,hashtext(mine.id::text));
    SELECT count(*),count(*) FILTER (WHERE m.role='admin') INTO others,admins FROM sentinel_identity.memberships m WHERE m.workspace_id=mine.id AND m.user_id<>p_user_id AND m.active;
    IF others=0 AND mine.active THEN
      -- The lock every write to a workspace takes first, so a delivery in progress finishes before this starts.
      PERFORM pg_advisory_xact_lock(hashtextextended(mine.id::text,74203031));
      -- This row lock is what stops an accepted invitation from adding someone; whoever got in before it is counted now.
      PERFORM 1 FROM public.workspaces w WHERE w.id=mine.id FOR UPDATE;
      SELECT count(*),count(*) FILTER (WHERE m.role='admin') INTO others,admins FROM sentinel_identity.memberships m WHERE m.workspace_id=mine.id AND m.user_id<>p_user_id AND m.active;
    END IF;
    SELECT w.name INTO workspace_name FROM public.workspaces w WHERE w.id=mine.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='workspace_unreadable'; END IF;
    -- Someone who was already removed from a workspace has no say over it.
    deletes:=others=0 AND mine.active;
    IF mine.active AND mine.role='admin' AND others>0 AND admins=0 THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='only_administrator',DETAIL=workspace_name; END IF;
    IF deletes AND mine.id=p_installation THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='installation_workspace',DETAIL=workspace_name; END IF;
    workspace_id:=mine.id; members:=others;
    SELECT count(*) INTO events FROM public.events e WHERE e.workspace_id=mine.id;
    SELECT count(*) INTO cases FROM public.cases c WHERE c.workspace_id=mine.id;
    RETURN NEXT;
  END LOOP;
END $$;

-- Deletes the account and exactly the workspaces in p_approved. Anything else than the current plan is refused.
-- Returns whether the security log could record it. Only the operator tool and delete_own_account() can call this.
CREATE OR REPLACE FUNCTION erase_account(p_user_id text,p_installation uuid,p_approved uuid[],p_action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE address text; planned uuid[]; staying uuid[]; target uuid; tenant text;
BEGIN
  SELECT u.email INTO address FROM sentinel_identity."user" u WHERE u.id=p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='no_account'; END IF;
  SELECT COALESCE(array_agg(p.workspace_id ORDER BY p.workspace_id) FILTER (WHERE p.deletes),'{}'),
         COALESCE(array_agg(p.workspace_id ORDER BY p.workspace_id) FILTER (WHERE NOT p.deletes),'{}')
    INTO planned,staying FROM sentinel_identity.plan_account_deletion(p_user_id,p_installation) p;
  IF planned IS DISTINCT FROM (SELECT COALESCE(array_agg(a ORDER BY a),'{}') FROM unnest(p_approved) a) THEN
    RAISE EXCEPTION 'Account deletion refused' USING HINT='changed';
  END IF;

  FOREACH target IN ARRAY planned LOOP
    PERFORM set_config('app.workspace_id',target::text,true);
    -- Children first. Rows that belong to these rows go with them.
    FOREACH tenant IN ARRAY ARRAY['case_activity','cases','findings','events','audit_entries','collector_credentials','endpoint_enrolments','endpoint_credentials','endpoint_processes','endpoints',
      'uptime_monitors','uptime_reads','uptime_email_days','ai_requests','ai_days','ai_settings','finding_alerts','finding_alert_reads','finding_email_days'] LOOP
      EXECUTE format('DELETE FROM public.%I WHERE workspace_id=$1',tenant) USING target;
    END LOOP;
    DELETE FROM sentinel_identity.auth_failure_origins o WHERE o.workspace_id=target;
    -- A report by someone else stays with its author; it only loses the link to this workspace.
    UPDATE sentinel_identity.bug_reports b SET workspace_id=NULL WHERE b.workspace_id=target;
    UPDATE sentinel_identity.open_signups o SET workspace_id=NULL,provisioned_at=NULL WHERE o.workspace_id=target;
    DELETE FROM sentinel_identity.memberships m WHERE m.workspace_id=target;
    -- Any table missing from the list above still points here, which makes this statement fail and undoes everything.
    DELETE FROM public.workspaces w WHERE w.id=target;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='workspace_unreadable'; END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(74203034);
  FOREACH target IN ARRAY staying LOOP
    PERFORM set_config('app.workspace_id',target::text,true);
    DELETE FROM public.uptime_reads r WHERE r.workspace_id=target AND r.user_id=p_user_id;
    DELETE FROM public.finding_alert_reads r WHERE r.workspace_id=target AND r.user_id=p_user_id;
    DELETE FROM public.ai_requests r WHERE r.workspace_id=target AND r.user_id=p_user_id;
    DELETE FROM public.ai_days r WHERE r.workspace_id=target AND r.user_id=p_user_id;
    UPDATE public.cases c SET assignee_id=NULL WHERE c.workspace_id=target AND c.assignee_id=p_user_id;
  END LOOP;
  -- Any workspace that once invited this address logged it. The entry stays, without the address. Forced row-level
  -- security can hide other workspaces from this role, so each one is visited by its own id.
  FOR target IN SELECT w.id FROM public.workspaces w UNION SELECT d.workspace_id FROM sentinel_identity.workspace_directory d UNION SELECT m.workspace_id FROM sentinel_identity.memberships m LOOP
    PERFORM set_config('app.workspace_id',target::text,true);
    UPDATE public.audit_entries a SET details=jsonb_set(a.details,'{email}','"deleted account"') WHERE a.workspace_id=target AND lower(a.details->>'email')=address;
  END LOOP;

  -- From here a sign-in by this person has to wait. Every sign-in takes this lock before it needs the account row, so
  -- taking both in that order cannot deadlock, and everyone else waits only for the few statements below.
  PERFORM pg_advisory_xact_lock(728240035);
  PERFORM 1 FROM sentinel_identity."user" u WHERE u.id=p_user_id FOR UPDATE;
  IF staying IS DISTINCT FROM (SELECT COALESCE(array_agg(m.workspace_id ORDER BY m.workspace_id),'{}') FROM sentinel_identity.memberships m WHERE m.user_id=p_user_id) THEN
    RAISE EXCEPTION 'Account deletion refused' USING HINT='changed';
  END IF;
  DELETE FROM sentinel_identity.signup_invites i WHERE i.email=address OR (i.issued_by=p_user_id AND i.redeemed_at IS NULL);
  DELETE FROM sentinel_identity.verification v WHERE strpos(v.value,p_user_id)>0;
  DELETE FROM sentinel_identity."user" u WHERE u.id=p_user_id;
  -- Holds the random account number only. Security entries are kept for 365 days, as the privacy notice says.
  BEGIN
    INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES (p_action,p_user_id,true);
  EXCEPTION WHEN raise_exception THEN
    -- A full security log must not keep someone's data here.
    RETURN false;
  END;
  RETURN true;
END $$;

-- The two functions the application may call. The database checks the session itself, so a mistake in the application
-- cannot delete an account whose owner did not just use their authenticator.
CREATE OR REPLACE FUNCTION require_own_recent_session(p_user_id text,p_session_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  PERFORM 1 FROM sentinel_identity.session s JOIN sentinel_identity."user" u ON u.id=s."userId"
   WHERE s.id=p_session_id AND s."userId"=p_user_id AND u."emailVerified" AND u."twoFactorEnabled"
     AND s."expiresAt">statement_timestamp() AND s."mfaVerifiedAt">statement_timestamp()-interval '5 minutes';
  IF NOT FOUND THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='not_recent'; END IF;
  -- One at a time. Others are told to try again instead of waiting on the few connections that sign-ins need.
  IF NOT pg_try_advisory_xact_lock(728240037) THEN RAISE EXCEPTION 'Account deletion refused' USING HINT='busy'; END IF;
END $$;

CREATE OR REPLACE FUNCTION preview_own_account_deletion(p_user_id text,p_session_id text,p_installation uuid)
RETURNS TABLE(workspace_id uuid,workspace_name text,deletes boolean,members integer,events integer,cases integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  PERFORM sentinel_identity.require_own_recent_session(p_user_id,p_session_id);
  -- Someone who was removed from a workspace may not see its name or size any more.
  RETURN QUERY SELECT p.* FROM sentinel_identity.plan_account_deletion(p_user_id,p_installation) p
   WHERE EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_user_id AND m.workspace_id=p.workspace_id AND m.active);
END $$;

CREATE OR REPLACE FUNCTION delete_own_account(p_user_id text,p_session_id text,p_installation uuid,p_approved uuid[]) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  PERFORM sentinel_identity.require_own_recent_session(p_user_id,p_session_id);
  RETURN sentinel_identity.erase_account(p_user_id,p_installation,p_approved,'account.deleted');
END $$;

REVOKE ALL ON FUNCTION plan_account_deletion(text,uuid), erase_account(text,uuid,uuid[],text), require_own_recent_session(text,text), preview_own_account_deletion(text,text,uuid), delete_own_account(text,text,uuid,uuid[]) FROM PUBLIC;
