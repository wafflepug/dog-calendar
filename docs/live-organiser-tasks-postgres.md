# Live Organiser task migration

Only Organiser items whose type is `task` use PostgreSQL. They retain their
existing IDs, linked stays, priorities, and one-off or recurring completion
values. Shelves, sleep assignments, floorplans, and handover checklists keep
their current Google Sheets routes. Mixed Organiser reads report if the
PostgreSQL task portion is unavailable while still returning Sheets items.

Apply `live-organiser-tasks-postgres.sql` only to the production Neon project
with pgcrypto installed. Configure the role as LOGIN with an independent random
64-character lowercase hexadecimal password. Store it and a separate key in
`PALZ_ORGANISER_TASKS_POSTGRES_PASSWORD` and
`PALZ_ORGANISER_TASKS_POSTGRES_KEY` in the production Apps Script properties.

Run `verifyLiveOrganiserTasksPostgres` in the owner Apps Script editor.
After verifying the deployed frontend and backend, run
`cutoverLiveOrganiserTasksPostgres`. This acquires the same lock as Organiser
mutations, protects the existing task ranges, and verifies the PostgreSQL
checkpoint before switching the task write route.

Run `rollbackLiveOrganiserTasksToSheets` in that editor if a rollback is needed.
It pauses task writes, verifies the checkpoint and ordered journal, and
reconciles only the seven task columns. Existing non-task rows are never
written during reconciliation. New tasks are appended and deleted task cells
are cleared in place. The routine verifies all restored task cells and checks
the non-task rows before returning task writes to Sheets. A retry can continue
a partial restore when the present task cells match the original or expected
values. An unexpected change leaves task writes paused.

The workbook owner retains direct edit access. Avoid direct task edits during
the PostgreSQL phase. Use the Organiser in the app for task updates.
