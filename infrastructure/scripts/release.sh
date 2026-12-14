#!/bin/sh
# Release to staging/demo (16-DEPLOYMENT §5):
#   1. record commit, image and migration set   2. back up the database   3. run migrations ONCE (migrate service)
#   4. start API/worker/proxy with the new image  5. wait for /health/ready  6. verify demo/dev routes per APP_ENV
#   LIWA_IMAGE=liwa-backend:<sha> infrastructure/scripts/release.sh
# Rollback: re-run with the previous LIWA_IMAGE while its schema is still compatible (expand/contract window);
# restoring the pre-release backup is the last resort and requires the restore rehearsal steps first.
. "$(dirname -- "$0")/lib.sh"

: "${LIWA_IMAGE:?set LIWA_IMAGE=liwa-backend:<git-sha>}"
export LIWA_IMAGE
commit=$(git -C "$ROOT_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)
mkdir -p "$BACKUP_DIR"
record="$BACKUP_DIR/releases.log"
migrations=$(ls "$ROOT_DIR/backend/migrations" | tr '\n' ' ')
log "release: image=$LIWA_IMAGE commit=$commit"

docker image inspect "$LIWA_IMAGE" > /dev/null 2>&1 || die "image $LIWA_IMAGE not found (build: docker build -f backend/Dockerfile -t $LIWA_IMAGE .)"

if compose ps --status running postgres 2> /dev/null | grep -q postgres; then
  log "pre-migration backup"
  "$(dirname -- "$0")/backup.sh" "pre-$commit" > /dev/null
else
  log "no running database yet (first deploy): skipping backup"
fi

log "database + migrations (one-shot job)"
compose up -d postgres
compose run --rm migrate

log "starting api, worker, proxy"
compose up -d --no-deps --force-recreate api worker
# Customer web app (optional until the frontend ships): LIWA_CUSTOMER_IMAGE=liwa-customer:<git-sha>
if [ -n "${LIWA_CUSTOMER_IMAGE:-}" ]; then
  export LIWA_CUSTOMER_IMAGE
  docker image inspect "$LIWA_CUSTOMER_IMAGE" > /dev/null 2>&1 || die "image $LIWA_CUSTOMER_IMAGE not found (build: docker build -f infrastructure/docker/customer.Dockerfile -t $LIWA_CUSTOMER_IMAGE .)"
  log "starting customer app ($LIWA_CUSTOMER_IMAGE)"
  compose up -d --no-deps --force-recreate customer
fi
compose up -d proxy

i=0
until [ "$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q api)")" = "healthy" ]; do
  i=$((i+1)); [ $i -lt 40 ] || die "api did not become ready; previous image can be redeployed with LIWA_IMAGE=<previous>"
  sleep 3
done
log "api ready"

port=$(env_value LIWA_HTTP_PORT); port=${port:-80}
app_env=$(env_value APP_ENV)
# HTTP status through the proxy. It may have just been recreated, so retry for up to 20 s while nothing answers (000).
probe() {
  j=0
  while :; do
    code=$(curl -s -o /dev/null -w '%{http_code}' "$1" || true)
    if [ "$code" != "000" ] || [ $j -ge 20 ]; then break; fi
    j=$((j+1)); sleep 1
  done
  printf '%s' "$code"
}
inbox=$(probe "http://127.0.0.1:$port/v1/dev/otp-inbox/latest?destination=nobody@example.invalid")
metrics=$(probe "http://127.0.0.1:$port/internal/metrics")
log "public checks: dev-otp-inbox=$inbox internal/metrics=$metrics (APP_ENV=$app_env)"
[ "$metrics" = "404" ] || die "/internal/metrics is reachable through the proxy"
if [ "$app_env" = "production" ] || [ "$app_env" = "staging" ]; then [ "$inbox" = "404" ] || die "demo route exposed on $app_env"; fi

printf '%s commit=%s image=%s migrations=[%s]\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$commit" "$LIWA_IMAGE" "$migrations" >> "$record"
log "release recorded in $record"
