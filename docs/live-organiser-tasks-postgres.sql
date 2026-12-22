BEGIN;
CREATE SCHEMA palz_organiser_tasks;
REVOKE ALL ON SCHEMA palz_organiser_tasks FROM PUBLIC;
CREATE TABLE palz_organiser_tasks.store_v1 (
  slot boolean PRIMARY KEY CHECK (slot),
  revision bigint NOT NULL CHECK (revision >= 0),
  payload bytea NOT NULL
);
CREATE ROLE palz_organiser_tasks_app NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_organiser_tasks_app SET statement_timeout='4s';
GRANT CONNECT ON DATABASE neondb TO palz_organiser_tasks_app;
GRANT USAGE ON SCHEMA palz_organiser_tasks TO palz_organiser_tasks_app;
GRANT SELECT,INSERT,UPDATE ON palz_organiser_tasks.store_v1 TO palz_organiser_tasks_app;
COMMIT;
