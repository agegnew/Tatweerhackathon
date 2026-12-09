# syntax=docker/dockerfile:1.7
# Liwa customer web app (Next.js, FE-001). Build context: the repository root.
#   docker build -f infrastructure/docker/customer.Dockerfile -t liwa-customer:$(git rev-parse --short HEAD) .
# Debian slim, not Alpine: Next.js, Turbopack and Tailwind ship prebuilt native binaries, and glibc is their main target.
ARG NODE_IMAGE=node:22.13.1-bookworm-slim

FROM ${NODE_IMAGE} AS base
WORKDIR /app
# Pinned pnpm via npm, as in backend/Dockerfile.
RUN npm install -g pnpm@10.29.3 --no-fund --no-audit
ENV NEXT_TELEMETRY_DISABLED=1

# ---- install + build (only the customer app and its workspace packages)
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY frontend/ frontend/
RUN pnpm install --frozen-lockfile --filter @liwa/customer...
# Next resolves rewrites at build time; inside compose the API is the `api` service.
ARG LIWA_API_ORIGIN=http://api:4000
ENV LIWA_API_ORIGIN=${LIWA_API_ORIGIN}
RUN pnpm --filter @liwa/customer build && test -f frontend/apps/customer/.next/BUILD_ID

# ---- runtime: non-root
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/frontend/apps/customer
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
