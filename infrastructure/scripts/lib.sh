#!/bin/sh
# Shared helpers for the Liwa operations scripts. POSIX sh; needs docker + docker compose v2.
set -eu

# `pwd -W` gives a Windows path under Git Bash (docker on Windows cannot resolve /c/...); plain pwd elsewhere.
ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && (pwd -W 2>/dev/null || pwd))
COMPOSE_FILE=${COMPOSE_FILE:-$ROOT_DIR/infrastructure/compose/docker-compose.staging.yml}
ENV_FILE=${ENV_FILE:-$ROOT_DIR/infrastructure/compose/staging.env}
BACKUP_DIR=${BACKUP_DIR:-$ROOT_DIR/infrastructure/backups}

# The web apps, in start order. The edge proxy routes /business and /admin to the two basePath apps, the rest to customer.
# shellcheck disable=SC2034 # used by the scripts that source this file
WEB_APPS="customer business admin"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# Reads KEY from the env file without exporting the whole file into this shell. The last assignment wins, as in compose.
# A CR (file saved on Windows), surrounding quotes and an inline " # comment" after an unquoted value are dropped, so the
# value matches what compose gives the containers.
env_value() {
  [ -f "$ENV_FILE" ] || die "missing $ENV_FILE (copy staging.env.example and fill in secrets)"
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d '\r' \
    | sed -e 's/^"\(.*\)"[[:space:]]*$/\1/' -e t -e "s/^'\(.*\)'[[:space:]]*\$/\1/" -e t -e 's/[[:space:]][[:space:]]*#.*$//'
}

# Image requested for a web app in this release (LIWA_<APP>_IMAGE), or nothing: then the app is left as it is.
web_image() {
  case "$1" in
    customer) printf '%s' "${LIWA_CUSTOMER_IMAGE:-}" ;;
    business) printf '%s' "${LIWA_BUSINESS_IMAGE:-}" ;;
    admin) printf '%s' "${LIWA_ADMIN_IMAGE:-}" ;;
    *) die "unknown web app: $1" ;;
  esac
}

# How to build a web app's image (shown when the image is missing).
web_build_hint() {
  case "$1" in
    customer) printf 'docker build -f infrastructure/docker/customer.Dockerfile -t %s .' "$2" ;;
    *) printf 'docker build -f infrastructure/docker/web.Dockerfile --build-arg APP=%s -t %s .' "$1" "$2" ;;
  esac
}

# COMPOSE_OVERRIDE (optional): one extra compose file layered on top, e.g. docker-compose.behind-proxy.yml.
compose() {
  if [ -n "${COMPOSE_OVERRIDE:-}" ]; then
    set -- -f "$COMPOSE_OVERRIDE" "$@"
  fi
  POSTGRES_PASSWORD=$(env_value POSTGRES_PASSWORD) LIWA_APP_DB_PASSWORD=$(env_value LIWA_APP_DB_PASSWORD) \
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}
