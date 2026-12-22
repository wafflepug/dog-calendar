# Live Care Activity Log PostgreSQL routing

The production Apps Script remains responsible for active stay validation,
scheduled task identity, medication confirmation and audit writes. It routes
feeding, walk, and medication events to PostgreSQL for both manual and scheduled
completions. Pet Activity and Today use the same event records. Schedule setup
and booking data still use their existing Sheets routes.

Apply `live-care-activity-postgres.sql` to the existing production Neon Free
database after confirming pgcrypto is installed in the public schema. Configure
the dedicated role as LOGIN with an independent random 64-character hex
password. Store `PALZ_CARE_ACTIVITY_POSTGRES_PASSWORD` and a separate 64-character
hex `PALZ_CARE_ACTIVITY_POSTGRES_KEY` in the production Apps Script properties.

Run `verifyLiveCareActivityPostgres` in the owner editor for preflight. Then run
`cutoverLiveCareActivityPostgres` in the editor. The cutover holds the same lock
as Care Activity writes, protects the rollback tab, and compares the encrypted
checkpoint against the original Sheet before switching. If the tab did not yet
exist, cutover creates the standard seven-column tab as its rollback target.

For rollback, run `rollbackLiveCareActivityToSheets` from the same editor.
It pauses Care Activity saves, validates the original checkpoint and the new
PostgreSQL events, then appends only the missing suffix. It verifies the whole
tab, including the original rows, and confirms the PostgreSQL records did not
change before returning authority to Sheets. Failed verification leaves saves
paused. A retry verifies a completed restore without duplicating events. The
workbook owner retains direct edit access, so do not edit the protected tab
during cutover or rollback.

Run `node --test tests/live-care-activity-postgres.test.js` for the sample
tests of both write paths, durable event IDs, and interrupted rollback.
