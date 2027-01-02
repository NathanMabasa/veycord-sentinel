-- People can leave a workspace by themselves. Until now only an administrator could take someone out.
-- The row stays and says when they left: their name is still masked before anything goes to the AI, and deleting their
-- account later still cleans this workspace. Only an invitation that they accept themselves opens the row again.
-- A deploy that failed is applied again over what the first try left.
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS left_at timestamptz CONSTRAINT memberships_left_check CHECK (left_at IS NULL OR NOT active);

-- Returns 'left', 'not_recent' without a fresh code, 'not_member', 'only_person' or 'only_administrator'.
CREATE OR REPLACE FUNCTION leave_workspace(p_user_id text,p_session_id text,p_workspace_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE mine text; address text; others integer; admins integer;
BEGIN
  PERFORM 1 FROM sentinel_identity.session s JOIN sentinel_identity."user" u ON u.id=s."userId"
   WHERE s.id=p_session_id AND s."userId"=p_user_id AND u."emailVerified" AND u."twoFactorEnabled"
     AND s."expiresAt">statement_timestamp() AND s."mfaVerifiedAt">statement_timestamp()-interval '5 minutes';
  IF NOT FOUND THEN RETURN 'not_recent'; END IF;
  -- The lock that inviting, joining and removing take, so two administrators cannot both leave in the same moment.
  PERFORM pg_advisory_xact_lock(728240039, hashtext(p_workspace_id::text));
  SELECT m.role INTO mine FROM sentinel_identity.memberships m WHERE m.user_id=p_user_id AND m.workspace_id=p_workspace_id AND m.active FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_member'; END IF;
  SELECT count(*),count(*) FILTER (WHERE m.role='admin') INTO others,admins FROM sentinel_identity.memberships m WHERE m.workspace_id=p_workspace_id AND m.user_id<>p_user_id AND m.active;
  -- Without people, a workspace and its events would stay behind where nobody can reach or delete them.
  IF others=0 THEN RETURN 'only_person'; END IF;
  IF mine='admin' AND admins=0 THEN RETURN 'only_administrator'; END IF;
  UPDATE sentinel_identity.memberships m SET role='viewer',active=false,left_at=clock_timestamp() WHERE m.user_id=p_user_id AND m.workspace_id=p_workspace_id;
  SELECT u.email INTO address FROM sentinel_identity."user" u WHERE u.id=p_user_id;
  DELETE FROM sentinel_identity.signup_invites i WHERE i.workspace_id=p_workspace_id AND i.redeemed_at IS NULL AND (i.email=address OR i.issued_by=p_user_id);
  PERFORM sentinel_identity.record_team_change(p_workspace_id,p_user_id,'member.left',jsonb_build_object('email',lower(address),'role',mine));
  RETURN 'left';
END $$;

-- As in 017, and joining again ends that the person left.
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
  ON CONFLICT(user_id,workspace_id) DO UPDATE SET role=EXCLUDED.role,active=true,left_at=NULL;
  UPDATE sentinel_identity.signup_invites i SET redeemed_at=clock_timestamp() WHERE i.token_hash=p_token_hash AND i.redeemed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation was used at the same moment'; END IF;
  PERFORM sentinel_identity.record_team_change(target,p_user_id,'member.joined',jsonb_build_object('role',invitation.role));
  outcome:='joined'; joined_workspace:=target; RETURN NEXT;
END $$;

-- As in 017, and nobody else can bring back a person who left.
CREATE OR REPLACE FUNCTION set_workspace_member(p_actor text,p_workspace_id uuid,p_member text,p_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE previous text;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('admin','analyst','viewer','removed') OR p_actor=p_member THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(728240039, hashtext(p_workspace_id::text));
  IF NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_actor AND m.workspace_id=p_workspace_id AND m.role='admin' AND m.active) THEN RETURN false; END IF;
  SELECT CASE WHEN m.active THEN m.role ELSE 'removed' END INTO previous FROM sentinel_identity.memberships m WHERE m.user_id=p_member AND m.workspace_id=p_workspace_id AND m.left_at IS NULL FOR UPDATE;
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

REVOKE ALL ON FUNCTION leave_workspace(text,text,uuid) FROM PUBLIC;
