-- The "you already have an account" notice greets the owner by the account's name. Until the address is confirmed,
-- that name came from whoever filled in the sign-up form, who may not own the address, so nothing is sent.
-- Same signature as 008, so existing grants carry over.
CREATE OR REPLACE FUNCTION claim_existing_account_notice(p_user_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sentinel_identity AS $$
BEGIN
  INSERT INTO sentinel_identity.existing_account_notices(user_id,sent_at)
  SELECT u.id,statement_timestamp() FROM sentinel_identity."user" u WHERE u.id=p_user_id AND u."emailVerified"
  ON CONFLICT(user_id) DO UPDATE SET sent_at=EXCLUDED.sent_at
   WHERE existing_account_notices.sent_at < statement_timestamp()-interval '1 hour';
  RETURN FOUND;
END $$;

-- Invited accounts still waiting for confirmation were created with a password from the sign-up form. The person who
-- confirms now chooses it, so the old ones are cleared and no later step, operator action included, can activate them.
UPDATE sentinel_identity.account a SET password=NULL,"updatedAt"=now()
  FROM sentinel_identity."user" u
 WHERE u.id=a."userId" AND a."providerId"='credential' AND NOT u."emailVerified"
   AND NOT EXISTS (SELECT 1 FROM sentinel_identity.open_signups o WHERE o.user_id=u.id)
   AND NOT EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=u.id);
