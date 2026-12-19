-- Self-service sign-up. The identity runtime never writes these tables directly: each step is a narrow
-- SECURITY DEFINER function, so the runtime still cannot join or grant access to an existing workspace.
-- (It can update "user" rows, so a compromised runtime could mint new empty workspaces for itself.)

-- One row per self-service account: the accepted terms version (kept as consent evidence) and, after
-- the email is confirmed, the workspace created for it.
CREATE TABLE open_signups (
  user_id text PRIMARY KEY REFERENCES sentinel_identity."user"(id) ON DELETE CASCADE,
  workspace_name varchar(120) NOT NULL CHECK (char_length(btrim(workspace_name)) BETWEEN 1 AND 120),
  terms_version varchar(10) NOT NULL CHECK (terms_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  workspace_id uuid UNIQUE REFERENCES public.workspaces(id),
  provisioned_at timestamptz,
  -- Hash of a nonce held in an HttpOnly cookie by the browser that signed up. Confirmation must come from
  -- that browser, so a victim who clicks a link for an account an attacker created in their name cannot
  -- hand the attacker a confirmed account.
  browser_nonce_hash char(64) NOT NULL CHECK (browser_nonce_hash ~ '^[a-f0-9]{64}$'),
  CHECK ((workspace_id IS NULL) = (provisioned_at IS NULL))
);
CREATE INDEX open_signups_pending_idx ON open_signups(accepted_at) WHERE workspace_id IS NULL;
-- No capacity trigger: rows cascade with "user", which already has one.

-- Installation-wide ceiling on new self-service accounts per UTC day. The 10,000-row identity capacity
-- guard is shared by everyone, so without this a bot could fill it and block every later sign-up.
CREATE TABLE open_signup_daily (day date PRIMARY KEY, attempts integer NOT NULL CHECK (attempts > 0));

-- A repeat sign-up for an existing address emails the owner. One notice an hour stops the sign-up form
-- being used to flood someone's inbox.
CREATE TABLE existing_account_notices (
  user_id text PRIMARY KEY REFERENCES sentinel_identity."user"(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL
);

-- Confirmation emails per address: at most one every 5 minutes and 5 per UTC day, so resends cannot be
-- used to flood an inbox that an attacker signed up in someone else's name. Keyed by a hash of the address
-- because the first send starts before the sign-up transaction that creates the user has committed.
CREATE TABLE verification_sends (
  email_hash char(64) PRIMARY KEY CHECK (email_hash ~ '^[a-f0-9]{64}$'),
  day date NOT NULL,
  sent integer NOT NULL CHECK (sent > 0),
  last_sent_at timestamptz NOT NULL
);
CREATE INDEX verification_sends_age_idx ON verification_sends(last_sent_at);

CREATE FUNCTION claim_open_signup_slot(p_limit integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE used integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 10000 THEN RETURN false; END IF;
  INSERT INTO sentinel_identity.open_signup_daily(day,attempts)
  VALUES ((statement_timestamp() AT TIME ZONE 'UTC')::date,1)
  ON CONFLICT(day) DO UPDATE SET attempts=LEAST(open_signup_daily.attempts+1,2147483647)
  RETURNING attempts INTO used;
  DELETE FROM sentinel_identity.open_signup_daily WHERE day < (statement_timestamp() AT TIME ZONE 'UTC')::date - 7;
  RETURN used <= p_limit;
END $$;

-- Gives back a slot when the address already had an account, so probing existing addresses cannot use up
-- the day's allowance for real sign-ups.
CREATE FUNCTION release_open_signup_slot() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  UPDATE sentinel_identity.open_signup_daily SET attempts=attempts-1
   WHERE day=(statement_timestamp() AT TIME ZONE 'UTC')::date AND attempts>1;
$$;

-- A repeat self-service sign-up for an address whose earlier self-service account was never confirmed
-- replaces it, so an unconfirmed squatter cannot hold an address. Confirmed and invited accounts are never
-- touched.
CREATE FUNCTION release_unconfirmed_open_signup(p_email text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  DELETE FROM sentinel_identity."user" u
   WHERE u.email=lower(p_email) AND NOT u."emailVerified"
     AND EXISTS (SELECT 1 FROM sentinel_identity.open_signups o WHERE o.user_id=u.id AND o.workspace_id IS NULL)
     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=u.id)
     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.signup_invites i WHERE i.reserved_user_id=u.id);
$$;

-- True when this browser may confirm the address: no pending self-service account uses it, or the browser
-- holds the nonce recorded at sign-up.
CREATE FUNCTION open_signup_confirmation_allowed(p_email text, p_nonce_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM sentinel_identity.open_signups o JOIN sentinel_identity."user" u ON u.id=o.user_id
     WHERE u.email=lower(p_email) AND o.workspace_id IS NULL
       AND o.browser_nonce_hash IS DISTINCT FROM p_nonce_hash
  )
$$;

CREATE FUNCTION claim_verification_send(p_email text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE today date := (statement_timestamp() AT TIME ZONE 'UTC')::date; claimed boolean;
BEGIN
  INSERT INTO sentinel_identity.verification_sends(email_hash,day,sent,last_sent_at)
  VALUES (encode(sha256(convert_to(lower(p_email),'UTF8')),'hex'),today,1,statement_timestamp())
  ON CONFLICT(email_hash) DO UPDATE
     SET sent=CASE WHEN verification_sends.day=today THEN verification_sends.sent+1 ELSE 1 END,
         day=today, last_sent_at=statement_timestamp()
   WHERE verification_sends.last_sent_at < statement_timestamp()-interval '5 minutes'
     AND (verification_sends.day<>today OR verification_sends.sent<5);
  claimed := FOUND;
  DELETE FROM sentinel_identity.verification_sends WHERE last_sent_at < statement_timestamp()-interval '2 days';
  RETURN claimed;
END $$;

-- Accepts only an account created moments ago, still unconfirmed and with no workspace, so it cannot be
-- used to attach a workspace to someone else's existing account.
CREATE FUNCTION record_open_signup(p_user_id text, p_email text, p_workspace_name text, p_terms_version text, p_nonce_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  INSERT INTO sentinel_identity.open_signups(user_id,workspace_name,terms_version,browser_nonce_hash)
  SELECT u.id,btrim(p_workspace_name),p_terms_version,p_nonce_hash FROM sentinel_identity."user" u
   WHERE u.id=p_user_id AND u.email=lower(p_email) AND NOT u."emailVerified"
     AND u."createdAt" > statement_timestamp()-interval '5 minutes'
     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=u.id)
  ON CONFLICT(user_id) DO NOTHING;
  RETURN FOUND;
END $$;

-- Runs after Better Auth marks the address confirmed. Idempotent: the row lock and the workspace_id check
-- mean a repeated or concurrent call creates nothing further.
CREATE FUNCTION provision_open_signup_workspace(p_user_id text, p_email text) RETURNS uuid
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
  INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES ('workspace.self_service_created',p_user_id,true);
  RETURN created;
END $$;

-- Only self-service accounts that never confirmed. Invited accounts follow their invitation's expiry.
CREATE FUNCTION purge_expired_open_signups() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE purged integer;
BEGIN
  -- Every filter sits inside the LIMIT, so rows that must be kept can never fill the batch and stall it.
  DELETE FROM sentinel_identity."user" d
   WHERE d.id IN (SELECT u.id FROM sentinel_identity.open_signups o JOIN sentinel_identity."user" u ON u.id=o.user_id
                   WHERE o.workspace_id IS NULL AND o.accepted_at < statement_timestamp()-interval '24 hours'
                     AND NOT u."emailVerified"
                     AND NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=u.id)
                   ORDER BY o.accepted_at LIMIT 500);
  GET DIAGNOSTICS purged = ROW_COUNT;
  RETURN purged;
END $$;

CREATE FUNCTION claim_existing_account_notice(p_user_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  INSERT INTO sentinel_identity.existing_account_notices(user_id,sent_at)
  SELECT u.id,statement_timestamp() FROM sentinel_identity."user" u WHERE u.id=p_user_id
  ON CONFLICT(user_id) DO UPDATE SET sent_at=EXCLUDED.sent_at
   WHERE existing_account_notices.sent_at < statement_timestamp()-interval '1 hour';
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION claim_open_signup_slot(integer), release_open_signup_slot(), release_unconfirmed_open_signup(text),
  open_signup_confirmation_allowed(text,text), claim_verification_send(text), record_open_signup(text,text,text,text,text),
  provision_open_signup_workspace(text,text), purge_expired_open_signups(), claim_existing_account_notice(text) FROM PUBLIC;
