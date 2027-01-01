-- The workspace log can now say that a person with an existing account accepted an invitation.
ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_action_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_action_check
  CHECK (action IN ('events.ingested','case.created','case.updated','case.reported','retention.applied','limits.updated','collector.issued','collector.revoked','finding.triaged','endpoint.code_issued','endpoint.enrolled','endpoint.approved','endpoint.revoked','uptime.added','uptime.removed','member.invited','member.invite_cancelled','member.joined','member.changed','member.removed','ai.enabled','ai.disabled'));
