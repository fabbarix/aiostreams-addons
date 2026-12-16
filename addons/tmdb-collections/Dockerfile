# TMDB Collections (Stremio addon), our build of addons/tmdb-collections/src.
# Build context: this directory.
ARG NODE_IMAGE=node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

# Dependencies. The two SQLite modules are native: they download a prebuilt binary and
# compile only if there is none for this Node version - hence the toolchain in this stage.
FROM ${NODE_IMAGE} AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY src/package.json src/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=5600
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY src/ ./
# The cache database lives in /app/sqlite (lib/cache.js): the only path the addon writes to.
# Mount a volume there when the root file system is read-only.
RUN mkdir -p /app/sqlite && chown node:node /app/sqlite
USER 1000:1000
EXPOSE 5600
CMD ["node", "server.js"]
