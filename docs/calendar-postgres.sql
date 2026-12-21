BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE SCHEMA palz_calendar;
REVOKE ALL ON SCHEMA palz_calendar FROM PUBLIC;
CREATE TABLE palz_calendar.snapshot_v1 (
  slot boolean PRIMARY KEY CHECK (slot),
  sheet_version text NOT NULL,
  captured_at timestamptz NOT NULL,
  payload bytea NOT NULL
);
CREATE ROLE palz_calendar_cache NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_calendar_cache SET statement_timeout = '3s';
GRANT CONNECT ON DATABASE neondb TO palz_calendar_cache;
GRANT USAGE ON SCHEMA palz_calendar TO palz_calendar_cache;
GRANT SELECT, INSERT, UPDATE ON palz_calendar.snapshot_v1 TO palz_calendar_cache;
COMMIT;
