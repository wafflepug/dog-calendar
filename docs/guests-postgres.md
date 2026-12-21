# Guests PostgreSQL reads

Guests reads Staying, Arriving, and Past through the production Apps Script
deployment. Later arrivals use the same PostgreSQL snapshot as the first seven
days and only render when requested. Profile detail, care edits, booking saves,
and facility operations keep their existing Apps Script and Sheets routes.

The dedicated Neon role accesses two encrypted cache records. Google Sheets
supplies the next snapshot on a cold, expired, or invalidated read. The snapshot
is only served for the current Sydney day and within 60 seconds of capture.
Calendar and directory data versions invalidate cache after Sheets changes. If
the PostgreSQL request is slow or fails, the client uses the original Sheets
read and retains its existing offline behavior. The Sheets roster returns
later arrivals with the current list, with support for the existing cached CSV
when a legacy response reports no later-arrival dataset.

Run the SQL in guests-postgres.sql on the existing Neon shadow database. Set a
random 64-character lowercase hex password for the palz_guests_cache login and
a separate random 64-character lowercase hex encryption key. Store them in
the production Apps Script server properties PALZ_GUESTS_POSTGRES_PASSWORD and
PALZ_GUESTS_POSTGRES_KEY. Use PALZ_GUESTS_POSTGRES_ENABLED=false until the
compatible frontend and backend are deployed. Flip it to true and test both
active and past reads. Set it back to false to restore the Sheets-first
behavior on the next Guests refresh. No booking data needs to be migrated
back on rollback.
