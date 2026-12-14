#!/bin/sh
# Shared helpers for the Liwa operations scripts. POSIX sh; needs docker + docker compose v2.
set -eu

# `pwd -W` gives a Windows path under Git Bash (docker on Windows cannot resolve /c/...); plain pwd elsewhere.
ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && (pwd -W 2>/dev/null || pwd))
COMPOSE_FILE=${COMPOSE_FILE:-$ROOT_DIR/infrastructure/compose/docker-compose.staging.yml}
ENV_FILE=${ENV_FILE:-$ROOT_DIR/infrastructure/compose/staging.env}
BACKUP_DIR=${BACKUP_DIR:-$ROOT_DIR/infrastructure/backups}

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# Reads KEY from the env file without exporting the whole file into this shell.
env_value() {
  [ -f "$ENV_FILE" ] || die "missing $ENV_FILE (copy staging.env.example and fill in secrets)"
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1
}

# COMPOSE_OVERRIDE (optional): one extra compose file layered on top, e.g. docker-compose.behind-proxy.yml.
compose() {
  if [ -n "${COMPOSE_OVERRIDE:-}" ]; then
    set -- -f "$COMPOSE_OVERRIDE" "$@"
  fi
  POSTGRES_PASSWORD=$(env_value POSTGRES_PASSWORD) LIWA_APP_DB_PASSWORD=$(env_value LIWA_APP_DB_PASSWORD) \
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}
