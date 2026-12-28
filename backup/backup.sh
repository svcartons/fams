#!/bin/sh
# Nightly PostgreSQL backups for FAMS (runs in the `backup` service).
# Connection comes from PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
# BACKUP_INTERVAL_SEC: seconds between dumps (default 86400).
# BACKUP_KEEP_DAYS: delete dumps older than this many days (default 14).
# Restore: pg_restore --clean --if-exists -d fams_db <file>.dump
set -u
umask 077
BACKUPS_DIR="${BACKUPS_DIR:-/backups}"
PAYROLL_DIR="${PAYROLL_DIR:-/payroll-exports}"
INTERVAL="${BACKUP_INTERVAL_SEC:-86400}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

# Give the backend time to apply migrations on a fresh install
sleep "${BACKUP_START_DELAY_SEC:-120}"

# Every database on the server: the company registry and each company's own
dump() {
  if pg_dump -Fc -d "$1" -f "$BACKUPS_DIR/$2.partial" &&
     pg_restore --file=/dev/null "$BACKUPS_DIR/$2.partial" &&
     mv "$BACKUPS_DIR/$2.partial" "$BACKUPS_DIR/$2"; then
    echo "backup ok: $2"
  else
    echo "backup FAILED: $2" >&2
    failed=1
  fi
}

while true; do
  stamp="$(date -u +%Y%m%d_%H%M%S)"
  failed=0
  if [ "${BACKUP_CURRENT_DATABASE_ONLY:-0}" = 1 ]; then
    databases="$PGDATABASE"
  else
    databases="$(psql -Atc "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'")" || failed=1
  fi
  for database in ${databases:-$PGDATABASE}; do
    if [ "$database" = "$PGDATABASE" ]; then
      dump "$database" "fams_$stamp.dump"
    else
      dump "$database" "fams_${database}_$stamp.dump"
    fi
  done
  # Publish a payroll archive only with a complete database dump cycle.
  if [ "$failed" = 0 ]; then
    archive="$BACKUPS_DIR/payroll_$stamp.tar.gz"
    if tar -czf "$archive.partial" -C "$PAYROLL_DIR" . &&
       tar -tzf "$archive.partial" >/dev/null &&
       mv "$archive.partial" "$archive"; then
      echo "payroll files backup ok: $stamp"
    else
      echo "payroll files backup FAILED: $stamp" >&2
      failed=1
    fi
  else
    echo "payroll files backup skipped: a database dump failed" >&2
  fi
  find "$BACKUPS_DIR" -name '*.partial' -mmin +60 -delete
  # Keep previous recovery points if any database failed this cycle.
  if [ "$failed" = 0 ]; then
    find "$BACKUPS_DIR" -name 'payroll_*.tar.gz' -mtime "+$KEEP_DAYS" -delete
    find "$BACKUPS_DIR" -name 'fams_*.dump' -mtime "+$KEEP_DAYS" -delete
  fi
  if [ "${BACKUP_ONCE:-0}" = 1 ]; then exit "$failed"; fi
  sleep "$INTERVAL"
done
