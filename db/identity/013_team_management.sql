-- Lets administrators see and undo who can enter their workspace, and keeps the security log from filling up.
-- Everything here can run twice: a failed deployment returns to the previous version by removing this version's row.

CREATE OR REPLACE FUNCTION purge_identity_retention() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE removed integer := 0; batch integer;
BEGIN
  -- One sweeper at a time across gateway processes; the others skip instead of queueing on the same rows.
  IF NOT pg_try_advisory_xact_lock(728240040) THEN RETURN 0; END IF;
  -- One year of security audit covers incidents found months later and keeps retention bounded (POPIA).
  DELETE FROM sentinel_identity.security_audit
   WHERE id IN (SELECT id FROM sentinel_identity.security_audit
                 WHERE occurred_at < statement_timestamp()-interval '365 days'
                 ORDER BY occurred_at LIMIT 5000);
  GET DIAGNOSTICS batch = ROW_COUNT; removed := removed + batch;

  -- Strangers can cause refused sign-ins and any account can sign in all day. Only the newest 60,000 of these routine
  -- entries are kept, so they never use the room that account, invitation and password changes need.
  DELETE FROM sentinel_identity.security_audit
   WHERE id IN (SELECT id FROM sentinel_identity.security_audit
                 WHERE NOT success OR action IN ('sign-in.email','sign-out','mfa.verified','two-factor.verify-totp','two-factor.verify-backup-code','bug_reports.viewed')
                 ORDER BY occurred_at DESC OFFSET 60000 LIMIT 5000);
  GET DIAGNOSTICS batch = ROW_COUNT; removed := removed + batch;

  -- Expired and long-redeemed invitations count toward the shared invitation cap and are no longer needed.
  DELETE FROM sentinel_identity.signup_invites
   WHERE token_hash IN (SELECT token_hash FROM sentinel_identity.signup_invites
                         WHERE (redeemed_at IS NULL AND expires_at < statement_timestamp()-interval '1 day')
                            OR redeemed_at < statement_timestamp()-interval '30 days'
                         ORDER BY expires_at LIMIT 1000);
  GET DIAGNOSTICS batch = ROW_COUNT; removed := removed + batch;

  -- Accounts created through an invitation that was never confirmed hold a slot in the shared account cap forever.
  -- Only unconfirmed accounts with no membership, no live invitation and no pending open sign-up are removed.
  DELETE FROM sentinel_identity."user" d
   WHERE d.id IN (SELECT u.id FROM sentinel_identity."user" u
                   WHERE NOT u."emailVerified"
                     AND u."createdAt" < statement_timestamp()-interval '8 days'
                     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=u.id)
                     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.open_signups o WHERE o.user_id=u.id)
                     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.signup_invites i
                                      WHERE i.reserved_user_id=u.id AND i.redeemed_at IS NULL AND i.expires_at > statement_timestamp())
                   ORDER BY u."createdAt" LIMIT 500)
     -- Repeated on the outer row: under READ COMMITTED a row confirmed while this DELETE waited is rechecked here,
     -- whereas the subquery's conditions are not re-evaluated.
     AND NOT d."emailVerified"
     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=d.id);
  GET DIAGNOSTICS batch = ROW_COUNT; removed := removed + batch;

  DELETE FROM sentinel_identity.totp_codes_used WHERE used_at < statement_timestamp()-interval '5 minutes';
  RETURN removed;
END $$;

CREATE OR REPLACE FUNCTION provision_open_signup_workspace(p_user_id text, p_email text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE pending record; created uuid := gen_random_uuid();
BEGIN
  SELECT o.workspace_name INTO pending
    FROM sentinel_identity.open_signups o JOIN sentinel_identity."user" u ON u.id=o.user_id
   WHERE o.user_id=p_user_id AND u.email=lower(p_email) AND u."emailVerified" AND o.workspace_id IS NULL
   FOR UPDATE OF o;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- public.workspaces forces row-level security; scope this transaction to the new tenant.
  PERFORM set_config('app.workspace_id',created::text,true);
  INSERT INTO public.workspaces(id,name,max_events,max_event_bytes,max_cases,max_audit_entries,retention_days)
  VALUES (created,pending.workspace_name,50000,52428800,500,100000,30);
  INSERT INTO sentinel_identity.workspace_directory(workspace_id,name) VALUES (created,pending.workspace_name);
  INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES (p_user_id,created,'admin');
  UPDATE sentinel_identity.open_signups SET workspace_id=created,provisioned_at=clock_timestamp() WHERE user_id=p_user_id;
  -- A full security log must not stop a confirmed person from getting their workspace.
  BEGIN
    INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES ('workspace.self_service_created',p_user_id,true);
  EXCEPTION WHEN raise_exception THEN RAISE WARNING 'security audit is full';
  END;
  RETURN created;
END $$;

-- Written to the workspace's own log, so its administrators see it. Only the functions below can call this.
CREATE OR REPLACE FUNCTION record_team_change(p_workspace_id uuid,p_actor text,p_action text,p_details jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  -- public.audit_entries forces row-level security; scope this transaction to the workspace.
  PERFORM set_config('app.workspace_id',p_workspace_id::text,true);
  -- No capacity check: removing an intruder must work with a full log, and these requests are rate limited.
  INSERT INTO public.audit_entries(id,workspace_id,action,actor,resource_id,details)
  VALUES (gen_random_uuid(),p_workspace_id,p_action,'user',NULL,p_details||jsonb_build_object('actorId',p_actor));
END $$;

-- Who sent an invitation, so removing an administrator also ends the ones they left behind.
ALTER TABLE signup_invites ADD COLUMN IF NOT EXISTS issued_by text;

CREATE OR REPLACE FUNCTION issue_signup_invite(p_user_id text,p_workspace_id uuid,p_email text,p_role text,p_token_hash text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE expiry timestamptz;
BEGIN
  IF p_role NOT IN ('admin','analyst','viewer') OR p_token_hash !~ '^[a-f0-9]{64}$' OR
     NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships WHERE user_id=p_user_id AND workspace_id=p_workspace_id AND role='admin' AND active=true) THEN
    RETURN NULL;
  END IF;
  -- Serialises issuance per workspace so concurrent requests cannot overshoot the cap.
  PERFORM pg_advisory_xact_lock(728240039, hashtext(p_workspace_id::text));
  -- Checked again: this person may have been removed while the request waited.
  IF NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships WHERE user_id=p_user_id AND workspace_id=p_workspace_id AND role='admin' AND active=true) THEN RETURN NULL; END IF;
  IF (SELECT count(*) FROM sentinel_identity.signup_invites
       WHERE workspace_id=p_workspace_id AND redeemed_at IS NULL AND expires_at > statement_timestamp()) >= 50 THEN
    RAISE EXCEPTION 'Workspace invitation limit reached' USING ERRCODE = 'P0001', HINT = 'invitation_limit';
  END IF;
  expiry:=statement_timestamp()+interval '7 days';
  INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,expires_at,issued_by)
  VALUES(p_token_hash,lower(p_email),p_workspace_id,p_role,expiry,p_user_id);
  PERFORM sentinel_identity.record_team_change(p_workspace_id,p_user_id,'member.invited',jsonb_build_object('email',lower(p_email),'role',p_role));
  RETURN expiry;
END $$;

CREATE OR REPLACE FUNCTION list_workspace_invites(p_actor text,p_workspace_id uuid) RETURNS TABLE(invited_email text,invited_role text,invite_expires timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  RETURN QUERY SELECT i.email,i.role,max(i.expires_at) FROM sentinel_identity.signup_invites i
   WHERE i.workspace_id=p_workspace_id AND i.redeemed_at IS NULL AND i.expires_at>statement_timestamp()
     AND EXISTS(SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_actor AND m.workspace_id=p_workspace_id AND m.role='admin' AND m.active)
   GROUP BY i.email,i.role ORDER BY i.email,i.role LIMIT 50;
END $$;

-- Cancels every open invitation for the address, including one that is waiting for email confirmation.
CREATE OR REPLACE FUNCTION cancel_workspace_invites(p_actor text,p_workspace_id uuid,p_email text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(728240039, hashtext(p_workspace_id::text));
  IF NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_actor AND m.workspace_id=p_workspace_id AND m.role='admin' AND m.active) THEN RETURN false; END IF;
  DELETE FROM sentinel_identity.signup_invites i WHERE i.workspace_id=p_workspace_id AND i.email=lower(p_email) AND i.redeemed_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM sentinel_identity.record_team_change(p_workspace_id,p_actor,'member.invite_cancelled',jsonb_build_object('email',lower(p_email)));
  RETURN true;
END $$;

-- Nobody can change their own access. The administrator making the change is checked again under the lock, so two
-- administrators removing each other at once cannot leave a workspace without one.
CREATE OR REPLACE FUNCTION set_workspace_member(p_actor text,p_workspace_id uuid,p_member text,p_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE previous text;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('admin','analyst','viewer','removed') OR p_actor=p_member THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(728240039, hashtext(p_workspace_id::text));
  IF NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_actor AND m.workspace_id=p_workspace_id AND m.role='admin' AND m.active) THEN RETURN false; END IF;
  -- Someone who was removed can be let back in: an invitation only works for a new account.
  SELECT CASE WHEN m.active THEN m.role ELSE 'removed' END INTO previous FROM sentinel_identity.memberships m WHERE m.user_id=p_member AND m.workspace_id=p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF previous=p_role THEN RETURN true; END IF;
  UPDATE sentinel_identity.memberships m SET role=CASE WHEN p_role='removed' THEN 'viewer' ELSE p_role END,active=p_role<>'removed'
   WHERE m.user_id=p_member AND m.workspace_id=p_workspace_id;
  -- Invitations from before this version do not say who sent them, so they end too.
  IF p_role<>'admin' THEN DELETE FROM sentinel_identity.signup_invites i WHERE i.workspace_id=p_workspace_id AND (i.issued_by=p_member OR i.issued_by IS NULL) AND i.redeemed_at IS NULL; END IF;
  PERFORM sentinel_identity.record_team_change(p_workspace_id,p_actor,CASE WHEN p_role='removed' THEN 'member.removed' ELSE 'member.changed' END,
    jsonb_build_object('memberId',p_member,'previous',previous,'role',p_role));
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION record_team_change(uuid,text,text,jsonb), list_workspace_invites(text,uuid), cancel_workspace_invites(text,uuid,text), set_workspace_member(text,uuid,text,text) FROM PUBLIC;
