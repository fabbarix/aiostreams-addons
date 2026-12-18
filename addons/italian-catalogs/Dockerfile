# Italian Catalogs (Stremio addon): plain Node, no dependencies to install.
# Build context: this directory.
ARG NODE_IMAGE=node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=5600
WORKDIR /app
# addon.json carries the version the manifest reports.
COPY addon.json ./
COPY src/ ./
# Writes nothing: everything it caches is in memory.
USER 1000:1000
EXPOSE 5600
CMD ["node", "server.js"]
