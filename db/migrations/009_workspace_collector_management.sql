-- Allow authenticated workspace administrators to manage source credentials
-- through fixed-scope functions. The runtime role never receives direct write
-- privileges on collector_credentials.
CREATE FUNCTION public.issue_collector_credential(
  p_id uuid, p_source text, p_token_hash text, p_ttl_hours integer, p_actor text
) RETURNS TABLE(id uuid, source text, created_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, sentinel_identity
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_used bigint;
  v_maximum integer;
BEGIN
  IF v_workspace IS NULL OR p_id IS NULL
     OR p_source !~ '^[a-z][a-z0-9._-]{0,79}$'
     OR p_token_hash !~ '^[a-f0-9]{64}$'
     OR p_ttl_hours NOT BETWEEN 1 AND 2160
     OR p_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM sentinel_identity.memberships m
        WHERE m.workspace_id = v_workspace AND m.user_id = p_actor
          AND m.active = true AND m.role = 'admin'
     ) THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.max_audit_entries,
         (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace)
    INTO v_maximum, v_used
    FROM public.workspaces w WHERE w.id = v_workspace FOR UPDATE;
  IF NOT FOUND OR v_used >= v_maximum THEN RETURN; END IF;
  IF (SELECT count(*) FROM public.collector_credentials c WHERE c.workspace_id = v_workspace) >= 32 THEN RETURN; END IF;

  RETURN QUERY
    INSERT INTO public.collector_credentials (id,workspace_id,source,token_hash,expires_at)
    VALUES (p_id,v_workspace,p_source,p_token_hash,statement_timestamp() + p_ttl_hours * interval '1 hour')
    RETURNING collector_credentials.id,collector_credentials.source::text,collector_credentials.created_at,collector_credentials.expires_at;

  INSERT INTO public.audit_entries (id,workspace_id,action,actor,resource_id,details)
  VALUES (gen_random_uuid(),v_workspace,'collector.issued','user',p_id,jsonb_build_object('source',p_source,'actorId',p_actor));
END
$$;
REVOKE ALL ON FUNCTION public.issue_collector_credential(uuid,text,text,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_collector_credential(uuid,text,text,integer,text) TO sentinel_app;

CREATE FUNCTION public.revoke_collector_credential(p_id uuid, p_actor text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, sentinel_identity
AS $$
DECLARE
  v_workspace uuid := NULLIF(current_setting('app.workspace_id', true), '')::uuid;
  v_maximum integer;
  v_audit_count bigint;
  v_changed integer;
BEGIN
  IF v_workspace IS NULL OR p_id IS NULL OR p_actor IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM sentinel_identity.memberships m
        WHERE m.workspace_id = v_workspace AND m.user_id = p_actor
          AND m.active = true AND m.role = 'admin'
     ) THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_workspace::text, 74203031));
  SELECT w.max_audit_entries,
         (SELECT count(*) FROM public.audit_entries a WHERE a.workspace_id = v_workspace)
    INTO v_maximum, v_audit_count
    FROM public.workspaces w WHERE w.id = v_workspace FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.collector_credentials SET revoked_at = statement_timestamp()
   WHERE workspace_id = v_workspace AND id = p_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed = 0 THEN
    RETURN EXISTS (SELECT 1 FROM public.collector_credentials WHERE workspace_id = v_workspace AND id = p_id);
  END IF;

  -- Emergency revocation is allowed when the audit quota is full, bounded to
  -- one entry per lifetime credential in the 32-row credential budget.
  IF v_audit_count >= v_maximum + 32 THEN
    RAISE EXCEPTION 'revocation audit safety limit reached';
  END IF;
  INSERT INTO public.audit_entries (id,workspace_id,action,actor,resource_id,details)
  VALUES (gen_random_uuid(),v_workspace,'collector.revoked','user',p_id,jsonb_build_object('actorId',p_actor));
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.revoke_collector_credential(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_collector_credential(uuid,text) TO sentinel_app;
