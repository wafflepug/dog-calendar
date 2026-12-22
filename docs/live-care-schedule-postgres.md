# Live care schedule migration

Only care schedule setup and edits move to PostgreSQL. The existing schedule
reads in the pet profile and Today use the same active store. Task occurrence
IDs and the Care Activity completion route are unchanged.

Apply the matching SQL to the live app's existing Neon Free database, with
pgcrypto in the public schema. Enable LOGIN for the dedicated
`palz_care_schedule_app` role. Configure the independent 64-character hex
password and encryption key as `PALZ_CARE_SCHEDULE_POSTGRES_PASSWORD` and
`PALZ_CARE_SCHEDULE_POSTGRES_KEY` in the owner Apps Script project.

After the GitHub Apps Script deployment is verified, run
`verifyLiveCareSchedulePostgres` in the editor. Then run
`cutoverLiveCareSchedulePostgres`. It uses the same script lock as schedule
edits, protects the original sheet, and checks the encrypted checkpoint
against the sheet before changing the write route. Rerun the verification to
confirm that PostgreSQL agrees with the journal and the rollback tab is
protected and bound to the verified workbook.

Run `rollbackLiveCareScheduleToSheets` from the editor to restore Sheets. It
keeps schedule edits paused while it validates the checkpoint and revision
history and verifies all four restored columns. It can resume a restore if
each row matches the checkpoint or expected output. An unexpected change or
failed readback keeps edits paused. A retry after a successful rollback
returns the stored receipt without rewriting Sheets. The workbook owner can
still edit the protected tab directly and should leave it untouched while it
is reserved for rollback.

Run `node --test tests/live-care-schedule-postgres.test.js` for the isolated
cutover, edit, occurrence ID, write pause and rollback cases.
