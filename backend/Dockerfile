# syntax=docker/dockerfile:1.7
# Liwa backend image (BE-037): ONE artifact promoted between environments with different configuration.
# The same image runs the API (default), the worker, and the one-shot migrate / reconcile jobs.
#   docker build -f backend/Dockerfile -t liwa-backend:$(git rev-parse --short HEAD) .
#   API:        docker run ... liwa-backend:<sha>
#   worker:     docker run ... liwa-backend:<sha> node dist/worker.js
#   migrations: docker run ... liwa-backend:<sha> node dist/scripts/migrate.js        (run once per release)
#   reconcile:  docker run ... liwa-backend:<sha> node dist/scripts/reconcile-check.js (after a restore)
# Versions are pinned (16-DEPLOYMENT §3); bump deliberately together with package.json engines/packageManager.
ARG NODE_IMAGE=node:22.13.1-alpine3.21

FROM ${NODE_IMAGE} AS base
WORKDIR /app
# Pinned pnpm via npm: the corepack bundled with Node 22.13 rejects current npm registry signing keys.
RUN npm install -g pnpm@10.29.3 --no-fund --no-audit

# ---- dependencies (cached on lockfile changes only)
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile --filter @liwa/backend...

# ---- build
FROM deps AS build
COPY tsconfig.base.json ./
COPY backend/ backend/
# A stale incremental build-info file would make tsc skip emitting; fail the build if an entry point is missing.
RUN rm -f backend/*.tsbuildinfo \
 && pnpm --filter @liwa/backend build \
 && test -f backend/dist/main.js && test -f backend/dist/worker.js && test -f backend/dist/scripts/migrate.js

# ---- production dependencies only
FROM base AS prod-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY backend/package.json backend/
RUN pnpm install --frozen-lockfile --prod --filter @liwa/backend...

# ---- runtime: no compilers, no dev dependencies, no source, non-root
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    APP_ENV=production \
    LOG_FORMAT=json \
    PORT=4000 \
    MEDIA_LOCAL_DIR=/app/backend/var/media
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/backend/node_modules ./backend/node_modules
COPY --from=build /app/backend/dist ./backend/dist
COPY backend/migrations ./backend/migrations
COPY backend/package.json ./backend/package.json
COPY docs/Liwa-Documentation-v1.0/docs/examples/demo-fixtures.json ./docs/Liwa-Documentation-v1.0/docs/examples/demo-fixtures.json
RUN mkdir -p /app/backend/var/media && chown -R node:node /app/backend/var
USER node
WORKDIR /app/backend
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:4000/health/live || exit 1
CMD ["node", "dist/main.js"]
