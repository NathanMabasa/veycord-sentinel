CREATE UNIQUE INDEX collector_credentials_token_hash_global_idx ON collector_credentials(token_hash);

CREATE FUNCTION resolve_collector_workspace(p_token_hash text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT workspace_id FROM public.collector_credentials
   WHERE token_hash=p_token_hash AND revoked_at IS NULL AND expires_at>statement_timestamp()
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION resolve_collector_workspace(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_collector_workspace(text) TO sentinel_app;
