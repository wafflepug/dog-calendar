BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE SCHEMA palz_guests;
REVOKE ALL ON SCHEMA palz_guests FROM PUBLIC;
CREATE TABLE palz_guests.snapshot_v1 (
  roster text PRIMARY KEY CHECK (roster IN ('active', 'past')),
  local_day text NOT NULL,
  sheet_version text NOT NULL,
  captured_at timestamptz NOT NULL,
  payload bytea NOT NULL
);
CREATE ROLE palz_guests_cache NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_guests_cache SET statement_timeout = '3s';
GRANT CONNECT ON DATABASE neondb TO palz_guests_cache;
GRANT USAGE ON SCHEMA palz_guests TO palz_guests_cache;
GRANT SELECT, INSERT, UPDATE ON palz_guests.snapshot_v1 TO palz_guests_cache;
COMMIT;
