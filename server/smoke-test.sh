#!/usr/bin/env bash
# Starts a Marquee image with empty data and checks that it is usable: it answers, it asks
# to be set up, it serves the web app, and the tools it needs are inside the image.
# Usage: smoke-test.sh <image> [port]
set -euo pipefail
IMAGE="${1:?image name}"
PORT="${2:-3290}"
NAME="marquee-smoke-$$"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
fail() { echo "FAILED: $1"; echo "--- server log ---"; docker logs "$NAME" 2>&1 | tail -40; exit 1; }

docker run -d --name "$NAME" -p "127.0.0.1:$PORT:3200" -e MEGAPLEX_SERVICES=off "$IMAGE" >/dev/null

for i in $(seq 1 60); do
  if curl -fsS -m 3 "http://127.0.0.1:$PORT/api/health" >/tmp/marquee-health.json 2>/dev/null; then break; fi
  [ "$i" = 60 ] && fail "the server did not answer within 60 seconds"
  sleep 1
done
echo "health: $(cat /tmp/marquee-health.json)"
grep -q '"ok": *true' /tmp/marquee-health.json || fail "health did not say ok"

curl -fsS -m 5 "http://127.0.0.1:$PORT/api/setup/status" | grep -q '"needs_setup": *true' \
  || fail "a new server did not ask to be set up"

curl -fsS -m 5 "http://127.0.0.1:$PORT/" | grep -q '<div id="root"' \
  || fail "the web app was not served"
curl -fsS -m 5 -o /dev/null "http://127.0.0.1:$PORT/tv" || fail "the TV page was not served"

docker exec "$NAME" sh -c 'ffmpeg -version >/dev/null && ffprobe -version >/dev/null' \
  || fail "ffmpeg is missing from the image"
docker exec "$NAME" python -c "import PIL, psutil, numpy, cryptography, jwt, yt_dlp, cv2" \
  || fail "a Python package the server needs is missing from the image"
docker exec "$NAME" node --version >/dev/null || fail "node is missing from the image"

if docker logs "$NAME" 2>&1 | grep -q "Traceback (most recent call last)"; then
  fail "the server logged an error while starting"
fi
echo "OK: a new Marquee server starts, asks to be set up, and has what it needs."
