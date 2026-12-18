"use strict";
// The HTTP side: Stremio's addon protocol (manifest + catalog) under an optional path prefix.

const fs = require("fs");
const path = require("path");

const PAGE = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const CATALOG_ROUTE = /^\/catalog\/([^/]+)\/([^/]+?)(?:\/([^/]+))?\.json$/;

function send(res, status, type, body, cache) {
  res.writeHead(status, {
    "Content-Type": type,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": cache || "no-store",
    // Stremio's web and desktop clients fetch addons from another origin.
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
  });
  res.end(body);
}
const json = (res, status, value, cache) => send(res, status, "application/json; charset=utf-8", JSON.stringify(value), cache);
const notFound = (res) => json(res, 404, { error: "not found" });

// Extra arguments travel as one path segment: genre=Science%20Fiction&skip=100. A genre name may
// hold an "&" that the client did not encode ("Action & Adventure"), so only an "&" in front of
// an argument name separates.
function parseExtra(segment) {
  const extra = new Map();
  for (const part of (segment || "").split(/&(?=(?:genre|skip|search)=)/)) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    let value = part.slice(eq + 1);
    try {
      value = decodeURIComponent(value);
    } catch {
      // not valid percent-encoding: taken as it is
    }
    extra.set(part.slice(0, eq), value);
  }
  return extra;
}

// basePath: "" or "/something" (no trailing slash). /healthz always answers at the root.
function createApp({ basePath = "", manifest, catalogs, lists, cacheSeconds = 1800, log = () => {} }) {
  const page = PAGE.replaceAll("__BASE_PATH__", basePath);

  return async function handle(req, res) {
    let route;
    try {
      route = new URL(req.url, "http://addon").pathname;
    } catch {
      return json(res, 400, { error: "bad request" });
    }
    if (req.method === "OPTIONS") return send(res, 204, "text/plain", "");
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "method not allowed" });
    if (route === "/healthz") return send(res, 200, "text/plain; charset=utf-8", "ok\n");

    if (basePath) {
      if (route !== basePath && !route.startsWith(basePath + "/")) return notFound(res);
      route = route.slice(basePath.length) || "/";
    }
    if (route === "/" || route === "/configure") return send(res, 200, "text/html; charset=utf-8", page, "no-cache");
    if (route === "/manifest.json") return json(res, 200, manifest, "public, max-age=300");

    const match = CATALOG_ROUTE.exec(route);
    if (!match) return notFound(res);
    const catalog = catalogs.find((c) => c.type === match[1] && c.id === match[2]);
    if (!catalog) return notFound(res);

    const extra = parseExtra(match[3]);
    const genre = extra.get("genre") || null;
    const skip = Math.max(0, parseInt(extra.get("skip") || "0", 10) || 0);
    if ((genre && !Object.hasOwn(catalog.genres, genre)) || skip >= lists.maxSkip) {
      return json(res, 200, { metas: [] }, "public, max-age=" + cacheSeconds);
    }

    const started = Date.now();
    const what = catalog.id + (genre ? " genre=" + genre : "") + (skip ? " skip=" + skip : "");
    try {
      const metas = await lists.page(catalog, genre, skip);
      log(what + ": " + metas.length + " items, " + (Date.now() - started) + " ms");
      return json(res, 200, { metas }, "public, max-age=" + cacheSeconds);
    } catch (err) {
      log(what + ": failed after " + (Date.now() - started) + " ms: " + err.message);
      return json(res, 502, { metas: [], error: "TMDB did not answer" });
    }
  };
}

module.exports = { createApp };
