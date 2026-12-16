const express = require("express");
const fs = require("fs");
const path = require("path");
const addon = express();
const { parseConfig } = require("./lib/utils");
const getManifest = require("./lib/getManifest");
const getCatalogResponse = require("./lib/getCatalogResponse");
const getMetaResponse = require("./lib/getMetaResponse");
const getStreamResponse = require("./lib/getStreamResponse");

// Global CORS middleware - applies to ALL responses including errors
addon.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

// Path prefix the addon is served under (e.g. "/tmdb-collection"), so that several addons can share
// one host. Empty = served at the root, as upstream does.
const BASE_PATH = (process.env.BASE_PATH || "").replace(/\/+$/, "");
const router = express.Router();
const configurePage = fs
  .readFileSync(path.join(__dirname, "/Public/index.html"), "utf8")
  .replaceAll("__BASE_PATH__", BASE_PATH);

// Liveness/readiness probe: no TMDB call, outside the base path.
addon.get("/healthz", function (_, res) {
  res.type("text/plain").send("ok\n");
});

// Response helper
const respond = function (res, data) {
  res.setHeader("Content-Type", "application/json");
  res.send(data);
};

router.get("/", async function (_, res) {
  res.redirect(BASE_PATH + "/configure");
});

// Configure endpoint - serve static files only for configure route
router.get("/:config?/configure", async function (req, res) {
  res.type("html").send(configurePage);
});

// Serve static files from Public directory
router.use(express.static(path.join(__dirname, "Public"), { index: false }));

router.get("/:config?/manifest.json", async function (req, res) {
  let config = parseConfig(req.params.config);
  const manifest = await getManifest(config);
  respond(res, manifest);
});

// Type validation middleware
router.param("type", async function (req, res, next, val) {
  try {
    let config = parseConfig(req.params.config);
    const manifest = await getManifest(config);
    if (manifest.types.includes(val)) {
      //somehow 'series', which is not in the manifest as supported type, is being passed here from time to time
      next();
    } else {
      res.status(404).json({ error: "Type not supported" });
    }
  } catch (err) {
    console.error("Type validation error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:config/catalog/:type/:id/:extra?.json", async function (req, res) {
  req.config = parseConfig(req.params.config);
  const response = await getCatalogResponse(req);
  respond(res, response);
});

router.get("/:config/meta/:type/:id.json", async function (req, res) {
  req.config = parseConfig(req.params.config);
  const response = await getMetaResponse(req);
  respond(res, response);
});

router.get("/:config/stream/:type/:id.json", async function (req, res) {
  req.config = parseConfig(req.params.config);
  // console.log("headers", req.headers);
  const response = await getStreamResponse(req);
  respond(res, response);
});

addon.use(BASE_PATH || "/", router);

// Global error handler - ensures CORS headers on error responses
addon.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
});

module.exports = {
  addon,
  getCatalogResponse,
};
