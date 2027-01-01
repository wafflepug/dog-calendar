# Care schedule PostgreSQL sample pilot

Run from the repository root after installing the locked dependencies with
`npm ci --prefix _platform`. The pilot uses disposable PostgreSQL via PGlite
and accepts only sample stay and pet IDs. It has no connection to the live
app, the marketing site, production Neon, or the production workbook.

```sh
node --test _platform/pilots/care-schedule.test.mjs
```

The drill verifies schedule creation, edits and clearing all slots, rejects
stale edits, and keeps unchanged occurrences linked to their completions.
It runs the existing Today schedule projection against a PostgreSQL snapshot
and against the restored sheet rows and compares the results.

The rollback switches the pilot to a state that pauses schedule writes before
restoring the four existing Sheets columns. It checks for unexpected changes,
verifies every saved cell, and resumes an interrupted restore without adding
duplicate rows. Once verification passes, the PostgreSQL write path closes.
A repeated check after that only verifies the sheet.

The automated suite uses a Sheets test double. In the separate Google Sheets
drill, the browser copied the PostgreSQL rollback output into a private sample
workbook and read back all 12 cells exactly, including the header. Automated
remote cell writes and hosted PostgreSQL were outside the verified path.

# Audit Log and stay-change history

Run `node --test _platform/pilots/audit-history.test.mjs` after the same dependency install.
The pilot uses a temporary PGlite database and sample events only. It preserves
the 13 audit columns and event order. The production readers run against a
local snapshot to check stay history and older intake matching. Rollback
pauses writes, rejects competing changes, resumes from a verified row prefix
and checks the entire restored sheet before closing PostgreSQL writes.

The automated test uses a Sheets test double. A separate browser drill copied
the two original events and appended two new events to a private Google Sheet.
All 65 cells matched, including the header. The browser drill did not use a
production workbook or a hosted database.

## Hosted sample audit rollback

The [protected automated tab](https://docs.google.com/spreadsheets/d/1SALiKqp7UCbtaSpB9Dz5gJhx9U3HOkBRXKFJAorLpPc/edit?gid=1620138906#gid=1620138906)
uses the bound script in `audit-rollback`. The SQL is a one-time setup for a fresh
sample database. The reader password belongs only in the script property
`SAMPLE_AUDIT_NEON_PASSWORD`. The installed reader can select the paused sample
view. The script is restricted to the named sample workbook.

The completed drill used `prepareAuditRollback` to seal the first two events.
`raceAuditRollback` held the lock during a concurrent `tryAuditEdit` request,
which returned blocked. The replay restored two more events, checked all 65
cells and verified the date-change evidence and both pets' history. Run
`replayAuditRollback` to recheck the result without adding rows. The owner
can bypass sheet protection directly, so replay also checks the saved prefix
and refuses unexpected cells. The production intake resolver was tested
separately against the saved sample grid.

## Automated sample push rollback

The [private sample workbook](https://docs.google.com/spreadsheets/d/1B5yrb48Fuqg7n-Ko9c5Fe9PUvoU0nIMa1g0_wPup5IM/edit)
uses a sealed PGlite snapshot from `push-rollback/build-sample.mjs`. The script
reads its embedded sample export and needs only the current spreadsheet and
the owner's email. It has no Firebase or network sender.

To create a new drill, use a fresh bound Apps Script directory for a private
workbook named `Palz Stay sample push rollback drill`. From `_platform`, run
`node pilots/push-rollback/build-sample.mjs BOOK_ID SCRIPT_DIRECTORY` and push
that directory to the new sample project. The generated snapshot is bound to
that workbook ID. Run `restorePushRollback` to protect and restore both tabs.
Replaying the same snapshot checks the saved rows and receipts without adding
duplicates. A partial restore resumes only from an exact prefix. An owner can
still edit a protected sheet directly, so conflicting rows stop the replay.

The hosted drill restored three subscriptions and five attempts. Two deliveries
were confirmed, one remains uncertain and one failed delivery is retryable.
The second run added zero rows. `tryPushEdit` confirmed that edits were blocked.
Run `node --test pilots/push-subscriptions.test.mjs` to exercise the simulated
senders, failed retries, lost acknowledgements and interrupted Sheets writes.
