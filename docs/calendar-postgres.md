# Calendar PostgreSQL reads

Calendar first requests a PostgreSQL copy of the existing published boarding
feed and authoritative Potential Stay response. The CSV matches the published
layout and preserves dates, embedded newlines, and source-row identity. The
existing merge logic still applies local booking overlays and separately reads
live check-in and check-out status from Apps Script. Calendar write routes
continue to use Google Sheets.

The server can rebuild the encrypted PostgreSQL cache from the existing two
Sheets reads. One slot is stored with a 90-second validity window and the
calendar and directory versions. The browser falls back to the original
published CSV and Potential Stay endpoint if the cache is unavailable, invalid,
or too slow. The device's existing offline data is still available.

Run calendar-postgres.sql in the existing Neon shadow database. Give
palz_calendar_cache an independent random 64-character lowercase hex login
password. Use a separately generated key of the same form for cache encryption.
Set PALZ_CALENDAR_POSTGRES_PASSWORD and PALZ_CALENDAR_POSTGRES_KEY in the
production Apps Script server properties. Set PALZ_CALENDAR_POSTGRES_ENABLED
to false during rollout. Enable it after both frontend and backend are deployed.
Set it back to false to restore Sheets reads on the next refresh. Today and
Guests use their own switches.
