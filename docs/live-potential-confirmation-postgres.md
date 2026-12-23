# Live Potential Stay confirmation

The confirmation route commits an encrypted revision to the existing
Neon booking journal under a separate epoch and feature flag. It promotes
the same Stay ID in the booking worksheet and verifies the projected
dates, booking type, identity and edited fields. Capacity checks run
through the existing validator before the journal commit. The existing
Dog ID is preserved for a returning pet. A new Dog ID is recorded in
the journal before projection so recovery uses the same value.

The live booking worksheet stays in sync for dependent workflows.
Potential Stay creation, editing and removal stay on their existing
routes. No database schema or paid service is required.

After the merged Apps Script version is deployed, run
`verifyLivePotentialConfirmationsPostgres` in the owner editor. Run
`cutoverLivePotentialConfirmationsPostgres` and verify again. This flag
is independent of the confirmed booking create and stay date edit flag.

To restore Sheets-first confirmations, run
`rollbackLivePotentialConfirmationsToSheets`. It holds the booking
write lock, pauses confirmations, and verifies durable receipts for the
confirmation epoch. It projects pending rows against the original
values, repairs the intake linkage and rereads the saved rows. A conflicting
row keeps confirmations paused. Previously verified rows and the other
booking epoch are outside the replay.

Run `node --test tests/stable-stay-backend.test.js` for the route,
receipt, returning-pet, and rollback checks.
