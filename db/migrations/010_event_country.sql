-- Approximate country of an event's source address, resolved in-process at ingest from an operator-supplied
-- country file. Only the two-letter code is derived; src_ip keeps its existing retention and access rules.
ALTER TABLE events ADD COLUMN src_country char(2)
  CHECK (src_country IS NULL OR src_country ~ '^[A-Z]{2}$');

-- Serves the 7-day attack-origin aggregate without scanning events that have no resolved country.
CREATE INDEX events_workspace_country_received_idx
  ON events (workspace_id, received_at)
  WHERE src_country IS NOT NULL;
