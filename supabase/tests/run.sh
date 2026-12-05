#!/usr/bin/env bash
# Runs every migration on a throw-away local Postgres, then the tests in supabase/tests/*.test.sql.
# Needs Postgres binaries (e.g. /usr/lib/postgresql/16/bin). Usage: supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
BIN="${PG_BIN:-$(dirname "$(ls /usr/lib/postgresql/*/bin/initdb | tail -1)")}"
DIR="$(mktemp -d)"
trap '"$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
chmod 755 "$DIR"
run() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
[ "$(id -u)" = 0 ] && chown postgres "$DIR"
run "'$BIN/initdb' -D '$DIR/data' -A trust -U postgres >/dev/null"
run "'$BIN/pg_ctl' -D '$DIR/data' -o \"-p 55432 -k $DIR -c listen_addresses=''\" -l '$DIR/log' -w start >/dev/null"
PSQL="$BIN/psql -h $DIR -p 55432 -U postgres -v ON_ERROR_STOP=1 -q -X"
run "$PSQL -d postgres -c 'create database t'"
run "$PSQL -d t -f tests/stub.sql"
for f in migrations/*.sql; do run "$PSQL -d t -f $f"; done
for f in tests/*.test.sql; do echo "== $f"; run "$PSQL -o /dev/null -d t -f $f"; done
echo "supabase tests passed"
