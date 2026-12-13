#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
jar="$PWD/backend/build/libs/crypcloud.jar"
test -f "$jar"
work=$(mktemp -d)
cleanup() {
  if [[ -n ${pid:-} ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  if [[ -n ${db:-} ]]; then docker rm -fv "$db" >/dev/null; fi
  rm -rf "$work"
}
trap cleanup EXIT
export DB_PASSWORD ADMIN_PASSWORD POSTGRES_PASSWORD
DB_PASSWORD=$(openssl rand -hex 24)
ADMIN_PASSWORD=$(openssl rand -hex 24)
POSTGRES_PASSWORD=$DB_PASSWORD
db=$(docker run -d --pull never -e POSTGRES_USER=crypcloud -e POSTGRES_PASSWORD -p 127.0.0.1::5432 postgres:17)
port=$(docker port "$db" 5432/tcp | cut -d: -f2)
for attempt in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U crypcloud >/dev/null; then break; fi
  if ((attempt == 60)); then
    echo "PostgreSQL 시작 시간 초과: pg_isready 검사 60회 실패" >&2
    exit 1
  fi
  sleep 1
done
export DATABASE_URL="jdbc:postgresql://127.0.0.1:$port/crypcloud"
export DATA_DIR="$work/data" STORAGE=local COOKIE_SECURE=false SERVER_ADDRESS=127.0.0.1 SERVER_PORT=0
(cd "$work" && exec java -jar "$jar") >"$work/server.log" 2>&1 &
pid=$!
for attempt in {1..60}; do
  if ! kill -0 "$pid" 2>/dev/null || ((attempt == 60)); then
    tail -40 "$work/server.log"
    exit 1
  fi
  api=$(sed -nE 's/.*Tomcat started on port ([0-9]+).*/\1/p' "$work/server.log")
  if [[ -n $api ]] && curl -fs "http://127.0.0.1:$api/api/session" >/dev/null; then break; fi
  sleep 1
done
home=$(TMPDIR="$work" node spikes/signed-client/install.mjs)
node spikes/signed-client/check.mjs "$home" "$api"
