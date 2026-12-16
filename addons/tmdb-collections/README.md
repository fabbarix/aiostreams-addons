# TMDB Collections

Our build of [youchi1/tmdb-collections](https://github.com/youchi1/tmdb-collections), a Stremio
addon with catalogs of TMDB movie collections. `src/` started as an unmodified copy of upstream
commit `94dc31d` (v2.2.1, 2026-01-29; MIT licensed per its README) - the first commit of this
repository - so `git log -p -- addons/tmdb-collections/src` shows exactly what we changed.

## What we changed

| Change | Why |
|---|---|
| `BASE_PATH` (e.g. `/tmdb-collection`): every route, the configure page, its assets and the install links live under that prefix. Empty = at the root, as upstream. | Several addons share one host, one path each. |
| `GET /healthz` (always at the root, no TMDB call) | Container probes. |
| New Relic removed (`newrelic` dependency, `newrelic.js`, `lib/logger.js`); `npm start` is plain `node server.js`. | No telemetry to a third party; ~140 fewer packages. |
| Exits at once on SIGTERM/SIGINT. | Node as PID 1 ignores them otherwise. |
| The stream route answers `{"streams": []}` for a movie that is in no collection (upstream: a bare `[]`). | The Stremio protocol wants an object; AIOStreams reports the bare array as a failed addon ("streams is not an array"). |
| Catalog pre-warming uses its own TMDB client (`TMDB_BACKGROUND_RPS`, default 10 requests/s); live requests use another (`TMDB_RPS`, default 25; upstream: one client at 15 for both). | On the shared queue a search or a not yet cached catalog waited behind the pre-warming's requests for 30-80 s - longer than AIOStreams waits (30 s). |
| `beamup.json`, `.DS_Store` removed. | Upstream's hosting leftovers. |

## Settings (environment)

| Variable | |
|---|---|
| `TMDB_API_KEY` | Required. TMDB v3 API key (themoviedb.org -> Settings -> API). Used by the server only. |
| `FANART_API_KEY` | Optional. fanart.tv key for logos and thumbnails. |
| `BASE_PATH` | Optional path prefix, no trailing slash. |
| `TMDB_RPS` | TMDB requests per second for live requests. Default 25. |
| `TMDB_BACKGROUND_RPS` | The same for the catalog pre-warming (own queue). Default 10. |
| `PORT` | Default 5600. (5000 switches the catalog pre-warming off - upstream's test hook.) |

The addon writes only to `/app/sqlite` (a cache; safe to lose). On start and every day at 10:00
it pre-warms its catalogs from TMDB (about 110 catalog variants; well over half an hour). Until a
catalog was fetched once, its first request takes several seconds.

## Updating from upstream

1. `git clone https://github.com/youchi1/tmdb-collections` and look at `git log 94dc31d..`.
2. Apply the upstream changes to `src/` (`git diff 94dc31d..<new> | git apply --directory=addons/tmdb-collections/src`),
   resolve conflicts with the changes above, keep `newrelic` out of `package.json`/`package-lock.json`.
3. Update `upstream` in `addon.json` and the commit in this file, raise `version`, push.
