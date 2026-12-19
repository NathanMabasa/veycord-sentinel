CREATE TABLE signup_invites (
  token_hash char(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin','analyst','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE TABLE workspace_directory (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120)
);
INSERT INTO workspace_directory(workspace_id,name) SELECT id,name FROM public.workspaces ON CONFLICT(workspace_id) DO NOTHING;
CREATE INDEX signup_invites_expiry_idx ON signup_invites(expires_at) WHERE redeemed_at IS NULL;
CREATE TRIGGER workspace_directory_capacity BEFORE INSERT ON workspace_directory FOR EACH ROW EXECUTE FUNCTION sentinel_identity.enforce_capacity();
CREATE TRIGGER signup_invite_capacity BEFORE INSERT ON signup_invites FOR EACH ROW EXECUTE FUNCTION sentinel_identity.enforce_capacity();

CREATE FUNCTION signup_invite_valid(p_email text, p_token_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  SELECT EXISTS (
    SELECT 1 FROM sentinel_identity.signup_invites
     WHERE email=lower(p_email) AND token_hash=p_token_hash
       AND redeemed_at IS NULL AND expires_at>statement_timestamp()
  )
$$;
REVOKE ALL ON FUNCTION signup_invite_valid(text,text) FROM PUBLIC;

CREATE FUNCTION redeem_signup_invite(p_user_id text, p_email text, p_token_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE invitation record;
BEGIN
  UPDATE sentinel_identity.signup_invites
     SET redeemed_at=clock_timestamp()
   WHERE email=lower(p_email) AND token_hash=p_token_hash
     AND redeemed_at IS NULL AND expires_at>statement_timestamp()
   RETURNING workspace_id,role INTO invitation;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role)
  VALUES (p_user_id,invitation.workspace_id,invitation.role);
  RETURN invitation.workspace_id;
END $$;
REVOKE ALL ON FUNCTION redeem_signup_invite(text,text,text) FROM PUBLIC;

CREATE FUNCTION issue_signup_invite(p_user_id text,p_workspace_id uuid,p_email text,p_role text,p_token_hash text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE expiry timestamptz;
BEGIN
  IF p_role NOT IN ('admin','analyst','viewer') OR p_token_hash !~ '^[a-f0-9]{64}$' OR
     NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships WHERE user_id=p_user_id AND workspace_id=p_workspace_id AND role='admin' AND active=true) THEN
    RETURN NULL;
  END IF;
  expiry:=statement_timestamp()+interval '7 days';
  INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,expires_at)
  VALUES(p_token_hash,lower(p_email),p_workspace_id,p_role,expiry);
  RETURN expiry;
END $$;
REVOKE ALL ON FUNCTION issue_signup_invite(text,uuid,text,text,text) FROM PUBLIC;
