BEGIN;
CREATE SCHEMA palz_care_activity;
REVOKE ALL ON SCHEMA palz_care_activity FROM PUBLIC;
CREATE TABLE palz_care_activity.checkpoints (
  epoch uuid PRIMARY KEY,
  payload bytea NOT NULL
);
CREATE TABLE palz_care_activity.events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  epoch uuid NOT NULL REFERENCES palz_care_activity.checkpoints,
  event_id uuid NOT NULL,
  stay_id uuid NOT NULL,
  baseline boolean NOT NULL,
  payload bytea NOT NULL,
  UNIQUE(epoch,event_id)
);
CREATE INDEX ON palz_care_activity.events(epoch,stay_id,seq);
CREATE ROLE palz_care_activity_app NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_care_activity_app SET statement_timeout='4s';
GRANT CONNECT ON DATABASE neondb TO palz_care_activity_app;
GRANT USAGE ON SCHEMA palz_care_activity TO palz_care_activity_app;
GRANT SELECT, INSERT ON palz_care_activity.checkpoints, palz_care_activity.events TO palz_care_activity_app;
COMMIT;
