#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

suite=${1:-all}
specs="${*:2}"
options=()
case "$suite" in
  all)
    if [[ -n $specs ]]; then
      echo "Use browser or media to select spec files" >&2
      exit 2
    fi
    ;;
  browser|media)
    read -r -a files <<< "$specs"
    if (( ${#files[@]} == 0 )); then
      echo "Provide spec names, e.g. scripts/integration.sh media decode diagnostics" >&2
      exit 2
    fi
    for file in "${files[@]}"; do
      if [[ ! $file =~ ^[a-zA-Z0-9_-]+$ || ! -f web/e2e/$file.spec.ts ]]; then
        echo "Unknown Chrome spec: $file" >&2
        exit 2
      fi
    done
    specs="${files[*]}"
    options=(--grep "e2e/(${specs// /|})\.spec\.ts" --forbid-only --fully-parallel --workers=2 --reporter=list)
    ;;
  *) echo "Unknown suite: $suite" >&2; exit 2 ;;
esac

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
export WEB_DIAGNOSTICS=true SIGNUP_ENABLED=true
if [[ $suite == all ]]; then
  export AUTH_SOURCE_LIMIT=160
else
  export AUTH_SOURCE_LIMIT=80
fi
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
if [[ $suite == all || " $specs " == *" accounts "* ]]; then
  npm --prefix web run api
  git diff --exit-code -- web/openapi.json web/src/api/generated
fi
npm --prefix web run e2e -- "${options[@]}"
