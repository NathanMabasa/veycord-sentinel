-- A person who already has an account can accept an invitation. The database checks the session itself, so a mistake in
-- the application cannot add someone who did not sign in with their authenticator.
CREATE OR REPLACE FUNCTION open_invitation_for(p_user_id text,p_token_hash text) RETURNS TABLE(workspace_id uuid,role text,issued_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  SELECT i.workspace_id,i.role,i.issued_by
    FROM sentinel_identity.signup_invites i JOIN sentinel_identity."user" u ON u.id=p_user_id AND u.email=i.email AND u."emailVerified"
   WHERE i.token_hash=p_token_hash AND i.redeemed_at IS NULL AND i.expires_at>statement_timestamp()
     AND (i.reserved_user_id IS NULL OR i.reserved_user_id=p_user_id)
     -- An invitation counts only while its sender may still invite people. The operator's invitations have no sender.
     AND (i.issued_by IS NULL OR EXISTS (SELECT 1 FROM sentinel_identity.memberships s WHERE s.user_id=i.issued_by AND s.workspace_id=i.workspace_id AND s.role='admin' AND s.active));
$$;

CREATE OR REPLACE FUNCTION preview_invitation(p_user_id text,p_session_id text,p_token_hash text) RETURNS TABLE(workspace_name text,invited_by text,role text,member boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  SELECT COALESCE(d.name,'a workspace')::text,a.email::text,i.role,
         EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_user_id AND m.workspace_id=i.workspace_id AND m.active)
    FROM sentinel_identity.open_invitation_for(p_user_id,p_token_hash) i
    LEFT JOIN sentinel_identity.workspace_directory d ON d.workspace_id=i.workspace_id
    LEFT JOIN sentinel_identity."user" a ON a.id=i.issued_by
   WHERE EXISTS (SELECT 1 FROM sentinel_identity.session s WHERE s.id=p_session_id AND s."userId"=p_user_id AND s."mfaVerifiedAt" IS NOT NULL AND s."expiresAt">statement_timestamp());
$$;

-- Returns 'joined', 'member' when the person is already in, 'not_recent' without a fresh code, or 'invalid'.
CREATE OR REPLACE FUNCTION accept_invitation(p_user_id text,p_session_id text,p_token_hash text) RETURNS TABLE(outcome text,joined_workspace uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE target uuid; invitation record;
BEGIN
  joined_workspace:=NULL;
  PERFORM 1 FROM sentinel_identity.session s JOIN sentinel_identity."user" u ON u.id=s."userId"
   WHERE s.id=p_session_id AND s."userId"=p_user_id AND u."emailVerified" AND u."twoFactorEnabled"
     AND s."expiresAt">statement_timestamp() AND s."mfaVerifiedAt">statement_timestamp()-interval '5 minutes';
  IF NOT FOUND THEN outcome:='not_recent'; RETURN NEXT; RETURN; END IF;
  SELECT i.workspace_id INTO target FROM sentinel_identity.open_invitation_for(p_user_id,p_token_hash) i;
  IF NOT FOUND THEN outcome:='invalid'; RETURN NEXT; RETURN; END IF;
  -- The lock that inviting, cancelling and removing take. Read again under it, because any of them may have come first.
  PERFORM pg_advisory_xact_lock(728240039, hashtext(target::text));
  SELECT * INTO invitation FROM sentinel_identity.open_invitation_for(p_user_id,p_token_hash) i;
  IF NOT FOUND THEN outcome:='invalid'; RETURN NEXT; RETURN; END IF;
  -- Someone who is already in keeps their role: an invitation must not be a way to lose the last administrator.
  PERFORM 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_user_id AND m.workspace_id=target AND m.active;
  IF FOUND THEN outcome:='member'; RETURN NEXT; RETURN; END IF;
  INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role) VALUES (p_user_id,target,invitation.role)
  ON CONFLICT(user_id,workspace_id) DO UPDATE SET role=EXCLUDED.role,active=true;
  UPDATE sentinel_identity.signup_invites i SET redeemed_at=clock_timestamp() WHERE i.token_hash=p_token_hash AND i.redeemed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation was used at the same moment'; END IF;
  PERFORM sentinel_identity.record_team_change(target,p_user_id,'member.joined',jsonb_build_object('role',invitation.role));
  outcome:='joined'; joined_workspace:=target; RETURN NEXT;
END $$;

-- As in 013, and removing a person ends every open invitation to them. Until now an invitation only worked for a new
-- account, so one that was left open did no harm. Now it would be a way back in.
CREATE OR REPLACE FUNCTION set_workspace_member(p_actor text,p_workspace_id uuid,p_member text,p_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE previous text;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('admin','analyst','viewer','removed') OR p_actor=p_member THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(728240039, hashtext(p_workspace_id::text));
  IF NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_actor AND m.workspace_id=p_workspace_id AND m.role='admin' AND m.active) THEN RETURN false; END IF;
  SELECT CASE WHEN m.active THEN m.role ELSE 'removed' END INTO previous FROM sentinel_identity.memberships m WHERE m.user_id=p_member AND m.workspace_id=p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF previous=p_role THEN RETURN true; END IF;
  UPDATE sentinel_identity.memberships m SET role=CASE WHEN p_role='removed' THEN 'viewer' ELSE p_role END,active=p_role<>'removed'
   WHERE m.user_id=p_member AND m.workspace_id=p_workspace_id;
  -- Invitations from before version 13 do not say who sent them, so they end too.
  IF p_role<>'admin' THEN DELETE FROM sentinel_identity.signup_invites i WHERE i.workspace_id=p_workspace_id AND (i.issued_by=p_member OR i.issued_by IS NULL) AND i.redeemed_at IS NULL; END IF;
  -- Any change of access: an older invitation with a higher role must not outlive a decision to lower it.
  DELETE FROM sentinel_identity.signup_invites i USING sentinel_identity."user" u
   WHERE u.id=p_member AND i.email=u.email AND i.workspace_id=p_workspace_id AND i.redeemed_at IS NULL;
  PERFORM sentinel_identity.record_team_change(p_workspace_id,p_actor,CASE WHEN p_role='removed' THEN 'member.removed' ELSE 'member.changed' END,
    jsonb_build_object('memberId',p_member,'previous',previous,'role',p_role));
  RETURN true;
END $$;

-- People who were removed before this version.
DELETE FROM signup_invites i USING memberships m, "user" u
 WHERE u.id=m.user_id AND i.email=u.email AND i.workspace_id=m.workspace_id AND NOT m.active AND i.redeemed_at IS NULL;

REVOKE ALL ON FUNCTION open_invitation_for(text,text), preview_invitation(text,text,text), accept_invitation(text,text,text) FROM PUBLIC;
