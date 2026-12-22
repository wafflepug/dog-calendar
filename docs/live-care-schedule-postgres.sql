BEGIN;
CREATE SCHEMA palz_care_schedule;
REVOKE ALL ON SCHEMA palz_care_schedule FROM PUBLIC;

CREATE TABLE palz_care_schedule.checkpoints (
  epoch uuid PRIMARY KEY,
  payload bytea NOT NULL
);

CREATE TABLE palz_care_schedule.revisions (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  epoch uuid NOT NULL REFERENCES palz_care_schedule.checkpoints,
  stay_id uuid NOT NULL,
  revision uuid NOT NULL,
  predecessor text NOT NULL,
  baseline boolean NOT NULL,
  payload bytea NOT NULL,
  UNIQUE (epoch, revision),
  UNIQUE (epoch, stay_id, predecessor),
  CHECK (NOT baseline OR predecessor = '')
);
CREATE INDEX ON palz_care_schedule.revisions (epoch, stay_id, seq DESC);

CREATE ROLE palz_care_schedule_app NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_care_schedule_app SET statement_timeout = '4s';
GRANT CONNECT ON DATABASE neondb TO palz_care_schedule_app;
GRANT USAGE ON SCHEMA palz_care_schedule TO palz_care_schedule_app;
GRANT SELECT, INSERT ON palz_care_schedule.checkpoints, palz_care_schedule.revisions TO palz_care_schedule_app;
COMMIT;
