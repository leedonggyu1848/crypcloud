#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Use complementary filters so a new spec is included even before it is classified.
media='e2e/(adaptive|dash|decode|diagnostics|original|preview|renditions|serverEncoding|transcode|vault)\.spec\.ts'
suite=${1:-all}
shard=${2:-1/1}
options=()
case "$suite" in
  all) ;;
  browser) options=(--grep-invert "$media") ;;
  media) options=(--grep "$media") ;;
  *) echo "Unknown suite: $suite" >&2; exit 2 ;;
esac
if [[ $suite != all ]]; then
  options+=(--forbid-only --fully-parallel --workers=2 --shard="$shard" --reporter=list)
fi

# Always isolate the generated vault, even across repeated local test runs.
: "${DB_PASSWORD:?Set DB_PASSWORD for a disposable local PostgreSQL database}"
db_port=${TEST_DB_PORT:-5432}
db_name=${TEST_DB_NAME:-crypcloud}
[[ $db_port =~ ^[0-9]+$ && $db_name =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
work=$(mktemp -d)
schema="test_$(openssl rand -hex 8)"
export SPRING_FLYWAY_SCHEMAS="$schema"
export DATABASE_URL="jdbc:postgresql://127.0.0.1:$db_port/$db_name?currentSchema=$schema"
export ADMIN_PASSWORD
ADMIN_PASSWORD=$(openssl rand -hex 24)
# All browser fixtures create accounts from the same loopback address.
export WEB_DIAGNOSTICS=true SIGNUP_ENABLED=true AUTH_SOURCE_LIMIT=80
export SERVER_ADDRESS=127.0.0.1 SERVER_PORT=18084 COOKIE_SECURE=false API_DOCS=true
export STORAGE=local DATA_DIR="$work/data" E2E_VIDEO="$work/video.mp4"
export API_ORIGIN="http://$SERVER_ADDRESS:$SERVER_PORT"
export E2E_ORIGIN="$API_ORIGIN"

cleanup() {
  if [[ -n ${pid:-} ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT
if [[ $suite != browser ]]; then
  ffmpeg -loglevel error -f lavfi -i testsrc2=size=320x180:rate=24 -t 12 \
    -vf "drawbox=color=black:t=fill:enable='lt(t,2)'" -c:v libx264 -preset ultrafast -g 96 -movflags +faststart "$E2E_VIDEO"
fi
java -jar backend/build/libs/crypcloud.jar >"$work/server.log" 2>&1 &
pid=$!
for attempt in {1..60}; do
  if ! kill -0 "$pid" 2>/dev/null || ((attempt == 60)); then
    tail -80 "$work/server.log"
    exit 1
  fi
  if curl -fs "$API_ORIGIN/api/session" >/dev/null; then break; fi
  sleep 1
done

# One fresh schema is sufficient for the generated client contract.
if [[ $suite == all || ( $suite == browser && $shard == 1/* ) ]]; then
  npm --prefix web run api
  git diff --exit-code -- web/openapi.json web/src/api/generated
fi
npm --prefix web run e2e -- "${options[@]}"
