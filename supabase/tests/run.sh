#!/usr/bin/env bash
# Applies every migration twice on a throw-away Postgres database, then runs each test suite
# against a fresh clone of that migrated schema. Needs Postgres binaries; see ci.yml.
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
CREATEDB="$BIN/createdb -h $DIR -p 55432 -U postgres"
DROPDB="$BIN/dropdb -h $DIR -p 55432 -U postgres"
run "$CREATEDB t_template"
run "$PSQL -d t_template -f tests/stub.sql"
for f in migrations/*.sql; do run "$PSQL -d t_template -f $f"; done
echo "== reapplying migrations (idempotency gate)"
for f in migrations/*.sql; do run "$PSQL -d t_template -f $f"; done
for f in tests/*.test.sql; do
  name="t_$(basename "$f" .test.sql | tr -c '[:alnum:]_' '_')"
  run "$CREATEDB -T t_template $name"
  echo "== $f"
  run "$PSQL -o /dev/null -d $name -f $f"
  run "$DROPDB $name"
done
echo "supabase tests passed"
