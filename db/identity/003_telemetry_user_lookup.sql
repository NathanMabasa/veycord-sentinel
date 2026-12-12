-- Permit the telemetry runtime to resolve the explicitly granted user columns.
-- This does not grant access to identity tables or additional user fields.
GRANT USAGE ON SCHEMA sentinel_identity TO sentinel_app;
