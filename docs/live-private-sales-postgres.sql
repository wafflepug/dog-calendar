BEGIN;
CREATE SCHEMA palz_private_sales;
REVOKE ALL ON SCHEMA palz_private_sales FROM PUBLIC;
CREATE TABLE palz_private_sales.revisions (
  epoch uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  payload bytea NOT NULL,
  PRIMARY KEY (epoch, position)
);
CREATE ROLE palz_private_sales_app NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_private_sales_app SET statement_timeout='5s';
GRANT CONNECT ON DATABASE neondb TO palz_private_sales_app;
GRANT USAGE ON SCHEMA palz_private_sales TO palz_private_sales_app;
GRANT SELECT, INSERT ON palz_private_sales.revisions TO palz_private_sales_app;
COMMIT;
