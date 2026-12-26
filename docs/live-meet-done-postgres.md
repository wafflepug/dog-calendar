# Live Meet & Greet acknowledgements

Today reads the current business day’s completion keys with get_today_postgres. The Done button uses mark_meet_greet_done with a retry ID and original appointment details. The server checks the Sydney date and exact appointment. Legacy appointments without a Stay ID require a unique name on that day. Browser-only acknowledgements are not imported.

Use verifyLiveMeetDonePostgres, cutoverLiveMeetDonePostgres and verifyLiveMeetDonePostgres in the owner editor after deploying the app and backend. The switch creates a dedicated Meet_Greet_Completions sheet and an independent encrypted epoch. Only completion rows are written. The owner runs rollbackLiveMeetDoneToSheets to pause acknowledgements, verify or restore each saved row under the script lock and return to Sheets. A conflicting row keeps acknowledgements paused. Direct sheet edits bypass the script lock.

Run node --test tests/stable-stay-backend.test.js tests/today-postgres.test.js and the Today queue browser tests with local fixtures.
