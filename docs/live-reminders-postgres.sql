BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE SCHEMA palz_reminders;
REVOKE ALL ON SCHEMA palz_reminders FROM PUBLIC;
CREATE TABLE palz_reminders.store_v1 (
  slot boolean PRIMARY KEY CHECK (slot),
  revision bigint NOT NULL CHECK (revision >= 0),
  payload bytea NOT NULL
);
CREATE ROLE palz_reminders_app NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_reminders_app SET statement_timeout = '4s';
GRANT CONNECT ON DATABASE neondb TO palz_reminders_app;
GRANT USAGE ON SCHEMA palz_reminders TO palz_reminders_app;
GRANT SELECT, INSERT, UPDATE ON palz_reminders.store_v1 TO palz_reminders_app;
COMMIT;
