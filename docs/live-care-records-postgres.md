# Handover, intake and belongings

The live Apps Script project uses the existing encrypted booking journal and its
append-only Neon role. Handover has an independent switch. Intake and belongings
share a switch because a single Care row stores answers, safety flags, items
and photo references. Owner stay links and handover requests remain restricted
to the private owner workbook and their encrypted revisions.
If there is no configured owner workbook, the first cutover provisions a
restricted care-only workbook. It leaves the Sales settings and access key alone.

The owner editor can run these functions under the booking lock.

| Scope | Read-only check | Enable PostgreSQL | Reconcile and return to Sheets |
| --- | --- | --- | --- |
| Handover | verifyLiveHandoverPostgres | cutoverLiveHandoverPostgres | rollbackLiveHandoverToSheets |
| Intake and belongings | verifyLiveCareRecordsPostgres | cutoverLiveCareRecordsPostgres | rollbackLiveCareRecordsToSheets |

Run the check before and after enabling each scope. Compare counts, fingerprints,
pending status and the match against the encrypted journal. The switch is written
only after the checkpoint has been read back. Writes commit a new encrypted
revision, then update and verify the corresponding Sheets row. The app still
reads those projections, including when assembling the daily roster.

Rollback pauses writes for this scope, checks the epoch, verifies the full revision
chain and reconciles a pending row only if it still matches the recorded prior
values. It then checks all rows again before unlocking. A competing edit or a
failed readback keeps the scope paused. Resolve the mismatch before retrying.
Avoid sorting or editing these tabs directly during the migration.

Signed PDFs, signatures and uploaded photos stay in Drive. The private owner
link worksheet also contains small inline JPEG previews, which are encrypted
with the other link fields. Booking fields, delivery notifications and upload
retry properties use their existing paths.
