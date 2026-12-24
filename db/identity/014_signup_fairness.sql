-- Stops one person using up what everyone shares: sign-ups for the day, confirmation emails, accounts and the security log.
-- Everything here can run twice: a failed deployment returns to the previous version by removing this version's row.

-- Keyed hashes of networks, never addresses. Kept for the current day only.
CREATE TABLE IF NOT EXISTS signup_networks (
  day date NOT NULL,
  network_hash char(64) NOT NULL CHECK (network_hash ~ '^[a-f0-9]{64}$'),
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (day, network_hash)
);
CREATE TABLE IF NOT EXISTS invited_signup_daily (
  day date NOT NULL,
  workspace_id uuid NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (day, workspace_id)
);
ALTER TABLE signup_invites ADD COLUMN IF NOT EXISTS charged_on date;

-- The narrowest network comes first. The wider one gets more room, because it can hold several homes.
CREATE OR REPLACE FUNCTION claim_open_signup(p_limit integer, p_email text, p_networks text[]) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE today date := (statement_timestamp() AT TIME ZONE 'UTC')::date; used integer; place integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 10000 OR cardinality(p_networks) > 4 THEN RETURN 'day'; END IF;
  DELETE FROM sentinel_identity.signup_networks WHERE day < today;
  FOR place IN 1..COALESCE(cardinality(p_networks),0) LOOP
    INSERT INTO sentinel_identity.signup_networks(day,network_hash,attempts) VALUES (today,p_networks[place],1)
    ON CONFLICT(day,network_hash) DO UPDATE SET attempts=LEAST(signup_networks.attempts+1,1000000) RETURNING attempts INTO used;
    IF used > (CASE WHEN place=1 THEN 10 ELSE 20 END) THEN RETURN 'network'; END IF;
  END LOOP;
  -- Signing up again before confirming replaces the first attempt, so it takes no second place and has none to give back. A full day still
  -- refuses it, like any other address, so the answer does not show who has a sign-up waiting.
  IF EXISTS (SELECT 1 FROM sentinel_identity.open_signups o JOIN sentinel_identity."user" u ON u.id=o.user_id
              WHERE u.email=lower(p_email) AND NOT u."emailVerified" AND o.workspace_id IS NULL
                AND (o.accepted_at AT TIME ZONE 'UTC')::date=today) THEN
    RETURN CASE WHEN COALESCE((SELECT d.attempts FROM sentinel_identity.open_signup_daily d WHERE d.day=today),0) < p_limit THEN 'repeat' ELSE 'day' END;
  END IF;
  RETURN CASE WHEN sentinel_identity.claim_open_signup_slot(p_limit) THEN 'ok' ELSE 'day' END;
END $$;

-- Accepting an invitation creates an account and sends an email, so it needs a ceiling too: 30 a day for one workspace
-- and 500 for everyone together, well under the shared limit of 10,000 accounts. One invitation counts once a day, so
-- whoever holds a link cannot use up the day for the rest of the team.
CREATE OR REPLACE FUNCTION claim_invited_signup(p_token_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE today date := (statement_timestamp() AT TIME ZONE 'UTC')::date; workspace uuid; charged date; used integer;
BEGIN
  PERFORM pg_advisory_xact_lock(728240041);
  SELECT i.workspace_id,i.charged_on INTO workspace,charged FROM sentinel_identity.signup_invites i WHERE i.token_hash=p_token_hash;
  IF NOT FOUND THEN RETURN false; END IF;
  IF charged=today THEN RETURN true; END IF;
  DELETE FROM sentinel_identity.invited_signup_daily WHERE day < today;
  IF (SELECT COALESCE(sum(d.attempts),0) FROM sentinel_identity.invited_signup_daily d WHERE d.day=today) >= 500 THEN RETURN false; END IF;
  INSERT INTO sentinel_identity.invited_signup_daily(day,workspace_id,attempts) VALUES (today,workspace,1)
  ON CONFLICT(day,workspace_id) DO UPDATE SET attempts=invited_signup_daily.attempts+1 WHERE invited_signup_daily.attempts < 30
  RETURNING attempts INTO used;
  IF used IS NULL THEN RETURN false; END IF;
  UPDATE sentinel_identity.signup_invites i SET charged_on=today WHERE i.token_hash=p_token_hash;
  RETURN true;
END $$;

-- What the person who opened the confirmation email is about to join, so they can say no.
CREATE OR REPLACE FUNCTION pending_invitation(p_user_id text) RETURNS TABLE(workspace_name text, invited_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  SELECT COALESCE(d.name,'a workspace')::text, a.email::text
    FROM sentinel_identity.signup_invites i
    LEFT JOIN sentinel_identity.workspace_directory d ON d.workspace_id=i.workspace_id
    LEFT JOIN sentinel_identity."user" a ON a.id=i.issued_by
   WHERE i.reserved_user_id=p_user_id AND i.redeemed_at IS NULL AND i.expires_at>statement_timestamp();
$$;

-- Frees the address and ends the invitation. Only for an account nobody has confirmed and that belongs to no workspace.
CREATE OR REPLACE FUNCTION remove_unconfirmed_invitee(p_user_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  DELETE FROM sentinel_identity."user" u
   WHERE u.id=p_user_id AND NOT u."emailVerified"
     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=u.id)
     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.open_signups o WHERE o.user_id=u.id);
  RETURN FOUND;
END $$;

-- As before, and the unconfirmed account made through the invitation goes with it instead of holding the address.
CREATE OR REPLACE FUNCTION cancel_workspace_invites(p_actor text,p_workspace_id uuid,p_email text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE reserved text[]; one text;
BEGIN
  PERFORM pg_advisory_xact_lock(728240039, hashtext(p_workspace_id::text));
  IF NOT EXISTS(SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=p_actor AND m.workspace_id=p_workspace_id AND m.role='admin' AND m.active) THEN RETURN false; END IF;
  WITH gone AS (DELETE FROM sentinel_identity.signup_invites i WHERE i.workspace_id=p_workspace_id AND i.email=lower(p_email) AND i.redeemed_at IS NULL RETURNING i.reserved_user_id)
  SELECT array_agg(COALESCE(gone.reserved_user_id,'')) INTO reserved FROM gone;
  IF reserved IS NULL THEN RETURN false; END IF;
  FOREACH one IN ARRAY reserved LOOP PERFORM sentinel_identity.remove_unconfirmed_invitee(one); END LOOP;
  PERFORM sentinel_identity.record_team_change(p_workspace_id,p_actor,'member.invite_cancelled',jsonb_build_object('email',lower(p_email)));
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION claim_open_signup(integer,text,text[]), claim_invited_signup(text), pending_invitation(text), remove_unconfirmed_invitee(text) FROM PUBLIC;

-- As before, and one account can no longer fill the log that everyone shares by repeating the same action.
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

  -- The newest 1,000 of each action per person are far more than normal use needs. Refused attempts are counted apart,
  -- so failing on purpose cannot push out the record of something that worked.
  DELETE FROM sentinel_identity.security_audit
   WHERE id IN (SELECT ranked.id FROM (SELECT a.id, row_number() OVER (PARTITION BY a.user_id,a.action,a.success ORDER BY a.occurred_at DESC) AS place
                                         FROM sentinel_identity.security_audit a WHERE a.user_id IS NOT NULL) ranked
                 WHERE ranked.place > 1000 LIMIT 20000);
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

  DELETE FROM sentinel_identity.signup_networks WHERE day < (statement_timestamp() AT TIME ZONE 'UTC')::date;
  DELETE FROM sentinel_identity.invited_signup_daily WHERE day < (statement_timestamp() AT TIME ZONE 'UTC')::date;
  DELETE FROM sentinel_identity.totp_codes_used WHERE used_at < statement_timestamp()-interval '5 minutes';
  RETURN removed;
END $$;
