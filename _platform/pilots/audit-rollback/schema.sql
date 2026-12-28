BEGIN;
CREATE SCHEMA palz_sample_audit_history;
SET LOCAL search_path=palz_sample_audit_history,pg_catalog;
CREATE TABLE gate(open boolean NOT NULL);
INSERT INTO gate VALUES(true);
CREATE TABLE events(position int PRIMARY KEY, cells jsonb NOT NULL CHECK(jsonb_array_length(cells)=13),
  event_id text GENERATED ALWAYS AS (cells->>1) STORED UNIQUE CHECK(event_id LIKE 'sample-%'));
CREATE FUNCTION require_open() RETURNS trigger LANGUAGE plpgsql SET search_path=palz_sample_audit_history,pg_catalog AS $$
BEGIN
  IF NOT (SELECT open FROM gate FOR UPDATE) THEN RAISE EXCEPTION 'Sample audit paused'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER audit_lock BEFORE INSERT OR UPDATE OR DELETE ON events FOR EACH ROW EXECUTE FUNCTION require_open();
INSERT INTO events(position,cells) VALUES
(1,'["2026-10-15T09:00:00Z","sample-move","Boarding","Booking Dates Moved","Sample Milo","Boarding","Bookings!A2","Extended one day","End Date","{\"stayId\":\"00000000-0000-4000-8000-0000000000a1\",\"dogId\":\"00000000-0000-4000-8000-0000000000a2\",\"dogName\":\"Sample Milo\",\"startDate\":\"2026-11-01\",\"endDate\":\"2026-11-10\"}","{\"stayId\":\"00000000-0000-4000-8000-0000000000a1\",\"dogId\":\"00000000-0000-4000-8000-0000000000a2\",\"dogName\":\"Sample Milo\",\"startDate\":\"2026-11-01\",\"endDate\":\"2026-11-11\"}","Sample","Sample sitter"]'),
(2,'["2026-10-15T09:01:00Z","sample-early","Stay changes","Care details","Sample Milo","","00000000-0000-4000-8000-0000000000a1|00000000-0000-4000-8000-0000000000a2","","Feeding","","{\"changes\":[{\"label\":\"Feeding\",\"before\":\"7am\",\"after\":\"8am\"}]}","Sample","Sample sitter"]'),
(3,'["2026-10-15T09:01:00Z","sample-other","Stay changes","Care details","Sample Milo","","00000000-0000-4000-8000-0000000000b1|00000000-0000-4000-8000-0000000000b2","","Feeding","","{\"changes\":[{\"label\":\"Feeding\",\"before\":\"9am\",\"after\":\"10am\"}]}","Sample","Sample sitter"]'),
(4,'["2026-10-15T09:01:00Z","sample-latest","Stay changes","Care details","Sample Milo","","00000000-0000-4000-8000-0000000000a1|00000000-0000-4000-8000-0000000000a2","","Feeding","","{\"changes\":[{\"label\":\"Feeding\",\"before\":\"8am\",\"after\":\"6pm\"}]}","Sample","Sample sitter"]');
CREATE TABLE checkpoint AS SELECT * FROM events WHERE position<=2;
UPDATE gate SET open=false;
CREATE VIEW rollback_snapshot AS SELECT jsonb_build_object(
  'open',(SELECT open FROM gate),
  'checkpoint',(SELECT jsonb_agg(cells ORDER BY position) FROM checkpoint),
  'events',(SELECT jsonb_agg(cells ORDER BY position) FROM events)) AS payload;
CREATE ROLE palz_sample_audit_reader NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_sample_audit_reader SET default_transaction_read_only=on;
ALTER ROLE palz_sample_audit_reader SET statement_timeout='5s';
GRANT CONNECT ON DATABASE neondb TO palz_sample_audit_reader;
GRANT USAGE ON SCHEMA palz_sample_audit_history TO palz_sample_audit_reader;
GRANT SELECT ON rollback_snapshot TO palz_sample_audit_reader;
COMMIT;
