-- Self-service sign-up is confirmed with an eight-digit code typed on the sign-up page instead of a link.
-- Everything here can run twice: a failed deployment returns to the previous version by removing this version's row.

-- One code per waiting account. Only a keyed hash is stored, because eight digits are quickly guessed from a plain one.
CREATE TABLE IF NOT EXISTS signup_codes (
  user_id text PRIMARY KEY REFERENCES sentinel_identity."user"(id) ON DELETE CASCADE,
  code_hash char(64) NOT NULL CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL
);

-- A new code replaces the old one and its attempts. claim_verification_send() allows five emails a day for one address,
-- so five attempts for each code means at most 25 guesses a day.
CREATE OR REPLACE FUNCTION issue_signup_code(p_user_id text, p_code_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  INSERT INTO sentinel_identity.signup_codes(user_id,code_hash,expires_at)
  SELECT u.id,p_code_hash,statement_timestamp()+interval '15 minutes' FROM sentinel_identity."user" u
   WHERE u.id=p_user_id AND NOT u."emailVerified"
  ON CONFLICT(user_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,attempts=0,expires_at=EXCLUDED.expires_at;
  RETURN FOUND;
END $$;

-- Confirms the address and creates the workspace together. Only the browser that signed up can use up an attempt, so a
-- stranger cannot spend them. Every refusal looks the same, so the answer does not show which addresses have an account.
CREATE OR REPLACE FUNCTION confirm_signup_code(p_email text, p_nonce_hash text, p_code_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE waiting record;
BEGIN
  -- The user row is locked first, in the same order as a new sign-up that replaces this account, so the two cannot deadlock.
  -- Only for the browser that signed up: for anyone else nothing is locked or written, whether or not the address is waiting.
  PERFORM 1 FROM sentinel_identity."user" u WHERE u.email=lower(p_email) AND NOT u."emailVerified"
     AND EXISTS (SELECT 1 FROM sentinel_identity.open_signups o WHERE o.user_id=u.id AND o.browser_nonce_hash=p_nonce_hash) FOR UPDATE;
  -- The row lock makes simultaneous guesses wait for each other, so none escapes the count.
  SELECT c.user_id,c.code_hash,c.attempts,c.expires_at INTO waiting
    FROM sentinel_identity.signup_codes c
    JOIN sentinel_identity."user" u ON u.id=c.user_id
    JOIN sentinel_identity.open_signups o ON o.user_id=c.user_id
   WHERE u.email=lower(p_email) AND NOT u."emailVerified" AND o.workspace_id IS NULL AND o.browser_nonce_hash=p_nonce_hash
   FOR UPDATE OF c;
  IF NOT FOUND OR waiting.attempts >= 5 OR waiting.expires_at <= clock_timestamp() THEN RETURN NULL; END IF;
  IF waiting.code_hash IS DISTINCT FROM p_code_hash THEN
    UPDATE sentinel_identity.signup_codes SET attempts=attempts+1 WHERE user_id=waiting.user_id;
    RETURN NULL;
  END IF;
  UPDATE sentinel_identity."user" SET "emailVerified"=true,"updatedAt"=now() WHERE id=waiting.user_id;
  DELETE FROM sentinel_identity.signup_codes WHERE user_id=waiting.user_id;
  PERFORM sentinel_identity.provision_open_signup_workspace(waiting.user_id,lower(p_email));
  RETURN waiting.user_id;
END $$;

REVOKE ALL ON FUNCTION issue_signup_code(text,text), confirm_signup_code(text,text,text) FROM PUBLIC;
