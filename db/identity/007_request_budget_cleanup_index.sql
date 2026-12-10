-- Per-client and per-account budgets create a row per key; the periodic sweep finds expired rows by start time.
CREATE INDEX IF NOT EXISTS request_budget_started_idx ON sentinel_identity.request_budget (started_at);
