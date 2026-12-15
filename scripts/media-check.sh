#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
jar="$PWD/backend/build/libs/crypcloud.jar"
probe="$PWD/web/scripts/media-check.mjs"
h2=( "${GRADLE_USER_HOME:-$HOME/.gradle}"/caches/modules-2/files-2.1/com.h2database/h2/*/*/h2-*.jar )
[[ -f "$jar" && -f "${h2[0]}" ]] || { echo 'Build bootJar and run backend tests first' >&2; exit 1; }
work=$(mktemp -d)
trap '
  if [[ -n ${pid:-} ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf "$work"
' EXIT
cd "$work"
case ${1:-} in
  upload|fallback|fallback-firefox) size=1280x720 duration=18 rate=2150k ;;
  encode|encode-firefox) size=1920x1080 duration=24 rate=6000k ;;
  encode-long) size=1920x1080 duration=120 rate=6000k ;;
  *) size='' ;;
esac
if [[ -n "$size" ]]; then
  ffmpeg -loglevel error -f lavfi -i "testsrc2=size=$size:rate=30" \
    -f lavfi -i sine=sample_rate=48000 -t "$duration" -c:v libx264 -preset veryfast \
    -b:v "$rate" -g 120 -keyint_min 120 -sc_threshold 0 -bf 0 -c:a aac -movflags +faststart test.mp4
  if [[ ${1:-} == encode-long && ${BENCH_HOUR:-0} == 1 ]]; then
    mv test.mp4 clip.mp4
    ffmpeg -loglevel error -stream_loop 29 -i clip.mp4 -t 3600 -map 0:v -c:v copy -an hour-v.mp4
    ffmpeg -loglevel error -i hour-v.mp4 -f lavfi -i sine=sample_rate=48000 -t 3600 \
      -c:v copy -c:a aac -movflags +faststart test.mp4
  fi
else
  ffmpeg -loglevel error -f lavfi -i testsrc2=size=640x360:rate=24 \
    -f lavfi -i 'sine=frequency=880:sample_rate=48000' -t 12 \
    -vf "drawbox=color=white:t=fill:enable='lt(mod(t,1),0.1)'" \
    -af "volume='if(lt(mod(t,1),0.1),1,0)':eval=frame" \
    -c:v libx264 -preset ultrafast -g 48 -bf 0 -c:a aac -movflags +faststart clip.mp4
  ffmpeg -loglevel error -i clip.mp4 -an -c:v copy silent.mp4
fi
cp "$jar" test.jar
export ADMIN_PASSWORD
ADMIN_PASSWORD=$(openssl rand -hex 24)
export DATABASE_URL='jdbc:h2:mem:media;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1'
export DB_USER=sa DB_PASSWORD=test STORAGE=local DATA_DIR="$work/data"
export SERVER_ADDRESS=127.0.0.1 SERVER_PORT=0 COOKIE_SECURE=false
java -Xmx512m -Dloader.path="${h2[0]}" -cp test.jar \
  org.springframework.boot.loader.launch.PropertiesLauncher >server.log 2>&1 &
pid=$!
for _ in {1..60}; do
  port=$(sed -nE 's/.*"event":"server[.]started".*"port":([0-9]+).*/\1/p;s/.*Tomcat started on port ([0-9]+).*/\1/p' server.log | head -1)
  if [[ -n "$port" ]] && curl -fs "http://127.0.0.1:$port/api/session" >/dev/null; then
    if [[ -n "$size" ]]; then
      cd "$(dirname "$probe")/.."
      node scripts/upload-bench.mjs "$port" "$pid" "$work/test.mp4" "$1"
    else
      node "$probe" "$port" "$pid"
    fi
    exit 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 1
done
tail -40 server.log >&2
exit 1
