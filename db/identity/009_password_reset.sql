-- Separate, hashed address throttle for password reset mail. This table stores no addresses.
CREATE TABLE password_reset_sends (
  email_hash char(64) PRIMARY KEY CHECK (email_hash ~ '^[a-f0-9]{64}$'),
  day date NOT NULL,
  sent integer NOT NULL CHECK (sent > 0),
  last_sent_at timestamptz NOT NULL
);
CREATE INDEX password_reset_sends_age_idx ON password_reset_sends(last_sent_at);

CREATE FUNCTION claim_password_reset_send(p_email text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
DECLARE today date := (statement_timestamp() AT TIME ZONE 'UTC')::date; touched integer; key char(64);
BEGIN
  IF p_email IS NULL OR length(p_email)>254 THEN RETURN false; END IF;
  key := encode(sha256(convert_to(lower(p_email),'UTF8')),'hex');
  PERFORM pg_advisory_xact_lock(728240038);
  DELETE FROM sentinel_identity.password_reset_sends WHERE last_sent_at < statement_timestamp()-interval '2 days';
  IF NOT EXISTS(SELECT 1 FROM sentinel_identity.password_reset_sends WHERE email_hash=key)
     AND (SELECT count(*) FROM sentinel_identity.password_reset_sends)>=100000 THEN RETURN false; END IF;
  INSERT INTO sentinel_identity.password_reset_sends(email_hash,day,sent,last_sent_at)
  VALUES(key,today,1,statement_timestamp())
  ON CONFLICT(email_hash) DO UPDATE
     SET sent=CASE WHEN password_reset_sends.day=today THEN password_reset_sends.sent+1 ELSE 1 END,
         day=today,last_sent_at=statement_timestamp()
   WHERE password_reset_sends.last_sent_at < statement_timestamp()-interval '5 minutes'
     AND (password_reset_sends.day<>today OR password_reset_sends.sent<5);
  GET DIAGNOSTICS touched = ROW_COUNT;
  RETURN touched>0;
END $$;
REVOKE ALL ON FUNCTION claim_password_reset_send(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_password_reset_send(text) TO sentinel_identity_app;

