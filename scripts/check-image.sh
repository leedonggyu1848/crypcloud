#!/usr/bin/env bash
set -euo pipefail
image=${1:-crypcloud:ci}
postgres=${POSTGRES_IMAGE:-postgres:17}
work=$(mktemp -d)
network="crypcloud-image-${work##*/}"
db="$network-db"
app="$network-app"
docker network create "$network" >/dev/null
cleanup() {
  docker rm -fv "$app" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null
  rm -rf "$work"
}
trap cleanup EXIT

docker run -d --name "$db" --network "$network" --network-alias db \
  -e POSTGRES_USER=crypcloud -e POSTGRES_PASSWORD=disposable "$postgres"
for attempt in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U crypcloud >/dev/null; then break; fi
  if [[ $attempt == 60 ]]; then docker logs "$db"; exit 1; fi
  sleep 1
done
docker run -d --name "$app" --network "$network" -p 127.0.0.1::8080 \
  -e DATABASE_URL=jdbc:postgresql://db:5432/crypcloud -e DB_PASSWORD=disposable -e ADMIN_PASSWORD=disposable-admin "$image"
test "$(docker inspect -f '{{.Config.User}}' "$app")" = 10001:10001
docker cp "$app:/app/crypcloud.jar" "$work/app.jar"
cmp backend/build/libs/crypcloud.jar "$work/app.jar"

origin="http://$(docker port "$app" 8080/tcp)"
for attempt in {1..90}; do
  if curl -fs "$origin/api/session" >/dev/null; then break; fi
  if [[ $(docker inspect -f '{{.State.Running}}' "$app") != true || $attempt == 90 ]]; then
    docker logs "$app"
    exit 1
  fi
  sleep 1
done

docker exec "$app" ffmpeg -v error -f lavfi -i testsrc2=size=320x180:rate=30 \
  -f lavfi -i sine -t 2 -c:v libx264 -c:a aac /app/data/source.mp4
docker exec "$app" ffprobe -v error -show_entries stream=codec_name /app/data/source.mp4
docker exec "$app" ffmpeg -v error -i /app/data/source.mp4 -vf scale=-2:90 \
  -c:v libx264 -c:a copy -f hls -hls_segment_type fmp4 /app/events/index.m3u8
