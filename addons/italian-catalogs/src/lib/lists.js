"use strict";
// One list per catalog and genre, kept in memory: the TMDB discover results that have a poster and
// an IMDb id, in TMDB's order. A list grows page by page as far as someone scrolls, is rebuilt in
// the background when it gets old (the old one answers meanwhile) and is lost on a restart.

const IMAGES = "https://image.tmdb.org/t/p/";
const NO_ID_RECHECK_MS = 24 * 3600 * 1000; // a new title often gets its IMDb id a bit later

class Lists {
  constructor({ tmdb, catalogs, language = "it-IT", originalLanguage = "it", pageSize = 100, maxPages = 30, ttlMs = 6 * 3600 * 1000, log = () => {} }) {
    this.tmdb = tmdb;
    this.catalogs = catalogs;
    this.language = language;
    this.originalLanguage = originalLanguage;
    this.pageSize = pageSize;
    this.maxPages = maxPages; // TMDB pages (20 results each) read per list at most
    this.ttlMs = ttlMs;
    this.log = log;
    this.lists = new Map(); // "<catalog id>|<genre>" -> list
    this.imdbIds = new Map(); // "<movie|tv>:<tmdb id>" -> { id, at }
  }

  get maxSkip() {
    return this.maxPages * 20;
  }

  newList(catalog, genre) {
    const query = {
      ...catalog.query(),
      with_original_language: this.originalLanguage,
      language: this.language,
      include_adult: false,
    };
    if (genre) query.with_genres = catalog.genres[genre];
    else if (catalog.excluded.length) query.without_genres = catalog.excluded.join(",");
    return { catalog, query, items: [], seen: new Set(), nextPage: 1, totalPages: 1, builtAt: Date.now(), refreshing: false, lock: Promise.resolve() };
  }

  // The items [skip, skip + pageSize) of a catalog, optionally of one genre (a name from its list).
  async page(catalog, genre, skip) {
    const key = catalog.id + "|" + (genre || "");
    let list = this.lists.get(key);
    if (!list) {
      list = this.newList(catalog, genre);
      this.lists.set(key, list);
    } else if (Date.now() - list.builtAt > this.ttlMs && !list.refreshing) {
      this.refresh(key, catalog, genre);
    }
    try {
      await this.fill(list, skip + this.pageSize, false);
    } catch (err) {
      // Better a short page than none, as long as there is something for this offset.
      if (list.items.length <= skip) {
        if (!list.items.length && this.lists.get(key) === list) this.lists.delete(key);
        throw err;
      }
      this.log("list " + key + " is incomplete: " + err.message);
    }
    return list.items.slice(skip, skip + this.pageSize);
  }

  // Reads TMDB pages until the list has `need` items or TMDB has no more. One reader per list at a time.
  fill(list, need, background) {
    const run = async () => {
      while (list.items.length < need && list.nextPage <= Math.min(list.totalPages, this.maxPages)) {
        const data = await this.tmdb.get(list.catalog.path, { ...list.query, page: list.nextPage }, { background });
        const results = Array.isArray(data.results) ? data.results : [];
        const metas = await Promise.all(results.map((result) => this.meta(list.catalog, result, background)));
        for (const meta of metas) {
          if (meta && !list.seen.has(meta.id)) {
            list.seen.add(meta.id);
            list.items.push(meta);
          }
        }
        list.totalPages = Number(data.total_pages) || 0;
        list.nextPage++;
      }
    };
    const done = list.lock.then(run);
    list.lock = done.catch(() => {});
    return done;
  }

  // Builds a new list in the background and swaps it in when its first page is complete.
  refresh(key, catalog, genre) {
    const old = this.lists.get(key);
    if (old) old.refreshing = true;
    const fresh = this.newList(catalog, genre);
    return this.fill(fresh, this.pageSize, true).then(
      () => {
        this.lists.set(key, fresh);
        return true;
      },
      (err) => {
        if (old) old.refreshing = false;
        this.log("refresh of " + key + " failed: " + err.message);
        return false;
      },
    );
  }

  // Every catalog without and with each genre, one list after the other, skipping what is fresh.
  async prewarm() {
    const started = Date.now();
    let built = 0;
    let failed = 0;
    for (const catalog of this.catalogs) {
      for (const genre of [null, ...Object.keys(catalog.genres)]) {
        const key = catalog.id + "|" + (genre || "");
        const list = this.lists.get(key);
        if (list && (list.refreshing || Date.now() - list.builtAt < this.ttlMs / 2)) continue;
        if (await this.refresh(key, catalog, genre)) built++;
        else failed++;
      }
    }
    this.log("pre-warming finished: " + built + " lists built, " + failed + " failed, " + Math.round((Date.now() - started) / 1000) + " s");
    return { built, failed };
  }

  async meta(catalog, result, background) {
    if (!result || !result.id || !result.poster_path) return null;
    const name = result.title || result.name || result.original_title || result.original_name;
    if (!name) return null;
    const id = await this.imdbId(catalog.tmdbType, result.id, background);
    if (!id) return null;
    const meta = { id, type: catalog.type, name, poster: IMAGES + "w500" + result.poster_path, posterShape: "poster" };
    if (result.backdrop_path) meta.background = IMAGES + "w1280" + result.backdrop_path;
    if (result.overview) meta.description = result.overview;
    const date = result.release_date || result.first_air_date;
    if (date) meta.releaseInfo = String(date).slice(0, 4);
    const genres = (result.genre_ids || []).map((genreId) => catalog.genreNames[genreId]).filter(Boolean);
    if (genres.length) meta.genres = genres;
    return meta;
  }

  // Stremio and the stream addons behind it identify a title by its IMDb id; discover gives TMDB ids.
  async imdbId(tmdbType, tmdbId, background) {
    const key = tmdbType + ":" + tmdbId;
    const known = this.imdbIds.get(key);
    if (known && (known.id || Date.now() - known.at < NO_ID_RECHECK_MS)) return known.id;
    let id = null;
    try {
      const data = await this.tmdb.get("/" + tmdbType + "/" + tmdbId + "/external_ids", {}, { background });
      if (typeof data.imdb_id === "string" && /^tt\d+$/.test(data.imdb_id)) id = data.imdb_id;
    } catch (err) {
      if (err.status !== 404) throw err; // 404: the title was removed from TMDB meanwhile
    }
    this.imdbIds.set(key, { id, at: Date.now() });
    return id;
  }
}

module.exports = { Lists };
