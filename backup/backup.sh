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

# Every database on the server: the company registry and each company's own
dump() {
  if pg_dump -Fc -d "$1" -f "/backups/$2.partial"; then
    mv "/backups/$2.partial" "/backups/$2"
    echo "backup ok: $2"
  else
    echo "backup FAILED: $2" >&2
  fi
}

while true; do
  stamp="$(date -u +%Y%m%d_%H%M%S)"
  databases="$(psql -Atc "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'")"
  for database in ${databases:-$PGDATABASE}; do
    if [ "$database" = "$PGDATABASE" ]; then
      dump "$database" "fams_$stamp.dump"
    else
      dump "$database" "fams_${database}_$stamp.dump"
    fi
  done
  find /backups -name '*.partial' -mmin +60 -delete
  find /backups -name 'fams_*.dump' -mtime "+$KEEP_DAYS" -delete
  sleep "$INTERVAL"
done
