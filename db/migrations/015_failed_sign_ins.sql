-- Counts separate failed sign-in events for rule VC-008. The index holds only failed sign-ins, so counting stops after
-- a handful of rows however many other events a source sends. Its condition must match failedSignIn in
-- server/storage/postgres-store.ts word for word, or PostgreSQL will not use it.
CREATE INDEX events_failed_sign_in_idx ON events (workspace_id, source, timestamp)
  WHERE lower(attributes->>'category') = 'authentication'
    AND (lower(outcome) IN ('failure','failed','denied') OR lower(attributes->>'action') = 'login_failed')
    AND attributes->>'failureCount' IS NULL;

ALTER TABLE workspaces ADD COLUMN failed_sign_in_threshold smallint NOT NULL DEFAULT 5
  CHECK (failed_sign_in_threshold BETWEEN 5 AND 25);

CREATE FUNCTION public.set_failed_sign_in_threshold(p_threshold integer, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, sentinel_identity, pg_temp
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_previous smallint;
  v_maximum integer;
BEGIN
  IF v_workspace IS NULL OR p_threshold IS NULL OR p_threshold NOT BETWEEN 5 AND 25 OR p_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM sentinel_identity.memberships m
        WHERE m.workspace_id = v_workspace AND m.user_id = p_actor AND m.active = true AND m.role = 'admin'
     ) THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.failed_sign_in_threshold, w.max_audit_entries INTO v_previous, v_maximum
    FROM public.workspaces w WHERE w.id = v_workspace FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_previous = p_threshold THEN RETURN true; END IF;
  -- Raising the number hides activity, so it never happens without a record.
  IF (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace) >= v_maximum THEN RETURN false; END IF;
  UPDATE public.workspaces SET failed_sign_in_threshold = p_threshold WHERE id = v_workspace;
  INSERT INTO public.audit_entries (id, workspace_id, action, actor, resource_id, details)
  VALUES (gen_random_uuid(), v_workspace, 'limits.updated', 'user', NULL,
          jsonb_build_object('failedSignInThreshold', p_threshold, 'previous', v_previous, 'actorId', p_actor));
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.set_failed_sign_in_threshold(integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_failed_sign_in_threshold(integer,text) TO sentinel_app;
