# Italian Catalogs

A Stremio addon with four catalogs of titles whose **original language is Italian**, from
[TMDB](https://www.themoviedb.org/)'s discover API. Written for this repository (no upstream),
plain Node 22 without dependencies. This product uses the TMDB API but is not endorsed or
certified by TMDB.

| Catalog | Type | Order |
|---|---|---|
| Italian Latest (`italian-movies-latest`) | movie | release date, newest first, nothing from the future |
| Italian Popular (`italian-movies-popular`) | movie | TMDB popularity |
| Italian Latest (`italian-series-latest`) | series | first air date, newest first, nothing from the future |
| Italian Popular (`italian-series-popular`) | series | TMDB popularity |

Each catalog has a **genre filter** (TMDB's genres: 19 for movies, 16 for series) and pages of
100 items. Titles, descriptions and posters are the Italian ones when TMDB has them. Items carry
IMDb ids (`tt...`), so Stremio's own metadata and any stream addon work with them; a title
without an IMDb id or without a poster is left out.

What keeps the lists useful:

- A minimum number of TMDB votes per catalog. Without one, "latest" is mostly entries nobody
  has seen yet and "popular" has oddities.
- The series catalogs leave out News, Reality, Soap and Talk as long as no genre is picked -
  otherwise daily shows fill the first page. Picking one of those genres shows them.

## How it works

One list per catalog and genre (74 in all), kept in memory: read from TMDB page by page as far
as someone scrolls (600 TMDB results at most), rebuilt every `CACHE_HOURS`. At start and at that
interval every list's first page is pre-warmed. All TMDB requests go through one rate-limited
queue with two priorities: a request somebody is waiting for always goes before the
pre-warming's. An old list answers at once and is rebuilt behind the scenes. Nothing is written
to disk; a restart starts empty (a first page not yet in memory needs about 110 TMDB requests).

## Settings (environment)

| Variable | |
|---|---|
| `TMDB_API_KEY` | Required. TMDB v3 API key (or a v4 read access token). Used by the server only, never logged. |
| `BASE_PATH` | Optional path prefix, no trailing slash (e.g. `/italian`). `/healthz` stays at the root. |
| `PORT` | Default 5600. |
| `TMDB_RPS` | TMDB requests per second. Default 15. |
| `TMDB_LANGUAGE` | Language of titles, descriptions and posters. Default `it-IT`. |
| `ORIGINAL_LANGUAGE` | Which titles are listed (ISO 639-1). Default `it`. |
| `MOVIE_LATEST_MIN_VOTES`, `MOVIE_POPULAR_MIN_VOTES` | Minimum TMDB votes. Defaults 3 and 20. |
| `SERIES_LATEST_MIN_VOTES`, `SERIES_POPULAR_MIN_VOTES` | The same for series. Defaults 2 and 5. |
| `SERIES_EXCLUDED_GENRES` | Genres left out of the series catalogs while no genre is picked. Default `News,Reality,Soap,Talk`; empty = none. |
| `CACHE_HOURS` | Age at which a list is rebuilt. Default 6. |
| `PREWARM` | `false` switches the pre-warming off. |
| `TMDB_API_URL` | Default `https://api.themoviedb.org/3` (the tests point it at a fake). |

## Routes

`<BASE_PATH>/manifest.json`, `<BASE_PATH>/catalog/<type>/<id>.json`,
`<BASE_PATH>/catalog/<type>/<id>/genre=<name>&skip=<n>.json`, a small page at `<BASE_PATH>/`
and `<BASE_PATH>/configure` (nothing to configure: it shows the install link), `GET /healthz`.
When TMDB does not answer, a catalog request gets HTTP 502 with `{"metas": []}`.

## Tests

`node test/run.js` in `src/` (Node 22, no network: the addon against a fake TMDB). CI runs it
inside the built image (`smoke-test.sh`).
