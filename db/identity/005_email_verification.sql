-- Reserve an invitation for a newly created identity, then redeem it only
-- after Better Auth confirms control of the matching email address.
ALTER TABLE signup_invites
  ADD COLUMN reserved_user_id text UNIQUE REFERENCES sentinel_identity."user"(id) ON DELETE CASCADE;

CREATE FUNCTION reserve_signup_invite(p_user_id text, p_email text, p_token_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  UPDATE sentinel_identity.signup_invites
     SET reserved_user_id=p_user_id
   WHERE email=lower(p_email) AND token_hash=p_token_hash
     AND redeemed_at IS NULL AND expires_at>statement_timestamp()
     AND (reserved_user_id IS NULL OR reserved_user_id=p_user_id);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION reserve_signup_invite(text,text,text) FROM PUBLIC;

CREATE FUNCTION redeem_reserved_signup_invite(p_user_id text, p_email text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE invitation record;
BEGIN
  UPDATE sentinel_identity.signup_invites
     SET redeemed_at=clock_timestamp()
   WHERE reserved_user_id=p_user_id AND email=lower(p_email)
     AND redeemed_at IS NULL AND expires_at>statement_timestamp()
   RETURNING workspace_id,role INTO invitation;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role)
  VALUES(p_user_id,invitation.workspace_id,invitation.role)
  ON CONFLICT(user_id,workspace_id) DO UPDATE SET role=EXCLUDED.role,active=true;
  RETURN invitation.workspace_id;
END $$;
REVOKE ALL ON FUNCTION redeem_reserved_signup_invite(text,text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION redeem_signup_invite(text,text,text) FROM sentinel_identity_app;
GRANT EXECUTE ON FUNCTION reserve_signup_invite(text,text,text), redeem_reserved_signup_invite(text,text) TO sentinel_identity_app;
