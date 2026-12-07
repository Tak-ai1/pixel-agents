# QG server (lab fork, ADR-016): the office of the lab's agents, online for its admins,
# read-only. Built by the fork CI from a context it prepares (see .github/workflows/lab.yml):
# the lockfile, the workspace manifests and dist-qg/ (server bundle, webview, assets).

FROM node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY webview-ui/package.json webview-ui/
# Runtime dependencies of the root package only (Fastify), no optional native PTY, no scripts.
RUN npm ci --omit=dev --omit=optional --ignore-scripts --workspaces=false --include-workspace-root \
  && npm cache clean --force

FROM node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694
# Links the GHCR package to this repository: needed for the workflow token to push it.
LABEL org.opencontainers.image.source="https://github.com/Tak-ai1/pixel-agents" \
      org.opencontainers.image.description="Pixel Agents QG (lab fork): read-only office for the lab admins" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production \
    HOME=/home/node \
    LAB_QG_PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY dist-qg/ ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "qg.js"]
