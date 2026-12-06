#!/bin/sh
# Restore rehearsal (T-046, 16-DEPLOYMENT §7): restores a dump into an ISOLATED PostgreSQL container on its own
# network (no route to providers, no worker, no outbox), applies the release's migrations, and runs the read-only
# reconciliation report. Exit 0 only when every money/stock/stamp invariant holds.
#   LIWA_IMAGE=liwa-backend:<sha> infrastructure/scripts/restore-rehearsal.sh infrastructure/backups/liwa-....dump
# KEEP=1 leaves the isolated environment running for manual inspection (API in EXTERNAL_EFFECTS_ENABLED=false mode).
set -eu
dump=${1:?usage: restore-rehearsal.sh <dump-file>}
[ -f "$dump" ] || { echo "no such dump: $dump" >&2; exit 1; }
image=${LIWA_IMAGE:?set LIWA_IMAGE=liwa-backend:<sha>}
pg_image=${PG_IMAGE:-postgis/postgis:17-3.5-alpine}
id=$(date -u +%Y%m%d%H%M%S)
net="liwa-restore-$id"
db="liwa-restore-db-$id"
pw=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')
url="postgres://liwa_owner:$pw@$db:5432/liwa"
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }

cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    docker rm -f "$db" "liwa-restore-api-$id" > /dev/null 2>&1 || true
    docker network rm "$net" > /dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

log "isolated network $net (internal: no egress)"
# Docker's default address pools can be exhausted on busy hosts; fall back to an explicit subnet (override RESTORE_SUBNET).
docker network create --internal "$net" > /dev/null 2>&1   || docker network create --internal --subnet "${RESTORE_SUBNET:-10.254.254.0/24}" "$net" > /dev/null
docker run -d --name "$db" --network "$net" -e POSTGRES_USER=liwa_owner -e POSTGRES_PASSWORD="$pw" -e POSTGRES_DB=liwa "$pg_image" > /dev/null
i=0; until docker exec "$db" pg_isready -U liwa_owner -d liwa > /dev/null 2>&1; do i=$((i+1)); [ $i -lt 60 ] || { log "postgres did not start"; exit 1; }; sleep 1; done
sleep 2

log "restoring $(basename "$dump")"
docker exec -i "$db" pg_restore -U liwa_owner -d liwa --no-owner --no-privileges --exit-on-error < "$dump"

log "applying this release's migrations (must be a no-op or forward-only)"
docker run --rm --network "$net" -e DATABASE_URL="$url" "$image" node dist/scripts/migrate.js

log "reconciliation (read-only)"
set +e
docker run --rm --network "$net" -e DATABASE_URL="$url" "$image" node dist/scripts/reconcile-check.js
status=$?
set -e

if [ "${KEEP:-0}" = "1" ]; then
  log "KEEP=1: starting API with EXTERNAL_EFFECTS_ENABLED=false on $net (no outbox, no jobs, no new charges)"
  docker run -d --name "liwa-restore-api-$id" --network "$net" -e DATABASE_URL="$url" -e APP_ENV=demo -e NODE_ENV=development \
    -e TOKEN_PEPPER="$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')" -e DATA_ENCRYPTION_KEY="${RESTORE_DATA_ENCRYPTION_KEY:?the source environment key is needed to read encrypted columns}" \
    -e PAYMENT_SIMULATOR_WEBHOOK_SECRET="$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')" -e EXTERNAL_EFFECTS_ENABLED=false \
    -e RUN_OUTBOX_IN_API=false -e RUN_JOBS_IN_API=false "$image" > /dev/null
  log "inspect with: docker exec -it $db psql -U liwa_owner -d liwa ; tear down: docker rm -f $db liwa-restore-api-$id && docker network rm $net"
fi

if [ $status -eq 0 ]; then log "REHEARSAL PASSED: restored data reconciles; external effects may resume after operator review"; else log "REHEARSAL FAILED (exit $status): do not resume external effects"; fi
exit $status
