"use strict";
// Tests without TMDB: a fake TMDB on a local port and the addon in this process.
//   node test/run.js

const assert = require("assert");
const http = require("http");
const { buildCatalogs, buildManifest, MOVIE_GENRES, SERIES_GENRES } = require("../lib/catalogs");
const { Tmdb } = require("../lib/tmdb");
const { Lists } = require("../lib/lists");
const { createApp } = require("../lib/app");

const KEY = "test-key-0123456789";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

// The fake TMDB. Discover: 14 pages of 20 results (Western: 2 pages; Horror: always HTTP 500).
// Of the 20 on a page, number 7 has no poster, 13 no IMDb id, 14 is gone (404) and 19 has the
// IMDb id of 18 - so 16 are usable.
const fake = { requests: [], generation: 0, fail429: 0, delayMs: 0 };

async function fakeTmdb(req, res) {
  const url = new URL(req.url, "http://tmdb");
  const params = Object.fromEntries(url.searchParams);
  fake.requests.push({ path: url.pathname, params });
  const answer = (status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  if (fake.delayMs) await sleep(fake.delayMs);
  if (params.api_key !== KEY) return answer(401, { status_message: "Invalid API key" });
  if (fake.fail429 > 0) {
    fake.fail429--;
    return answer(429, {}, { "retry-after": "0" });
  }
  if (url.pathname.startsWith("/3/order/")) return answer(200, {});

  let match = /^\/3\/discover\/(movie|tv)$/.exec(url.pathname);
  if (match) {
    if (params.with_genres === "27") return answer(500, {});
    const totalPages = params.with_genres === "37" ? 2 : 14;
    const page = Number(params.page);
    const results = [];
    if (page >= 1 && page <= totalPages) {
      for (let i = 0; i < 20; i++) {
        const id = fake.generation * 100000 + page * 100 + i;
        const result = { id, genre_ids: [35, 99999], overview: "Trama " + id, poster_path: i === 7 ? null : "/p" + id + ".jpg", backdrop_path: "/b" + id + ".jpg" };
        if (match[1] === "movie") Object.assign(result, { title: "Film " + id, release_date: "2024-05-01" });
        else Object.assign(result, { name: "Serie " + id, first_air_date: "2023-01-10" });
        results.push(result);
      }
    }
    return answer(200, { page, results, total_pages: totalPages, total_results: totalPages * 20 });
  }

  match = /^\/3\/(movie|tv)\/(\d+)\/external_ids$/.exec(url.pathname);
  if (match) {
    const id = Number(match[2]);
    const i = id % 100;
    if (i === 13) return answer(200, { id, imdb_id: null });
    if (i === 14) return answer(404, { status_message: "not found" });
    return answer(200, { id, imdb_id: "tt" + ((match[1] === "tv" ? 5000000 : 1000000) + (i === 19 ? id - 1 : id)) });
  }
  return answer(404, {});
}

async function main() {
  const tmdbServer = await listen((req, res) => {
    fakeTmdb(req, res).catch((err) => {
      console.error("fake TMDB: " + err.stack);
      res.destroy();
    });
  });
  const apiUrl = "http://127.0.0.1:" + tmdbServer.address().port + "/3";
  const catalogs = buildCatalogs({
    movieLatestMinVotes: 3,
    moviePopularMinVotes: 20,
    seriesLatestMinVotes: 2,
    seriesPopularMinVotes: 5,
    seriesExcludedGenres: ["News", "Reality", "Soap", "Talk"],
  });
  const logs = [];
  const log = (message) => logs.push(message);
  const newTmdb = (options = {}) => new Tmdb({ apiKey: KEY, apiUrl, rps: 2000, retryDelayMs: 1, ...options });
  const tmdb = newTmdb();
  const lists = new Lists({ tmdb, catalogs, log });
  const app = createApp({ basePath: "/italian", manifest: buildManifest(catalogs, "9.9.9"), catalogs, lists, log });
  const appServer = await listen((req, res) => app(req, res));
  const base = "http://127.0.0.1:" + appServer.address().port;

  const get = async (path, options) => {
    const res = await fetch(base + path, options);
    const text = await res.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, headers: res.headers, body };
  };
  const since = (mark, prefix) => fake.requests.slice(mark).filter((r) => r.path.startsWith("/3/" + prefix));
  const pages = (requests) => requests.map((r) => r.params.page);
  const ids = (metas) => metas.map((meta) => meta.id);

  let failed = 0;
  const test = async (name, run) => {
    try {
      await run();
      console.log("ok    " + name);
    } catch (err) {
      failed++;
      console.log("FAIL  " + name + "\n" + String(err.stack || err).replace(/^/gm, "      "));
    }
  };

  await test("manifest: four catalogs, each with a genre filter and paging", async () => {
    const { status, body, headers } = await get("/italian/manifest.json");
    assert.equal(status, 200);
    assert.equal(headers.get("access-control-allow-origin"), "*");
    assert.equal(body.version, "9.9.9");
    assert.deepEqual(body.resources, ["catalog"]);
    assert.deepEqual(body.types, ["movie", "series"]);
    assert.deepEqual(body.idPrefixes, ["tt"]);
    assert.deepEqual(
      body.catalogs.map((c) => c.type + " " + c.id + " " + c.name),
      [
        "movie italian-movies-latest Italian Latest",
        "movie italian-movies-popular Italian Popular",
        "series italian-series-latest Italian Latest",
        "series italian-series-popular Italian Popular",
      ],
    );
    for (const catalog of body.catalogs) {
      const genres = Object.keys(catalog.type === "movie" ? MOVIE_GENRES : SERIES_GENRES);
      assert.deepEqual(catalog.extra, [
        { name: "genre", options: genres, isRequired: false },
        { name: "skip", isRequired: false },
      ]);
    }
    assert.equal(Object.keys(MOVIE_GENRES).length, 19);
    assert.equal(Object.keys(SERIES_GENRES).length, 16);
  });

  let firstPage;
  await test("movies latest: 100 items with IMDb ids, the right TMDB query", async () => {
    const mark = fake.requests.length;
    const { status, body, headers } = await get("/italian/catalog/movie/italian-movies-latest.json");
    assert.equal(status, 200);
    assert.equal(headers.get("access-control-allow-origin"), "*");
    firstPage = body.metas;
    assert.equal(firstPage.length, 100);
    assert.equal(new Set(ids(firstPage)).size, 100);
    for (const meta of firstPage) {
      assert.match(meta.id, /^tt\d+$/);
      assert.equal(meta.type, "movie");
      assert.match(meta.poster, /^https:\/\/image\.tmdb\.org\/t\/p\/w500\/p\d+\.jpg$/);
    }
    assert.deepEqual(firstPage[0], {
      id: "tt1000100",
      type: "movie",
      name: "Film 100",
      poster: "https://image.tmdb.org/t/p/w500/p100.jpg",
      posterShape: "poster",
      background: "https://image.tmdb.org/t/p/w1280/b100.jpg",
      description: "Trama 100",
      releaseInfo: "2024",
      genres: ["Comedy"],
    });
    const discover = since(mark, "discover/");
    assert.deepEqual(pages(discover), ["1", "2", "3", "4", "5", "6", "7"]);
    for (const { path, params } of discover) {
      assert.equal(path, "/3/discover/movie");
      assert.equal(params.with_original_language, "it");
      assert.equal(params.language, "it-IT");
      assert.equal(params.include_adult, "false");
      assert.equal(params.sort_by, "primary_release_date.desc");
      assert.match(params["primary_release_date.lte"], DAY);
      assert.equal(params["vote_count.gte"], "3");
      assert.ok(!("with_genres" in params) && !("without_genres" in params));
    }
    const lookups = since(mark, "movie/");
    assert.equal(lookups.length, 7 * 19); // none for the result without a poster
    assert.ok(!lookups.some((r) => r.path === "/3/movie/107/external_ids"));
    assert.equal(since(mark, "tv/").length, 0);
    assert.ok(fake.requests.slice(mark).every((r) => r.params.api_key === KEY));
  });

  await test("paging: skip gives the next items, a cached page costs no TMDB request", async () => {
    let mark = fake.requests.length;
    const second = (await get("/italian/catalog/movie/italian-movies-latest/skip=100.json")).body.metas;
    assert.equal(second.length, 100);
    assert.equal(new Set([...ids(firstPage), ...ids(second)]).size, 200);
    assert.deepEqual(pages(since(mark, "discover/")), ["8", "9", "10", "11", "12", "13"]);

    mark = fake.requests.length;
    assert.deepEqual((await get("/italian/catalog/movie/italian-movies-latest.json")).body.metas, firstPage);
    assert.deepEqual((await get("/italian/catalog/movie/italian-movies-latest/skip=100.json")).body.metas, second);
    assert.equal(fake.requests.length, mark);

    assert.equal((await get("/italian/catalog/movie/italian-movies-latest/skip=200.json")).body.metas.length, 24);
    mark = fake.requests.length;
    for (const skip of [300, 600, 100000]) {
      const { status, body } = await get("/italian/catalog/movie/italian-movies-latest/skip=" + skip + ".json");
      assert.equal(status, 200);
      assert.deepEqual(body, { metas: [] });
    }
    assert.equal(fake.requests.length, mark);
  });

  await test("series popular: TV query, without news, reality, soaps and talk shows", async () => {
    const mark = fake.requests.length;
    const metas = (await get("/italian/catalog/series/italian-series-popular.json")).body.metas;
    assert.equal(metas.length, 100);
    assert.deepEqual(
      { id: metas[0].id, type: metas[0].type, name: metas[0].name, releaseInfo: metas[0].releaseInfo },
      { id: "tt5000100", type: "series", name: "Serie 100", releaseInfo: "2023" },
    );
    const discover = since(mark, "discover/");
    assert.ok(discover.length > 0);
    for (const { path, params } of discover) {
      assert.equal(path, "/3/discover/tv");
      assert.equal(params.sort_by, "popularity.desc");
      assert.equal(params["vote_count.gte"], "5");
      assert.equal(params.without_genres, "10763,10764,10766,10767");
      assert.equal(params.with_original_language, "it");
      assert.ok(!("with_genres" in params) && !("first_air_date.lte" in params));
    }
    assert.ok(since(mark, "tv/").length > 0);
    assert.equal(since(mark, "movie/").length, 0);
  });

  await test("genre filter: TMDB genre id, also for names with spaces and &", async () => {
    let mark = fake.requests.length;
    let metas = (await get("/italian/catalog/series/italian-series-latest/genre=Sci-Fi%20%26%20Fantasy.json")).body.metas;
    assert.equal(metas.length, 100);
    let discover = since(mark, "discover/");
    assert.ok(discover.length > 0);
    for (const { path, params } of discover) {
      assert.equal(path, "/3/discover/tv");
      assert.equal(params.with_genres, "10765");
      assert.ok(!("without_genres" in params));
      assert.equal(params.sort_by, "first_air_date.desc");
      assert.match(params["first_air_date.lte"], DAY);
      assert.equal(params["vote_count.gte"], "2");
    }

    // "&" not encoded by the client, followed by another argument
    mark = fake.requests.length;
    metas = (await get("/italian/catalog/series/italian-series-popular/genre=Action%20&%20Adventure&skip=100.json")).body.metas;
    assert.equal(metas.length, 100);
    discover = since(mark, "discover/");
    assert.deepEqual(pages(discover), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"]);
    assert.ok(discover.every((r) => r.params.with_genres === "10759" && !("without_genres" in r.params)));

    mark = fake.requests.length;
    await get("/italian/catalog/movie/italian-movies-popular/genre=Science%20Fiction.json");
    discover = since(mark, "discover/");
    assert.ok(discover.length > 0);
    assert.ok(discover.every((r) => r.path === "/3/discover/movie" && r.params.with_genres === "878" && r.params.sort_by === "popularity.desc" && r.params["vote_count.gte"] === "20"));
  });

  await test("a short list ends: fewer than 100 items, then none", async () => {
    const mark = fake.requests.length;
    assert.equal((await get("/italian/catalog/movie/italian-movies-popular/genre=Western.json")).body.metas.length, 32);
    assert.deepEqual(pages(since(mark, "discover/")), ["1", "2"]);
    assert.deepEqual((await get("/italian/catalog/movie/italian-movies-popular/genre=Western&skip=100.json")).body, { metas: [] });
  });

  await test("unknown genre, catalog or path", async () => {
    const mark = fake.requests.length;
    for (const genre of ["Nope", "constructor", "Soap"]) {
      const { status, body } = await get("/italian/catalog/movie/italian-movies-latest/genre=" + genre + ".json");
      assert.equal(status, 200);
      assert.deepEqual(body, { metas: [] });
    }
    for (const path of [
      "/italian/catalog/movie/nothing.json",
      "/italian/catalog/series/italian-movies-latest.json",
      "/italian/catalog/movie/italian-movies-latest",
      "/italian/meta/movie/tt1000100.json",
      "/manifest.json",
      "/catalog/movie/italian-movies-latest.json",
      "/italianx/manifest.json",
    ]) {
      assert.equal((await get(path)).status, 404, path);
    }
    assert.equal((await get("/italian/manifest.json", { method: "POST" })).status, 405);
    assert.equal(fake.requests.length, mark);
  });

  await test("health and the page", async () => {
    const health = await get("/healthz");
    assert.equal(health.status, 200);
    assert.equal(health.body, "ok\n");
    for (const path of ["/italian", "/italian/", "/italian/configure"]) {
      const page = await get(path);
      assert.equal(page.status, 200);
      assert.match(page.headers.get("content-type"), /^text\/html/);
      assert.ok(page.body.includes('href="/italian/manifest.json"'));
      assert.ok(!page.body.includes("__BASE_PATH__"));
    }
  });

  await test("TMDB answers 429: retried", async () => {
    fake.fail429 = 2;
    const { status, body } = await get("/italian/catalog/movie/italian-movies-latest/genre=Drama.json");
    assert.equal(status, 200);
    assert.equal(body.metas.length, 100);
    assert.equal(fake.fail429, 0);
  });

  await test("TMDB is broken: 502 with an empty list, the key is not logged", async () => {
    const mark = fake.requests.length;
    const { status, body } = await get("/italian/catalog/movie/italian-movies-latest/genre=Horror.json");
    assert.equal(status, 502);
    assert.deepEqual(body.metas, []);
    assert.equal(since(mark, "discover/").length, 3);
    assert.ok(logs.some((line) => line.includes("failed")));
    assert.ok(!logs.some((line) => line.includes(KEY)));
  });

  await test("TMDB queue: live requests go before background ones", async () => {
    const queue = newTmdb({ maxInFlight: 1 });
    fake.delayMs = 15;
    try {
      const mark = fake.requests.length;
      const jobs = [];
      for (let i = 0; i < 4; i++) jobs.push(queue.get("/order/background-" + i, {}, { background: true }));
      for (let i = 0; i < 2; i++) jobs.push(queue.get("/order/live-" + i));
      await Promise.all(jobs);
      assert.deepEqual(
        fake.requests.slice(mark).map((r) => r.path.replace("/3/order/", "")),
        ["background-0", "live-0", "live-1", "background-1", "background-2", "background-3"],
      );
    } finally {
      fake.delayMs = 0;
    }
  });

  await test("TMDB queue: rate limit", async () => {
    const queue = newTmdb({ rps: 20 });
    const started = Date.now();
    await Promise.all([1, 2, 3, 4, 5, 6].map((i) => queue.get("/order/rate-" + i)));
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 230, "6 requests at 20/s took " + elapsed + " ms");
  });

  await test("an old list answers at once and is rebuilt in the background", async () => {
    const short = new Lists({ tmdb, catalogs, ttlMs: 40, log });
    const catalog = catalogs[1];
    const key = catalog.id + "|";
    try {
      const first = await short.page(catalog, null, 0);
      const old = short.lists.get(key);
      fake.generation = 1;
      await sleep(60);
      assert.deepEqual(ids(await short.page(catalog, null, 0)), ids(first));
      for (let i = 0; i < 500 && short.lists.get(key) === old; i++) await sleep(10);
      assert.notEqual(short.lists.get(key), old);
      assert.equal((await short.page(catalog, null, 0))[0].id, "tt1100100");
      // that request found the list old again: let its rebuild finish before the next test counts requests
      const current = short.lists.get(key);
      for (let i = 0; i < 500 && current.refreshing && short.lists.get(key) === current; i++) await sleep(10);
    } finally {
      fake.generation = 0;
    }
  });

  await test("pre-warming: every catalog and genre, background requests only", async () => {
    const spied = newTmdb();
    const flags = [];
    const get = spied.get.bind(spied);
    spied.get = (path, params, options = {}) => {
      flags.push(Boolean(options.background));
      return get(path, params, options);
    };
    const warm = new Lists({ tmdb: spied, catalogs, log });
    // 2 x (1 + 19 genres) movie lists + 2 x (1 + 16) series lists; Horror fails in both movie catalogs
    assert.deepEqual(await warm.prewarm(), { built: 72, failed: 2 });
    assert.equal(warm.lists.size, 72);
    assert.ok(flags.length > 0 && flags.every(Boolean));
    const mark = fake.requests.length;
    assert.equal((await warm.page(catalogs[2], "Crime", 0)).length, 100);
    assert.equal(fake.requests.length, mark);
    assert.deepEqual(await warm.prewarm(), { built: 0, failed: 2 });
  });

  console.log(failed ? failed + " test(s) FAILED" : "all tests passed");
  process.exit(failed ? 1 : 0);
}

setTimeout(() => {
  console.error("tests timed out");
  process.exit(1);
}, 120000).unref();
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
