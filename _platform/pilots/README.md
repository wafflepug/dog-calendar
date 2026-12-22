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
