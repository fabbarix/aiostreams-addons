#!/bin/bash
# Smoke test of a built image: ./smoke-test.sh <image>
# 1. The addon's own tests (src/test/run.js: the addon against a fake TMDB, no network).
# 2. The image started the way it is deployed (non-root, read-only root file system, served under
#    a path prefix), with the pre-warming off - it would only produce TMDB errors with a fake key.
set -euo pipefail
IMAGE=${1:?usage: smoke-test.sh <image>}
NAME=smoke-italian-catalogs-$$
BASE=/italian
URL=http://127.0.0.1:15601
HARDENED=(--read-only --cap-drop ALL --security-opt no-new-privileges)

fail() { echo "FAIL: $*"; docker logs "$NAME" 2>&1 | tail -30; exit 1; }
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

docker run --rm "${HARDENED[@]}" "$IMAGE" node test/run.js || { echo "FAIL: tests"; exit 1; }

if docker run --rm "${HARDENED[@]}" "$IMAGE" >/dev/null 2>&1; then echo "FAIL: starts without TMDB_API_KEY"; exit 1; fi

docker run -d --name "$NAME" "${HARDENED[@]}" \
  -e BASE_PATH=$BASE -e TMDB_API_KEY=not-a-key -e PREWARM=false \
  -p 127.0.0.1:15601:5600 "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  curl -fsS -o /dev/null "$URL/healthz" 2>/dev/null && break
  sleep 1
done
curl -fsS "$URL/healthz" | grep -qx ok || fail "/healthz"

code() { curl -s -o /dev/null -w '%{http_code}' "$1"; }
manifest=$(curl -fsS "$URL$BASE/manifest.json") || fail "$BASE/manifest.json"
[ "$(jq -r '.catalogs | length' <<<"$manifest")" = 4 ] || fail "manifest does not list 4 catalogs"
[ "$(jq -r .version <<<"$manifest")" = "$(jq -r .version "$(dirname "$0")/addon.json")" ] || fail "manifest version is not addon.json's"
[ "$(jq -r '[.catalogs[] | select(.extra[0].name == "genre" and (.extra[0].options | length) > 10)] | length' <<<"$manifest")" = 4 ] || fail "catalogs without a genre filter"
page=$(curl -fsS "$URL$BASE/configure") || fail "$BASE/configure"
grep -q "href=\"$BASE/manifest.json\"" <<<"$page" || fail "page does not link $BASE/manifest.json"
grep -q "__BASE_PATH__" <<<"$page" && fail "placeholder left in the page"
[ "$(code "$URL$BASE")" = 200 ] || fail "$BASE"
[ "$(code "$URL/manifest.json")" = 404 ] || fail "/manifest.json answers outside the base path"
# TMDB refuses the fake key: a clean error answer, and the key must not reach the log.
[ "$(code "$URL$BASE/catalog/movie/italian-movies-latest.json")" = 502 ] || fail "catalog with a refused key is not a 502"
logs=$(docker logs "$NAME" 2>&1)
grep -q "not-a-key" <<<"$logs" && fail "the TMDB key is in the log"
[ "$(docker exec "$NAME" id -u)" = 1000 ] || fail "not running as uid 1000"

# SIGTERM must stop it at once (no 10 s wait for the kill).
start=$(date +%s)
docker stop -t 10 "$NAME" >/dev/null
[ $(( $(date +%s) - start )) -lt 8 ] || fail "did not stop on SIGTERM"
echo "smoke test passed: $IMAGE"
