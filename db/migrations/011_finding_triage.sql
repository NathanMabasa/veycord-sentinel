-- Analysts move findings between new, investigating and resolved. The runtime role may change only the status
-- column, so a compromised request path still cannot rewrite a finding's rule, evidence or severity.
ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_action_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_action_check
  CHECK (action IN ('events.ingested','case.created','case.updated','case.reported','retention.applied','limits.updated','collector.issued','collector.revoked','finding.triaged'));

GRANT UPDATE (status) ON findings TO sentinel_app;
