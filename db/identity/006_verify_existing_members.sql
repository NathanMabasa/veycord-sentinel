-- Migration 005 made email confirmation mandatory at sign-in. Members admitted
-- before that policy (operator provisioning or an email-bound invitation) never
-- had a confirmation step, so without this they are locked out with no working
-- recovery path. Inactive members are included so a later reactivation cannot
-- strand them. Users without any membership are pending signups and stay unverified.
UPDATE sentinel_identity."user" u
   SET "emailVerified"=true, "updatedAt"=now()
 WHERE u."emailVerified"=false
   AND EXISTS (SELECT 1 FROM sentinel_identity.memberships m WHERE m.user_id=u.id);
