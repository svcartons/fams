#!/usr/bin/env bash
# Rehearse the shared-database migration on a copy of the live database (plan step 8b).
#
# In a throwaway local PostgreSQL 18 container it:
#   1. asks for the live database URL at a hidden prompt (never a command argument)
#   2. dumps the live database read-only; pg_dump gets its settings from PG* variables
#   3. restores the dump and makes the app role the owner, as on Render; the role cannot bypass row security
#   4. records every table's row count and checksum, and the full structure
#   5. runs the migration, then checks that no row changed (company_id ignored) and every row is company 1
#   6. runs the undo script, then checks the old structure and rows came back exactly
#   7. migrates again and checks once more
#   8. removes the container and the dump (they hold real names, password hashes and face data)
#
# Needs Docker and Node (npm ci first). The dump runs in a PostgreSQL 18 container.
# Run from the backend folder, after `npm ci`:   bash scripts/rehearse-live-copy.sh

set -euo pipefail

PG_IMAGE="postgres:18"
CONTAINER="fams-rehearse-$$"
PORT="${REHEARSE_PORT:-55432}"
APP_ROLE="fams_app"
LOCAL_DB="fams"

say() { printf '\n== %s\n' "$*"; }
fail() { printf '\nFAIL: %s\n' "$*" >&2; exit 1; }

for tool in docker python3 npx; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed"
done
[ -f prisma/schema.prisma ] || fail "run this from the backend folder"
[ -f scripts/undo-shared-database.sql ] || fail "scripts/undo-shared-database.sql is missing"
[ -d node_modules/prisma ] || fail "run npm ci in the backend folder first"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/fams-rehearse.XXXXXX")"
chmod 700 "$WORK"
DUMP="$WORK/live.dump"

cleanup() {
  set +e
  docker rm -f "$CONTAINER" >/dev/null 2>&1
  rm -rf "$WORK"
  echo
  echo "Removed the container and the dump."
}
trap cleanup EXIT

# 1. The live URL, typed hidden and kept in a variable only.
say "Live database URL (input hidden; paste it and press Enter)"
IFS= read -rs LIVE_URL
echo
[ -n "$LIVE_URL" ] || fail "no URL given"

# Split the URL into PG* values. The password goes into PGPASSWORD, never onto a command line.
PG_SETTINGS="$(LIVE_URL="$LIVE_URL" python3 - <<'PY'
import os, shlex, sys
from urllib.parse import urlparse, parse_qs, unquote
u = urlparse(os.environ["LIVE_URL"])
if u.scheme not in ("postgres", "postgresql") or not u.hostname:
    sys.exit("the URL must look like postgresql://user:password@host/database")
vals = {
    "PGHOST": u.hostname,
    "PGPORT": str(u.port or 5432),
    "PGUSER": unquote(u.username or ""),
    "PGPASSWORD": unquote(u.password or ""),
    "PGDATABASE": (u.path or "/").lstrip("/"),
    "PGSSLMODE": parse_qs(u.query).get("sslmode", ["require"])[0],
}
if not vals["PGDATABASE"]:
    sys.exit("the URL has no database name")
for k, v in vals.items():
    print(f"export {k}={shlex.quote(v)}")
PY
)" || fail "could not read the URL"
unset LIVE_URL
eval "$PG_SETTINGS"

# 2. Dump the live database (custom format, no owners or privileges).
# pg_dump runs from the same PostgreSQL 18 image, so its version matches the server. The connection values
# are passed by name (-e PGPASSWORD), so the password never appears on a command line.
say "Dumping the live database (read only)"
docker run --rm --add-host=host.docker.internal:host-gateway \
  -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE \
  -v "$WORK:/dump" "$PG_IMAGE" \
  pg_dump --format=custom --no-owner --no-acl --file=/dump/live.dump
chmod 600 "$DUMP"
echo "Dump written: $(du -h "$DUMP" | cut -f1)"

# 3. A local copy. Trust auth is safe here: the port is bound to 127.0.0.1 and the container is removed at the end.
say "Starting a local PostgreSQL 18 container"
docker run -d --name "$CONTAINER" -p "127.0.0.1:${PORT}:5432" \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB="$LOCAL_DB" "$PG_IMAGE" >/dev/null
ready=0
for _ in $(seq 1 60); do
  # The image starts a temporary server first; wait until the database itself answers.
  if docker exec "$CONTAINER" psql -U postgres -d "$LOCAL_DB" -Atc 'select 1' >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[ "$ready" = 1 ] || fail "the container did not start"

say "Restoring the copy"
docker exec -i "$CONTAINER" pg_restore -U postgres -d "$LOCAL_DB" --no-owner --no-acl < "$DUMP" \
  || echo "(pg_restore printed warnings above; the checks below decide whether the copy is usable)"

# The app role: not a superuser, cannot bypass row security, and owns the tables as on Render.
docker exec -i "$CONTAINER" psql -U postgres -d "$LOCAL_DB" -v ON_ERROR_STOP=1 -q <<SQL
CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE ${LOCAL_DB} TO ${APP_ROLE};
ALTER SCHEMA public OWNER TO ${APP_ROLE};
DO \$\$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO ${APP_ROLE}', r.tablename);
  END LOOP;
  FOR r IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO ${APP_ROLE}', r.sequencename);
  END LOOP;
END \$\$;
SQL

APP_URL="postgresql://${APP_ROLE}@127.0.0.1:${PORT}/${LOCAL_DB}?schema=public"

# The snapshot lives in its own schema so it survives between sessions. Each table's rows are read as JSON.
# snap ignores company_id (so it matches before and after the change); snap_full includes it (must match after the undo).
SNAPSHOT_SQL="$WORK/snapshot.sql"
cat > "$SNAPSHOT_SQL" <<'SQL'
CREATE SCHEMA IF NOT EXISTS rehearse;
CREATE TABLE IF NOT EXISTS rehearse.snap (tbl text, n bigint, sum text);
CREATE TABLE IF NOT EXISTS rehearse.snap_full (tbl text, n bigint, sum text);
TRUNCATE rehearse.snap, rehearse.snap_full;
DO $$
DECLARE t text; cnt bigint; s text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1 LOOP
    EXECUTE format(
      'SELECT count(*), coalesce(md5(string_agg(j, ''|'' ORDER BY j)), ''empty'')
         FROM (SELECT (to_jsonb(r) - ''company_id'')::text AS j FROM %I r) x', t) INTO cnt, s;
    INSERT INTO rehearse.snap VALUES (t, cnt, s);
    EXECUTE format(
      'SELECT count(*), coalesce(md5(string_agg(j, ''|'' ORDER BY j)), ''empty'')
         FROM (SELECT to_jsonb(r)::text AS j FROM %I r) x', t) INTO cnt, s;
    INSERT INTO rehearse.snap_full VALUES (t, cnt, s);
  END LOOP;
END $$;
SQL

local_sql() { docker exec -i "$CONTAINER" psql -U postgres -d "$LOCAL_DB" -v ON_ERROR_STOP=1 -q -X "$@"; }
local_out() { docker exec -i "$CONTAINER" psql -U postgres -d "$LOCAL_DB" -v ON_ERROR_STOP=1 -Atq -X -c "$1"; }
app_file() { docker exec -i "$CONTAINER" psql -U "$APP_ROLE" -d "$LOCAL_DB" -v ON_ERROR_STOP=1 -q -X < "$1"; }

take_snapshot() {
  local_sql < "$SNAPSHOT_SQL"
  local_out "SELECT tbl || ' ' || n || ' ' || sum FROM rehearse.snap ORDER BY tbl"
}
take_full_snapshot() {
  local_sql < "$SNAPSHOT_SQL"
  local_out "SELECT tbl || ' ' || n || ' ' || sum FROM rehearse.snap_full ORDER BY tbl"
}

# Every table that existed before must match exactly. Tables the migration adds are listed, not compared.
compare_existing() {
  awk '
    FNR == NR { before[$1] = $0; next }
    { after[$1] = $0 }
    END {
      bad = 0
      for (t in before) {
        if (!(t in after)) { print "MISSING " t; bad = 1 }
        else if (after[t] != before[t]) { print "CHANGED  " before[t] "  ->  " after[t]; bad = 1 }
      }
      for (t in after) if (!(t in before)) print "added by the migration: " t
      exit bad
    }' "$1" "$2"
}

# 4. Before the change.
say "Before the migration: snapshot"
take_snapshot > "$WORK/before.txt"
take_full_snapshot > "$WORK/before_full.txt"
echo "Tables: $(wc -l < "$WORK/before.txt" | tr -d ' ')"
echo "Rows:   $(awk '{s+=$2} END {print s}' "$WORK/before.txt")"

DUPES="$(local_out "SELECT count(*) FROM (SELECT lower(username) FROM \"User\" GROUP BY 1 HAVING count(*) > 1) d" 2>/dev/null || echo "?")"
echo "Usernames that differ only in capitals: $DUPES"
if [ "$DUPES" != "0" ] && [ "$DUPES" != "?" ]; then
  echo "(the new migration will refuse to run while this is above zero; fix those usernames on the live database first)"
fi

# 5. The migration, run as the app role, as the server does on deploy.
say "Applying the migration (prisma migrate deploy)"
DATABASE_URL="$APP_URL" npx prisma migrate deploy

say "After the migration: rows must be unchanged"
take_snapshot > "$WORK/after.txt"
if ! compare_existing "$WORK/before.txt" "$WORK/after.txt"; then fail "rows changed during the migration"; fi
echo "Every table that existed before has the same rows."

say "The new company and login tables"
COUNTS="$(local_out "SELECT (SELECT count(*) FROM \"companies\") || ' ' || (SELECT count(*) FROM \"logins\") || ' ' || (SELECT count(*) FROM \"User\")")"
set -- $COUNTS
[ "$1" = "1" ] || fail "expected one company after the migration, found $1"
[ "$2" = "$3" ] || fail "expected one login per user: $2 logins for $3 users"
echo "One company, and one login for each of the $3 users."

say "Every row belongs to company 1"
NOT_ONE="$(local_out "SELECT
  (SELECT count(*) FROM \"Worker\" WHERE company_id <> 1) +
  (SELECT count(*) FROM \"AttendanceEvent\" WHERE company_id <> 1) +
  (SELECT count(*) FROM \"User\" WHERE company_id <> 1)")"
[ "$NOT_ONE" = "0" ] || fail "$NOT_ONE rows are not company 1"
echo "All checked rows are company 1."

# 6. The undo script (it refuses if more than one company exists), then the old structure must match exactly.
say "Running the undo script"
app_file "$(pwd)/scripts/undo-shared-database.sql" || fail "the undo script failed"

say "After the undo: old structure and rows must match the snapshot taken before the change"
take_full_snapshot > "$WORK/undo_full.txt"
if ! diff "$WORK/before_full.txt" "$WORK/undo_full.txt"; then fail "the undo did not restore the old structure exactly"; fi
echo "The undo restored the old structure with every row unchanged."

# 7. Migrate again, as a real deploy would after a rollback.
say "Migrating again"
DATABASE_URL="$APP_URL" npx prisma migrate deploy
take_snapshot > "$WORK/again.txt"
if ! compare_existing "$WORK/before.txt" "$WORK/again.txt"; then fail "rows changed on the second migration"; fi

say "PASS"
echo "Rows are unchanged after the migration, after the undo, and after migrating again."
echo
echo "Still to do by hand (plan step 8b.3): point a local server at the copy with"
echo "  DATABASE_URL=$APP_URL"
echo "then compare last month's salary report with the live one."
