#!/bin/bash
# Smoke test of a built image: ./smoke-test.sh <image>
# Starts it the way it is deployed (non-root, read-only root file system, served under a path
# prefix) and checks what works without a TMDB key: health, the configure page and its assets.
# PORT=5000 is upstream's switch that turns the catalog pre-warming off (it would only produce
# TMDB errors with the fake key).
set -euo pipefail
IMAGE=${1:?usage: smoke-test.sh <image>}
NAME=smoke-tmdb-collections-$$
BASE=/tmdb-collection
URL=http://127.0.0.1:15000

fail() { echo "FAIL: $*"; docker logs "$NAME" 2>&1 | tail -30; exit 1; }
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

docker run -d --name "$NAME" --read-only --tmpfs /app/sqlite:uid=1000,gid=1000 --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges \
  -e PORT=5000 -e BASE_PATH=$BASE -e TMDB_API_KEY=not-a-key -e FANART_API_KEY=not-a-key \
  -p 127.0.0.1:15000:5000 "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  curl -fsS -o /dev/null "$URL/healthz" 2>/dev/null && break
  sleep 1
done
curl -fsS "$URL/healthz" | grep -qx ok || fail "/healthz"

code() { curl -s -o /dev/null -w '%{http_code}' "$1"; }
page=$(curl -fsS "$URL$BASE/configure") || fail "$BASE/configure"
grep -q "src=\"$BASE/languages.js\"" <<<"$page" || fail "configure page does not load its script from $BASE"
grep -q "__BASE_PATH__" <<<"$page" && fail "placeholder left in the configure page"
[ "$(code "$URL$BASE/languages.js")" = 200 ] || fail "$BASE/languages.js"
[ "$(code "$URL$BASE/%7B%22language%22%3A%22it%22%7D/configure")" = 200 ] || fail "configure page with a configuration"
[ "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$URL$BASE")" = "302 $URL$BASE/configure" ] || fail "redirect of $BASE"
[ "$(code "$URL/configure")" = 404 ] || fail "/configure answers outside the base path"
# No collection found (here: the fake key) must still be a valid, empty Stremio answer.
[ "$(curl -s -m 30 "$URL$BASE/%7B%7D/stream/movie/tt0000000.json")" = '{"streams":[]}' ] || fail "empty stream answer is not {\"streams\":[]}"
# Pre-warming must use its own TMDB request queue, also after an await and in nested calls.
docker exec "$NAME" node -e '
const t = require("./lib/getTmdb");
(async () => {
  const db = await t.initMovieDb();
  const live = db.queue;
  const inner = async () => { await new Promise((r) => setTimeout(r, 5)); return db.queue; };
  const background = await t.runInBackground(async () => { await null; return inner(); });
  const again = await inner();
  if (!live || !background || live === background || again !== live) { console.error("queues not separated"); process.exit(1); }
  process.exit(0); // cache timers would keep it running
})();' || fail "pre-warming shares the live TMDB queue"
[ "$(docker exec "$NAME" id -u)" = 1000 ] || fail "not running as uid 1000"

# SIGTERM must stop it at once (no 10 s wait for the kill).
start=$(date +%s)
docker stop -t 10 "$NAME" >/dev/null
[ $(( $(date +%s) - start )) -lt 8 ] || fail "did not stop on SIGTERM"
echo "smoke test passed: $IMAGE"
