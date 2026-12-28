# P1: failed daily backup alerts

When an enabled daily backup fails to download or save on the company computer, the browser reports the failure to the server. The server records one failure per company in a 24-hour period and sends an alert through the existing backup notification setting. Settings → Backup shows the failed save until a newer successful save is recorded. A later failure after a successful save is reported again.

The server also records failures while making the backup file. Disabled daily backups do not send these alerts. A canceled folder picker and a denied permission prompt are not treated as failed saves; the app asks the admin to choose or permit a folder instead. No database migration was added.

Automated checks cover disabled backups, admin-only reporting, parallel retries, company isolation, clearing the warning after a save, and a later failure. The backup restore test, frontend tests, type check, and builds pass. A real disk-full or disconnected-computer failure has not been tested.
