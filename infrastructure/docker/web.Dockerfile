# syntax=docker/dockerfile:1.7
# Liwa business (merchant) or admin (regional operator) web app (Next.js). Build context: the repository root.
#   docker build -f infrastructure/docker/web.Dockerfile --build-arg APP=business -t liwa-business:$(git rev-parse --short HEAD) .
#   docker build -f infrastructure/docker/web.Dockerfile --build-arg APP=admin    -t liwa-admin:$(git rev-parse --short HEAD) .
# Same base, pnpm and layout as customer.Dockerfile. Debian slim, not Alpine: Next.js, Turbopack and Tailwind ship
# prebuilt native binaries, and glibc is their main target.
# The apps use a Next basePath (/business, /admin); the edge proxy routes those prefixes here (infrastructure/caddy).
ARG NODE_IMAGE=node:22.13.1-bookworm-slim

FROM ${NODE_IMAGE} AS base
WORKDIR /app
# Pinned pnpm via npm, as in backend/Dockerfile.
RUN npm install -g pnpm@10.29.3 --no-fund --no-audit
ENV NEXT_TELEMETRY_DISABLED=1

# ---- install + build (only this app and its workspace packages)
FROM base AS build
ARG APP
RUN case "$APP" in business|admin) ;; *) echo "build-arg APP must be business or admin (got '$APP')" >&2; exit 1 ;; esac
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY frontend/ frontend/
# Every dependency must already be in pnpm-lock.yaml: --frozen-lockfile fails the build otherwise.
RUN pnpm install --frozen-lockfile --filter "@liwa/${APP}..."
# Next resolves rewrites at build time; inside compose the API is the `api` service (the /v1 and /health rewrites only
# serve `next dev` and direct container access: through the edge proxy those paths never reach Next).
ARG LIWA_API_ORIGIN=http://api:4000
ENV LIWA_API_ORIGIN=${LIWA_API_ORIGIN}
# No build step may read docs/ (excluded by .dockerignore): @liwa/api-client ships its generated types in git.
RUN pnpm --filter "@liwa/${APP}" build && test -f "frontend/apps/${APP}/.next/BUILD_ID"

# ---- runtime: non-root
FROM ${NODE_IMAGE} AS runtime
ARG APP
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    LIWA_APP=${APP}
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/frontend/apps/${APP}
# Ports are fixed per app (business 3001, admin 3002), matching each package.json `start` script and the compose
# healthchecks (which call 127.0.0.1 inside the container); --hostname 0.0.0.0 listens on every container interface.
EXPOSE 3001 3002
CMD ["sh", "-c", "case \"$LIWA_APP\" in admin) port=3002 ;; *) port=3001 ;; esac; exec node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port \"$port\""]
