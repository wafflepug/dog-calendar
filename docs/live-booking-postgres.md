# Live confirmed booking writes

Confirmed stay removals have their own switch. Run `verifyLiveConfirmedRemovalsPostgres`
before and after `cutoverLiveConfirmedRemovalsPostgres` from the owner editor.
Compare the row count, absent Stay ID count and fingerprint. The encrypted journal
records the target and survivor fingerprints before deleting one row from Sheets.
The app verifies the absence and all surviving cells before acknowledging the removal.

Run `rollbackLiveConfirmedRemovalsToSheets` to pause removal requests and reconcile
pending revisions. Completed removals stay absent. A changed target or survivor
grid stops pending replay for review. The switch returns to Sheets only after
receipt and absence checks succeed. Other booking switches keep their current settings.

The confirmed boarding create and stay-date edit actions commit an encrypted
revision to PostgreSQL before projecting their changes to Sheets. The
projection stays synchronous because capacity checks, check-in/out,
intake links, handover records, and other booking workflows still use
the existing Sheets layout. The app reports a successful save only after
that projection and its existing durable receipt complete. Potential stays
and intake-created legacy rows retain their existing write path.

Apply `live-booking-postgres.sql` in the existing live Neon Free project with
pgcrypto in the public schema. Enable LOGIN for the dedicated append-only
role. Configure independent 64-character hex values as
`PALZ_BOOKING_WRITES_PASSWORD` and `PALZ_BOOKING_WRITES_KEY` in the owner
Apps Script project.

Deploy the merged Apps Script release before invoking
`verifyLiveBookingWritesPostgres` from the owner editor. Run
`cutoverLiveBookingWritesPostgres` and verify again. The epoch is bound to the
existing booking worksheet. Existing rows are already in that worksheet and
only new confirmed booking revisions enter this journal.

Run `rollbackLiveBookingWritesToSheets` from the owner editor. It pauses the
two booking write actions under the existing mutation lock. It verifies
completed projections against their durable Sheets receipts, replays
unprojected revisions against the exact prior row, and checks the restored
identity, dates, and receipt. Legitimate later changes to an already verified
booking are preserved. A conflicting row or failed readback keeps the two
actions paused. If the database is unreachable, restore its availability
before retrying so the rollback can verify that the journal is complete.

Use `node --test tests/stable-stay-backend.test.js tests/stay-operation-backend.test.js`
to exercise the normal routes, retry, interrupted creation projection, and
rollback conflict handling with sample records.
