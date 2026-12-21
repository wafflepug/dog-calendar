BEGIN;
CREATE SCHEMA palz_today;
REVOKE ALL ON SCHEMA palz_today FROM PUBLIC;
CREATE TABLE palz_today.snapshot (
  slot boolean PRIMARY KEY CHECK (slot),
  local_day text NOT NULL,
  sheet_version text NOT NULL,
  captured_at timestamptz NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object')
);
CREATE ROLE palz_today_cache NOINHERIT NOBYPASSRLS;
GRANT CONNECT ON DATABASE neondb TO palz_today_cache;
GRANT USAGE ON SCHEMA palz_today TO palz_today_cache;
GRANT SELECT, INSERT, UPDATE ON palz_today.snapshot TO palz_today_cache;
COMMIT;
