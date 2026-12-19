ALTER TABLE cases
  ADD COLUMN disposition varchar(20) NOT NULL DEFAULT 'undetermined'
    CHECK (disposition IN ('undetermined','benign','confirmed','escalated')),
  ADD COLUMN assignee_id text,
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

CREATE TABLE case_activity (
  id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  case_id uuid NOT NULL,
  kind varchar(20) NOT NULL CHECK (kind IN ('created','note','status','disposition','assignment','evidence')),
  actor_id text,
  summary varchar(300) NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 300),
  finding_id uuid,
  event_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id,id),
  FOREIGN KEY (workspace_id,case_id) REFERENCES cases(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,finding_id) REFERENCES findings(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id,event_id) REFERENCES events(workspace_id,id) ON DELETE RESTRICT,
  CHECK ((finding_id IS NULL) OR kind='evidence'),
  CHECK ((event_id IS NULL) OR kind='evidence')
);
CREATE INDEX case_activity_timeline_idx ON case_activity(workspace_id,case_id,occurred_at,id);
ALTER TABLE case_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE case_activity FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON case_activity
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT ON case_activity TO sentinel_app;

ALTER TABLE audit_entries DROP CONSTRAINT audit_entries_action_check;
ALTER TABLE audit_entries ADD CONSTRAINT audit_entries_action_check
  CHECK (action IN ('events.ingested','case.created','case.updated','case.reported','retention.applied','limits.updated','collector.issued','collector.revoked'));
