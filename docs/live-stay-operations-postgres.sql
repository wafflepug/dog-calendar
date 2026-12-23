BEGIN;
CREATE SCHEMA palz_stay_operations;
REVOKE ALL ON SCHEMA palz_stay_operations FROM PUBLIC;
CREATE TABLE palz_stay_operations.epochs (epoch uuid PRIMARY KEY, target bytea NOT NULL);
CREATE TABLE palz_stay_operations.revisions (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  epoch uuid NOT NULL REFERENCES palz_stay_operations.epochs,
  revision uuid NOT NULL,
  stay_id uuid NOT NULL,
  payload bytea NOT NULL,
  UNIQUE (epoch,revision)
);
CREATE INDEX ON palz_stay_operations.revisions (epoch,stay_id,seq);
CREATE TABLE palz_stay_operations.projections (
  epoch uuid NOT NULL,
  revision uuid NOT NULL,
  PRIMARY KEY (epoch,revision),
  FOREIGN KEY (epoch,revision) REFERENCES palz_stay_operations.revisions(epoch,revision)
);
GRANT USAGE ON SCHEMA palz_stay_operations TO palz_booking_writes_app;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA palz_stay_operations TO palz_booking_writes_app;
COMMIT;
