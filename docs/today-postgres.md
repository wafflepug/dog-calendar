# Today PostgreSQL reads

Today can render its boarding and appointment list from an isolated PostgreSQL
snapshot. The existing Apps Script deployment makes this read using a
dedicated role limited to one table in Waffle House’s free Neon shadow
database. The browser receives the same sort of booking fields it already
uses, with no database password, owner contacts, notes or file links in
the snapshot. Profile media and linked care details use their existing sources.
Guests uses a separately controlled PostgreSQL cache. Calendar still uses Sheets.

The snapshot is versioned by the calendar and directory counters. Today
requests it every 30 seconds while visible. If a snapshot is absent, past
its one-minute lifetime or out of date, the server reads the existing Sheets
data and repopulates only PostgreSQL. If a new snapshot can't be verified
or read, the dashboard uses its existing Sheets path. Device-local scheduled
changes and pending booking actions also keep Today on Sheets. All actions
continue to verify and write to the existing Apps Script and Sheets routes.

Run `docs/today-postgres.sql` as the owner of the dedicated Neon shadow
database. Configure the role’s login with a 64-character random lowercase hex
password. Set `PALZ_TODAY_POSTGRES_PASSWORD` in production Apps Script server
properties. Leave `PALZ_TODAY_POSTGRES_ENABLED` set to `false` during deployment.
After verifying the compatible Pages and Apps Script versions, set the
property to `true` and confirm the Today route and UI both report PostgreSQL.
Set the property to `false` to return Today to Sheets. The browser checks
the route again on its next visible poll and expires earlier data within a
minute. No booking data needs to be replayed or reverted during rollback.
