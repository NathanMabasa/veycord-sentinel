-- Identity retention (decision D-039), a per-workspace invitation cap and one-use authenticator codes.

-- Purges run from the identity runtime's periodic sweep. Every window is fixed here, so the runtime role can only
-- remove rows that are already past retention, never younger ones, and each call is bounded.
CREATE FUNCTION purge_identity_retention() RETURNS integer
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
REVOKE ALL ON FUNCTION purge_identity_retention() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_identity_retention() TO sentinel_identity_app;

-- A workspace admin may hold at most 50 pending invitations, so one workspace cannot fill the installation-wide
-- invitation cap and block invitations everywhere. Same signature as 004, so existing grants carry over.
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
  IF (SELECT count(*) FROM sentinel_identity.signup_invites
       WHERE workspace_id=p_workspace_id AND redeemed_at IS NULL AND expires_at > statement_timestamp()) >= 50 THEN
    RAISE EXCEPTION 'Workspace invitation limit reached' USING ERRCODE = 'P0001', HINT = 'invitation_limit';
  END IF;
  expiry:=statement_timestamp()+interval '7 days';
  INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,expires_at)
  VALUES(p_token_hash,lower(p_email),p_workspace_id,p_role,expiry);
  RETURN expiry;
END $$;
CREATE INDEX signup_invites_workspace_pending_idx ON signup_invites(workspace_id, expires_at) WHERE redeemed_at IS NULL;

-- An authenticator code is accepted once per account (OWASP ASVS: time-based one-time passwords are single use). Only hashes are stored, for five minutes,
-- which covers the verifier's window of one step either side.
CREATE TABLE totp_codes_used (
  code_hash char(64) PRIMARY KEY CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  used_at timestamptz NOT NULL
);
CREATE INDEX totp_codes_used_age_idx ON totp_codes_used(used_at);

CREATE FUNCTION claim_totp_code(p_user_id text, p_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE touched integer;
BEGIN
  IF p_user_id IS NULL OR p_code IS NULL OR p_code !~ '^[0-9]{6}$' THEN RETURN false; END IF;
  INSERT INTO sentinel_identity.totp_codes_used(code_hash,used_at)
  VALUES (encode(sha256(convert_to(p_user_id||chr(10)||p_code,'UTF8')),'hex'),statement_timestamp())
  ON CONFLICT (code_hash) DO UPDATE SET used_at=EXCLUDED.used_at
   WHERE totp_codes_used.used_at < statement_timestamp()-interval '5 minutes';
  GET DIAGNOSTICS touched = ROW_COUNT;
  RETURN touched>0;
END $$;
REVOKE ALL ON FUNCTION claim_totp_code(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_totp_code(text,text) TO sentinel_identity_app;
