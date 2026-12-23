# Live check-ins and check-outs on PostgreSQL

This cutover covers the existing check-in, standard check-out and early
check-out routes. The live Neon journal is append-only and stores encrypted
before and after values for the operation fields. The existing restricted
booking writer is also granted append-only access to this namespace.
Existing operation rows are the baseline. No historical rows are moved.

The backend commits an operation before updating its existing Stay ID row
in `Stay_Operations`. Today, Calendar, Guests and other existing workflows
keep reading that worksheet. The backend verifies the operation fields
with a Sheets readback before recording a projection receipt in Neon.
An interrupted projection is retried from its original journal entry.
Booking edits can still change the booking description and dates. Recovery
finds the current booking by Stay ID and keeps those fields current.

On the existing Neon Free live-shadow project, apply
`live-stay-operations-postgres.sql`. Use the Apps Script editor to run
`verifyLiveStayOperationsPostgres`, then `cutoverLiveStayOperationsPostgres`
after the merged version is deployed. Run the verify function again to
confirm PostgreSQL mode and inspect the pending count. Credentials come
from the existing production booking writer configuration.

For rollback, run `rollbackLiveStayOperationsToSheets` in the Apps Script
editor. It takes the same lock as check-in and check-out and records
rollback mode before replay. It verifies the destination and reads back
every pending operation before acknowledging its projection. Previously
acknowledged writes already passed readback. They are not overwritten.
A conflicting, deleted or unverifiable pending row keeps these routes
paused. Resolve the discrepancy before rerunning rollback. The script
restores Sheets mode only after every operation is acknowledged.

Run `node --test tests/stay-operation-backend.test.js tests/stay-operation-frontend.test.js tests/stable-stay-backend.test.js`
for the route and recovery checks.
