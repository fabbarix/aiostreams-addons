"use strict";
// Italian Catalogs: a Stremio addon with the latest and the popular Italian-language movies and
// series from TMDB. Settings come from the environment (README.md).

const http = require("http");
const path = require("path");
const { buildCatalogs, buildManifest } = require("./lib/catalogs");
const { Tmdb } = require("./lib/tmdb");
const { Lists } = require("./lib/lists");
const { createApp } = require("./lib/app");

const env = process.env;
const number = (name, fallback) => {
  const value = Number(env[name]);
  return env[name] !== undefined && env[name] !== "" && Number.isFinite(value) && value >= 0 ? value : fallback;
};
const log = (message) => console.log(new Date().toISOString() + " " + message);

for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0)); // Node as PID 1 ignores them otherwise

if (!env.TMDB_API_KEY) {
  console.error("TMDB_API_KEY is not set");
  process.exit(1);
}
const basePath = (env.BASE_PATH || "").replace(/\/+$/, "");
if (basePath && !/^(\/[A-Za-z0-9._~-]+)+$/.test(basePath)) {
  console.error("BASE_PATH must look like /some-path");
  process.exit(1);
}

const version = require(path.join(__dirname, "addon.json")).version;
const catalogs = buildCatalogs({
  movieLatestMinVotes: number("MOVIE_LATEST_MIN_VOTES", 3),
  moviePopularMinVotes: number("MOVIE_POPULAR_MIN_VOTES", 20),
  seriesLatestMinVotes: number("SERIES_LATEST_MIN_VOTES", 2),
  seriesPopularMinVotes: number("SERIES_POPULAR_MIN_VOTES", 5),
  seriesExcludedGenres: (env.SERIES_EXCLUDED_GENRES ?? "News,Reality,Soap,Talk").split(",").map((name) => name.trim()).filter(Boolean),
});
const tmdb = new Tmdb({
  apiKey: env.TMDB_API_KEY,
  apiUrl: env.TMDB_API_URL || undefined,
  rps: number("TMDB_RPS", 15) || 15,
});
const ttlMs = (number("CACHE_HOURS", 6) || 6) * 3600 * 1000;
const lists = new Lists({ tmdb, catalogs, language: env.TMDB_LANGUAGE || "it-IT", originalLanguage: env.ORIGINAL_LANGUAGE || "it", ttlMs, log });
const app = createApp({ basePath, manifest: buildManifest(catalogs, version), catalogs, lists, log });

const server = http.createServer((req, res) => {
  app(req, res).catch((err) => {
    log("request failed: " + err.message);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
    res.end('{"error":"internal error"}');
  });
});
server.listen(number("PORT", 5600), () => {
  log("Italian Catalogs " + version + " listening on port " + server.address().port + (basePath ? ", base path " + basePath : ""));
  if (env.PREWARM === "false") return;
  // Fill every list now and keep them fresh, so that nobody waits for TMDB.
  const prewarm = () => lists.prewarm().catch((err) => log("pre-warming failed: " + err.message));
  log("pre-warming the catalogs");
  prewarm();
  setInterval(prewarm, ttlMs);
});
