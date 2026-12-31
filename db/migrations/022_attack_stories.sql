-- Who caused an event, as far as the sender said: the same account in one app, and the same visitor. Both are hashes
-- made by the server (server/stories.ts), so linking adds no second copy of a name or an address. Events without them
-- are never linked. Older events stay as they are.
ALTER TABLE events
  ADD COLUMN person_key varchar(32) CHECK (person_key ~ '^[a-f0-9]{32}$'),
  ADD COLUMN visitor_key varchar(32) CHECK (visitor_key ~ '^[a-f0-9]{32}$');
CREATE INDEX events_person_time_idx ON events (workspace_id, person_key, timestamp) WHERE person_key IS NOT NULL;
CREATE INDEX events_visitor_time_idx ON events (workspace_id, visitor_key, timestamp) WHERE visitor_key IS NOT NULL;
-- Sign-ins are counted among sign-ins only. Otherwise ordinary requests afterwards could hide the failures.
CREATE INDEX events_person_sign_in_idx ON events (workspace_id, person_key, timestamp) WHERE person_key IS NOT NULL AND lower(attributes->>'category') = 'authentication';
CREATE INDEX events_visitor_sign_in_idx ON events (workspace_id, visitor_key, timestamp) WHERE visitor_key IS NOT NULL AND lower(attributes->>'category') = 'authentication';
