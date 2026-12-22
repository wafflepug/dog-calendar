BEGIN;
CREATE SCHEMA palz_booking_writes;
REVOKE ALL ON SCHEMA palz_booking_writes FROM PUBLIC;
CREATE TABLE palz_booking_writes.epochs (epoch uuid PRIMARY KEY, target bytea NOT NULL);
CREATE TABLE palz_booking_writes.revisions (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  epoch uuid NOT NULL REFERENCES palz_booking_writes.epochs(epoch),
  mutation_id text NOT NULL CHECK (mutation_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  stay_id uuid NOT NULL,
  payload bytea NOT NULL,
  UNIQUE (epoch,mutation_id)
);
CREATE ROLE palz_booking_writes_app NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_booking_writes_app SET statement_timeout='4s';
GRANT CONNECT ON DATABASE neondb TO palz_booking_writes_app;
GRANT USAGE ON SCHEMA palz_booking_writes TO palz_booking_writes_app;
GRANT SELECT, INSERT ON palz_booking_writes.epochs, palz_booking_writes.revisions TO palz_booking_writes_app;
COMMIT;
