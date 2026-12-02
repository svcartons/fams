#!/bin/sh
# Nightly PostgreSQL backups for FAMS (runs in the `backup` service).
# Connection comes from PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
# BACKUP_INTERVAL_SEC: seconds between dumps (default 86400).
# BACKUP_KEEP_DAYS: delete dumps older than this many days (default 14).
# Restore: pg_restore --clean --if-exists -d fams_db <file>.dump
set -u
INTERVAL="${BACKUP_INTERVAL_SEC:-86400}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

# Give the backend time to apply migrations on a fresh install
sleep "${BACKUP_START_DELAY_SEC:-120}"

while true; do
  name="fams_$(date -u +%Y%m%d_%H%M%S).dump"
  if pg_dump -Fc -f "/backups/$name.partial"; then
    mv "/backups/$name.partial" "/backups/$name"
    echo "backup ok: $name"
  else
    echo "backup FAILED: $name" >&2
  fi
  find /backups -name '*.partial' -mmin +60 -delete
  find /backups -name 'fams_*.dump' -mtime "+$KEEP_DAYS" -delete
  sleep "$INTERVAL"
done
