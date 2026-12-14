#!/usr/bin/env bash
# Rehearses the shared-database update on a COPY of the live database, in a throwaway container.
# Nothing is written to the live database (the dump is read-only) and the copy is deleted at the end.
#
#   backend/scripts/rehearse-live-copy.sh [--keep]
#
# It asks for the live database's external address at a hidden prompt, so the password is never an
# argument, never in your shell history and never printed. (For automation, set
# FAMS_REHEARSE_SOURCE_URL instead; it is read once and removed from the environment.)
#
# Needs: docker, and `npm run build` is NOT required. Run it from anywhere.
#
# Passes only if, after the update and again after the undo, every row of every table is unchanged
# (apart from the new company number), the old table structure comes back exactly, and the update
# applies cleanly a second time. --keep leaves the copy running so the new server can be tried on it.
set -euo pipefail
set +x

BACKEND="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KEEP=no
[ "${1:-}" = "--keep" ] && KEEP=yes

command -v docker >/dev/null || { echo "docker is needed"; exit 1; }
command -v node >/dev/null || { echo "node is needed"; exit 1; }

# --- 1. the live address, kept out of arguments and out of the screen -----------------------------
if [ -z "${FAMS_REHEARSE_SOURCE_URL:-}" ]; then
  printf "Live database external address (hidden, then Enter): "
  read -rs FAMS_REHEARSE_SOURCE_URL
  echo
fi
[ -n "$FAMS_REHEARSE_SOURCE_URL" ] || { echo "No address given"; exit 1; }

# Split it into the standard PG* variables (read from the environment, not from an argument)
eval "$(SRC="$FAMS_REHEARSE_SOURCE_URL" node -e '
  const u = new URL(process.env.SRC);
  const q = (v) => "\x27" + String(v).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
  console.log("export PGHOST=" + q(u.hostname) + " PGPORT=" + q(u.port || 5432) + " PGUSER=" + q(decodeURIComponent(u.username)) +
    " PGPASSWORD=" + q(decodeURIComponent(u.password)) + " PGDATABASE=" + q(u.pathname.slice(1)) +
    " PGSSLMODE=" + q(u.searchParams.get("sslmode") || "require"));
')"
unset FAMS_REHEARSE_SOURCE_URL
# A reading session: even a mistake here cannot change the live data
export PGOPTIONS="-c default_transaction_read_only=on"

# --- 2. which PostgreSQL the live database runs -----------------------------------------------------
MAJOR="$(docker run --rm -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGOPTIONS \
  postgres:17-alpine psql -tA -c "SHOW server_version_num" 2>/dev/null | awk '{print int($1/10000)}' || true)"
[ -n "$MAJOR" ] && [ "$MAJOR" -gt 0 ] 2>/dev/null || { echo "Could not reach the live database (check the address and that your IP is allowed)"; exit 1; }
echo "Live database runs PostgreSQL $MAJOR; copying it into a throwaway postgres:$MAJOR-alpine container."

# --- 3. the throwaway container ---------------------------------------------------------------------
NAME="fams-rehearsal-$$"
LOCALPW="$(node -e 'console.log(require("crypto").randomBytes(12).toString("hex"))')"
export LOCALPW
cleanup() {
  if [ "$KEEP" = "yes" ] && [ "${PASSED:-no}" = "yes" ]; then
    echo "Kept container $NAME. It holds real data: stop it when done with: docker stop $NAME"
  else
    docker stop "$NAME" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
docker run -d --rm --name "$NAME" -e LOCALPW -e POSTGRES_PASSWORD="$LOCALPW" -p 127.0.0.1::5432 "postgres:$MAJOR-alpine" >/dev/null
for _ in $(seq 1 40); do docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done

dx() { docker exec -i "$NAME" "$@"; }
sql() { dx psql -U fams_app -d live -v ON_ERROR_STOP=1 -tA "$@"; }

dx psql -U postgres -v ON_ERROR_STOP=1 -q -c "CREATE ROLE fams_app LOGIN PASSWORD '$LOCALPW' NOSUPERUSER NOBYPASSRLS" \
  -c "CREATE DATABASE live OWNER fams_app"

# --- 4. copy: read-only dump of the live database, restored as the restricted user ------------------
docker exec -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGOPTIONS "$NAME" \
  pg_dump --no-owner --no-acl --schema=public -Fc -f /tmp/live.dump
# FAMS lives in the public schema only (a hosted database such as Supabase keeps its own schemas beside
# it). The copy already has an empty public schema, so leave out the dump's own create of it.
dx sh -c 'pg_restore -l /tmp/live.dump | grep -Ev " SCHEMA - public | COMMENT - SCHEMA public " > /tmp/live.list'
dx pg_restore -U fams_app -d live --no-owner --no-acl --exit-on-error -L /tmp/live.list /tmp/live.dump
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGOPTIONS
dx rm -f /tmp/live.dump /tmp/live.list

# --- 5. fingerprints: row count and checksum of each table's rows, ignoring the company number --------
fingerprint() {
  local tables t
  tables="$(sql -c "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('_prisma_migrations','companies','logins') ORDER BY 1")"
  for t in $tables; do
    printf '%s ' "$t"
    # company 1 is selected so forced row security shows the rows; before the update the setting is unused
    dx psql -U fams_app -d live -v ON_ERROR_STOP=1 -tA -c "SET app.company_id = 1" \
      -c "SELECT count(*) || ' ' || coalesce(md5(string_agg((to_jsonb(x) - 'company_id')::text, '|' ORDER BY (to_jsonb(x) - 'company_id')::text)), '-') FROM \"$t\" x" | tail -1
  done
}
structure() { dx pg_dump -U fams_app -d live --schema-only --no-owner --no-acl | grep -Ev '^--|^$|^\\(un)?restrict'; }
migrate() {
  # Prisma runs on this computer against the container's mapped port
  local port; port="$(docker port "$NAME" 5432/tcp | head -1 | sed 's/.*://')"
  (cd "$BACKEND" && DATABASE_URL="postgresql://fams_app:$LOCALPW@127.0.0.1:$port/live" \
    node node_modules/prisma/build/index.js migrate deploy 2>&1 | tail -3)
}
fail() { echo; echo "FAILED: $1"; exit 1; }

echo; echo "Copy restored. Recording what is in it..."
BEFORE="$(fingerprint)"; STRUCT_BEFORE="$(structure)"
echo "$BEFORE" | awk '{printf "  %-20s %s rows\n", $1, $2}'
PENDING="$(sql -c "SELECT count(*) FROM _prisma_migrations WHERE migration_name LIKE '%shared_database%'")"
[ "$PENDING" = "0" ] || fail "the live database already has the shared database update; nothing to rehearse"

echo; echo "1. Applying the shared database update..."
migrate
AFTER="$(fingerprint)"
[ "$AFTER" = "$BEFORE" ] || { diff <(echo "$BEFORE") <(echo "$AFTER") || true; fail "rows changed after the update"; }
# only the company tables; the owner's own fault reports (error_reports) have no company number on purpose
CO_TABLES="$(sql -c "SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='company_id' AND table_name NOT IN ('companies','logins') ORDER BY 1")"
[ -n "$CO_TABLES" ] || fail "no table has a company number after the update"
OTHER="$(for t in $CO_TABLES; do sql -c "SET app.company_id = 1" -c "SELECT count(*) FROM \"$t\" WHERE company_id <> 1" | tail -1; done | paste -sd+ - | bc)"
[ "$OTHER" = "0" ] || fail "$OTHER rows are not company 1 after the update"
HIDDEN="$(for t in $CO_TABLES; do sql -c "SELECT count(*) FROM \"$t\"" | tail -1; done | paste -sd+ - | bc)"
[ "$HIDDEN" = "0" ] || fail "with no company chosen, $HIDDEN rows are still visible: row security is not working"
USERS="$(sql -c "SET app.company_id = 1" -c 'SELECT count(*) FROM "User"' | tail -1)"; LOGINS="$(sql -c 'SELECT count(*) FROM logins')"
[ "$USERS" = "$LOGINS" ] || fail "$USERS users but $LOGINS sign-in names"
echo "   ok: every row unchanged and all company 1; no company chosen sees nothing; $LOGINS sign-in names."

echo; echo "2. Running the undo..."
dx psql -U fams_app -d live -v ON_ERROR_STOP=1 -q < "$BACKEND/scripts/undo-shared-database.sql"
UNDONE="$(fingerprint)"
[ "$UNDONE" = "$BEFORE" ] || { diff <(echo "$BEFORE") <(echo "$UNDONE") || true; fail "rows changed after the undo"; }
[ "$(structure)" = "$STRUCT_BEFORE" ] || { diff <(echo "$STRUCT_BEFORE") <(structure) || true; fail "the old table structure did not come back exactly"; }
echo "   ok: every row unchanged and the old structure is back exactly."

echo; echo "3. Applying the update a second time..."
migrate
[ "$(fingerprint)" = "$BEFORE" ] || fail "rows changed after applying the update again"
echo "   ok."

PASSED=yes
echo; echo "PASSED: the update and the undo both keep every row, on a copy of the live data."
if [ "$KEEP" = "yes" ]; then
  PORT="$(docker port "$NAME" 5432/tcp | head -1 | sed 's/.*://')"
  echo "Kept: postgresql://fams_app:<random throwaway password>@127.0.0.1:$PORT/live  (password is in this container's environment: docker exec $NAME printenv LOCALPW)"
else
  echo "The copy is being deleted."
fi
