# P1: entrance tablet status

This local branch adds a small device-status panel under Settings → Floor attendance kiosk. A paired browser kiosk reports its name, last-seen time, punches waiting on that tablet, and whether its most recent sync had a problem. The page labels a tablet “Not reporting” after three minutes without a heartbeat. The server lets supervisors and admins read the API, but the Settings page currently shows the panel only to admins. The kiosk key can only send its own report. The server keeps reports within the current company and caps browser kiosk records at 100 per company. Last report times display in India time.

The report is best effort. A failed heartbeat never blocks an attendance punch. A tablet with its browser closed or no network cannot report; the page shows the last report, not a live connection test. Clearing browser storage creates a new tablet ID, leaving the old row marked “Not reporting.” This uses the existing `MobileTerminal` table and adds no migration.

Automated checks cover permissions, company isolation, invalid input, the device cap, status labels, a real Chrome heartbeat, offline reload and queue replay, P0 punch regression, and backend and frontend builds. A real factory tablet has not been tested.
