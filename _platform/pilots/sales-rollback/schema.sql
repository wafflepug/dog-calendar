BEGIN;
CREATE SCHEMA palz_sample_sales;
SET LOCAL search_path=palz_sample_sales,pg_catalog;
CREATE TABLE gate(open boolean NOT NULL);
INSERT INTO gate VALUES(true);
CREATE TABLE ledger(
  position int PRIMARY KEY, stay uuid NOT NULL, revision uuid UNIQUE NOT NULL,
  change_id uuid NOT NULL, saved text NOT NULL, sale text NOT NULL,
  UNIQUE(stay,change_id),
  CHECK(stay::text IN ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000b1')),
  CHECK(sale::jsonb->>'dogName'='Sample Milo')
);
CREATE FUNCTION guard() RETURNS trigger LANGUAGE plpgsql SET search_path=palz_sample_sales,pg_catalog AS $$
BEGIN
  IF NOT (SELECT open FROM gate FOR UPDATE) THEN RAISE EXCEPTION 'Sample sales paused'; END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_freeze BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ledger FOR EACH STATEMENT EXECUTE FUNCTION guard();
INSERT INTO ledger SELECT n,
  ('00000000-0000-4000-8000-0000000000'||CASE WHEN n=2 THEN 'b1' ELSE 'a1' END)::uuid,
  ('00000000-0000-4000-8000-0000000000c'||n)::uuid,
  ('00000000-0000-4000-8000-0000000000d'||greatest(n,2))::uuid,
  '2026-01-0'||n||'T10:00:00Z',
  '{"dogName":"Sample Milo","startDate":"2026-01-01","endDate":"2026-01-03","channel":"direct","priceType":"nightly","rate":5000,"total":10000,"dueDate":"2026-01-03","payments":'||
  CASE WHEN n<3 THEN '[]' WHEN n=3 THEN '[{"cents":10000,"date":"2026-01-01","method":"Cash"}]'
  ELSE '[{"cents":10000,"date":"2026-01-01","method":"Cash"},{"cents":2500,"date":"2026-01-02","method":"Cash","kind":"refund"}]' END||
  ',"expenses":0,"bookkeepingNote":"Sample stay"}' FROM generate_series(1,4) n;
UPDATE gate SET open=false;
CREATE VIEW snapshot AS SELECT jsonb_agg(jsonb_build_array(stay,revision,change_id,saved,sale) ORDER BY position) AS payload FROM ledger WHERE NOT (SELECT open FROM gate);
CREATE ROLE palz_sample_sales_reader NOINHERIT NOBYPASSRLS;
ALTER ROLE palz_sample_sales_reader SET default_transaction_read_only=on;
GRANT CONNECT ON DATABASE neondb TO palz_sample_sales_reader;
GRANT USAGE ON SCHEMA palz_sample_sales TO palz_sample_sales_reader;
GRANT SELECT ON snapshot TO palz_sample_sales_reader;
COMMIT;
SELECT count(*) AS revisions FROM palz_sample_sales.ledger;
