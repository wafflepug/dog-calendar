# Private Sales cutover

Sales stays on its private workbook until an owner runs the cutover. This
migration uses a separate append-only role, encryption key and epoch on the
existing live Neon project. The sample rollback workbook and its credentials
are independent.

After the free allowance resets, confirm that the configured live endpoint is
available and has pgcrypto installed. Apply live-private-sales-postgres.sql once
in that database. Supply a new login password for palz_private_sales_app and
store it in the live script property PALZ_PRIVATE_SALES_PASSWORD. Generate an
independent encryption key for PALZ_PRIVATE_SALES_KEY. Both values require 64
lowercase hexadecimal characters. Keep credentials out of SQL history, logs
and version control.

Run these owner functions from Apps Script under the existing script lock.

1. verifyLivePrivateSalesPostgres checks the restricted workbook, historical
   revisions, payments, refunds, and database permissions. Counts include
   historical payment snapshots, so they are not revenue totals.
2. cutoverLivePrivateSalesPostgres imports every revision in order. It verifies
   the encrypted round trip and rereads the workbook before setting the active
   epoch. Failed imports remain inactive. Only a verified cutover changes Sales.
3. Run verifyLivePrivateSalesPostgres again and compare the counts. The
   private workbook remains a checked copy. Avoid manual edits and sorting.
4. rollbackLivePrivateSalesToSheets pauses Sales, verifies the ordered history
   and restores a missing tail from a confirmed pending save. It only releases
   the switch after matching every cell. A conflicting row, unconfirmed commit
   or unavailable database keeps the rollback paused. Resolve the discrepancy
   before retrying. Never clear the storage property to bypass verification.

The stored hashes cover the full ordered ledger, including timestamps, change
IDs and JSON. A retry after a confirmed insert recovers its projection before
checking the original change ID. A missing insert after a timeout requires
owner review because a delayed database operation could still commit.
