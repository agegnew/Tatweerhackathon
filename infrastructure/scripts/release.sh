#!/bin/sh
# Release to staging/demo (16-DEPLOYMENT §5):
#   1. pre-flight: every requested image exists, PUBLIC_APP_BASE_URL is a usable public origin, the Caddyfile is valid
#   2. back up the database   3. run migrations ONCE (migrate service)
#   4. start API/worker, the web apps whose image is given, and the proxy (+ Caddy reload)   5. wait for health
#   6. verify demo/dev routes per APP_ENV, the QR origin the API really uses, and the edge routing of each web app
#   7. record the commit, every running image tag and the migration set in infrastructure/backups/releases.log
#
#   LIWA_IMAGE=liwa-backend:<sha> [LIWA_CUSTOMER_IMAGE=liwa-customer:<sha>] [LIWA_BUSINESS_IMAGE=liwa-business:<sha>] \
#     [LIWA_ADMIN_IMAGE=liwa-admin:<sha>] [LIWA_PUBLIC_ORIGIN=https://<public host>] infrastructure/scripts/release.sh
#
# A web app whose image variable is not set is left exactly as it is (not restarted, not removed).
# LIWA_PUBLIC_ORIGIN (optional) is the origin visitors really open; the release stops if PUBLIC_APP_BASE_URL differs.
# Rollback: re-run with the previous tags from releases.log while the schema is still compatible (expand/contract
# window); restoring the pre-release backup is the last resort and requires the restore rehearsal steps first.
. "$(dirname -- "$0")/lib.sh"

: "${LIWA_IMAGE:?set LIWA_IMAGE=liwa-backend:<git-sha>}"
export LIWA_IMAGE LIWA_CUSTOMER_IMAGE LIWA_BUSINESS_IMAGE LIWA_ADMIN_IMAGE
commit=$(git -C "$ROOT_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)
mkdir -p "$BACKUP_DIR"
record="$BACKUP_DIR/releases.log"
migrations=$(ls "$ROOT_DIR/backend/migrations" | tr '\n' ' ')
log "release: commit=$commit image=$LIWA_IMAGE customer=${LIWA_CUSTOMER_IMAGE:-unchanged}" \
  "business=${LIWA_BUSINESS_IMAGE:-unchanged} admin=${LIWA_ADMIN_IMAGE:-unchanged}"

# ---- 1. pre-flight: nothing is touched until every check passes, so a typo never leaves a half-released stack.
docker image inspect "$LIWA_IMAGE" > /dev/null 2>&1 || die "image $LIWA_IMAGE not found (build: docker build -f backend/Dockerfile -t $LIWA_IMAGE .)"
for app in $WEB_APPS; do
  image=$(web_image "$app")
  [ -n "$image" ] || continue
  docker image inspect "$image" > /dev/null 2>&1 || die "image $image not found (build: $(web_build_hint "$app" "$image"))"
done

app_env=$(env_value APP_ENV)
site=$(env_value LIWA_SITE_ADDRESS)

# B7: every checkout QR (/pay#...), receipt claim (/claim#...) and unsubscribe link is built from PUBLIC_APP_BASE_URL.
# Unset, the API falls back to http://localhost:3000 and a scanned QR opens nothing; a wrong host sends visitors away.
public_origin=$(env_value PUBLIC_APP_BASE_URL | sed 's:/*$::')
[ -n "$public_origin" ] || die "PUBLIC_APP_BASE_URL is not set in $ENV_FILE: QR and claim links would open http://localhost:3000"
printf '%s\n' "$public_origin" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$' \
  || die "PUBLIC_APP_BASE_URL=$public_origin must be a bare origin (scheme://host[:port], no path): /pay and /claim are served at the root"
public_host=${public_origin#*://}
public_host=${public_host%%:*}
case "$app_env" in
  demo | staging | production)
    case "$public_origin" in
      https://*) ;;
      *) die "PUBLIC_APP_BASE_URL must use https on APP_ENV=$app_env (got $public_origin)" ;;
    esac
    case "$public_host" in
      localhost | *.localhost | 127.* | example.* | *.example.* | *.invalid | *.test)
        die "PUBLIC_APP_BASE_URL=$public_origin is a placeholder or local host: set the public URL of this deployment" ;;
    esac
    ;;
esac
if [ -n "${LIWA_PUBLIC_ORIGIN:-}" ] && [ "$(printf '%s' "$LIWA_PUBLIC_ORIGIN" | sed 's:/*$::')" != "$public_origin" ]; then
  die "PUBLIC_APP_BASE_URL=$public_origin, but this release expects LIWA_PUBLIC_ORIGIN=$LIWA_PUBLIC_ORIGIN"
fi
# With a hostname site address (TLS edge) the certificate is issued for that host: the QR origin must be one of them.
case "$site" in
  '' | :*) ;;
  *)
    site_match=""
    for address in $(printf '%s' "$site" | tr ',' ' '); do
      h=${address#*://}
      h=${h%%/*}
      h=${h%%:*}
      if [ "$h" = "$public_host" ]; then site_match=1; fi
    done
    [ -n "$site_match" ] || die "PUBLIC_APP_BASE_URL host $public_host is not served by this edge (LIWA_SITE_ADDRESS=$site)"
    ;;
esac
log "QR and claim links will open $public_origin"

# The edge config is checked with the proxy image itself (env from staging.env), before any container changes.
compose run --rm --no-deps -T proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > /dev/null 2>&1 \
  || die "infrastructure/caddy/Caddyfile is invalid (see: docker compose ... run --rm --no-deps proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile)"

# ---- 2-3. backup, then migrations exactly once
if compose ps --status running postgres 2> /dev/null | grep -q postgres; then
  log "pre-migration backup"
  "$(dirname -- "$0")/backup.sh" "pre-$commit" > /dev/null
else
  log "no running database yet (first deploy): skipping backup"
fi

log "database + migrations (one-shot job)"
compose up -d postgres
compose run --rm migrate

# ---- 4. services
log "starting api, worker"
compose up -d --no-deps --force-recreate api worker
updated="api worker"

# Web apps are optional and independent: each one is (re)started only when its image is given.
started_web=""
for app in $WEB_APPS; do
  image=$(web_image "$app")
  [ -n "$image" ] || continue
  log "starting $app app ($image)"
  compose up -d --no-deps --force-recreate "$app"
  started_web="$started_web $app"
done
updated="$updated$started_web"

compose up -d proxy
# The Caddyfile directory is mounted: apply its current content without downtime. A proxy that was just recreated may
# need a moment before its admin endpoint answers, so retry briefly; an invalid file is rejected and the old config stays.
k=0
until reload_out=$(compose exec -T proxy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1); do
  k=$((k+1))
  [ $k -lt 10 ] || die "the proxy did not accept infrastructure/caddy/Caddyfile; the previous edge config is still running: $reload_out"
  sleep 2
done
log "edge config applied (caddy reload)"

# ---- 5. health. Waits until a service's container healthcheck reports healthy (3 s steps, $2 tries).
wait_healthy() {
  i=0
  until [ "$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q "$1")" 2> /dev/null)" = "healthy" ]; do
    i=$((i+1))
    [ $i -lt "$2" ] || die "$1 did not become healthy; redeploy the previous image tag to roll back (releases.log)"
    sleep 3
  done
  log "$1 healthy"
}
wait_healthy api 40
for app in $started_web; do wait_healthy "$app" 30; done

# B7, at runtime: the origin the running API really builds QR links from (its env, not only the file).
api_origin=$(compose exec -T api node -e 'process.stdout.write((process.env.PUBLIC_APP_BASE_URL || "").replace(/\/+$/, ""))' 2> /dev/null || true)
[ "$api_origin" = "$public_origin" ] \
  || die "the running API builds QR links from '${api_origin:-http://localhost:3000, PUBLIC_APP_BASE_URL unset}', expected $public_origin"
if [ "$app_env" != "local" ]; then
  public_ready=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$public_origin/health/ready" || true)
  if [ "$public_ready" = "200" ]; then
    log "public origin $public_origin answers /health/ready: scanned QR codes reach this deployment"
  else
    log "WARNING: $public_origin/health/ready answered $public_ready from this host. Scan a checkout QR with a phone before the demo."
  fi
fi

# ---- 6. edge checks, through this host's own proxy port.
port=$(env_value LIWA_HTTP_PORT)
port=${port:-80}
https_port=$(env_value LIWA_HTTPS_PORT)
https_port=${https_port:-443}
# Plain-HTTP edge (LIWA_SITE_ADDRESS=:80, behind a front proxy): 127.0.0.1. Hostname edge: send the site's host name to
# 127.0.0.1 (--resolve), so the request matches the site; -k because only the routing is checked here, not the cert.
resolve=""
case "$site" in
  :*) edge="http://127.0.0.1:$port" ;;
  *)
    first=$(printf '%s' "$site" | tr ',' ' ' | awk '{print $1}')
    edge_host=${first#*://}
    edge_host=${edge_host%%/*}
    edge_host=${edge_host%%:*}
    case "$first" in
      http://*) edge="http://$edge_host:$port"; resolve="$edge_host:$port:127.0.0.1" ;;
      *) edge="https://$edge_host:$https_port"; resolve="$edge_host:$https_port:127.0.0.1" ;;
    esac
    ;;
esac
edge_curl() {
  if [ -n "$resolve" ]; then curl -sk --max-time 10 --resolve "$resolve" "$@"; else curl -s --max-time 10 "$@"; fi
}
# GET through the edge, retrying for up to 20 s while nothing answers (000) or the upstream is still starting (502/503
# from the edge's error page). Sets $code and $body.
fetch() {
  j=0
  while :; do
    out=$(edge_curl -w '\n%{http_code}' "$edge$1" || true)
    code=$(printf '%s\n' "$out" | tail -n 1)
    case "$code" in 000 | 502 | 503) ;; *) break ;; esac
    [ $j -ge 20 ] && break
    j=$((j+1))
    sleep 1
  done
  body=$(printf '%s\n' "$out" | sed '$d')
}

fetch "/v1/dev/otp-inbox/latest?destination=nobody@example.invalid"
inbox=$code
fetch /internal/metrics
metrics=$code
fetch /health/ready
ready=$code
log "public checks: health/ready=$ready dev-otp-inbox=$inbox internal/metrics=$metrics (APP_ENV=$app_env)"
[ "$metrics" = "404" ] || die "/internal/metrics answered $metrics through the proxy (expected 404)"
[ "$ready" = "200" ] || die "/health/ready answered $ready through the proxy: /v1 and /health do not reach the API"
if [ "$app_env" = "production" ] || [ "$app_env" = "staging" ]; then [ "$inbox" = "404" ] || die "demo route exposed on $app_env"; fi

# Each page must come from the right Next app: its HTML references that app's own asset prefix.
#   $1 path   $2 asset prefix that must appear   $3 asset prefix that must NOT appear (or "")
#   $4 "redirect-ok": a redirect (3xx) also counts as an answer (the bare app roots may send visitors to sign-in)
route_check() {
  fetch "$1"
  case "$code" in
    200) ;;
    301 | 302 | 303 | 307 | 308)
      if [ "${4:-}" = "redirect-ok" ]; then
        log "edge route $1 ok ($code)"
        return 0
      fi
      die "edge route $1 answered $code (expected 200)"
      ;;
    *) die "edge route $1 answered $code (expected 200)" ;;
  esac
  printf '%s' "$body" | grep -qF "$2" || die "edge route $1 is not served by the expected app (no $2 in the page)"
  if [ -n "$3" ] && printf '%s' "$body" | grep -qF "$3"; then die "edge route $1 is served by the wrong app ($3 found)"; fi
  log "edge route $1 ok"
}
running() { [ -n "$(compose ps -q --status running "$1" 2> /dev/null)" ]; }
if running customer; then
  route_check / '"/_next/static/' '/business/_next/'
  # Must stay on the customer app: a too-broad /business* matcher would swallow the visitor store pages.
  route_check /businesses/00000000-0000-4000-8000-000000000100 '"/_next/static/' '/business/_next/'
fi
if running business; then
  route_check /business/sign-in '/business/_next/static/' ''
  route_check /business '/business/_next/static/' '' redirect-ok
fi
if running admin; then
  route_check /admin/sign-in '/admin/_next/static/' ''
  route_check /admin '/admin/_next/static/' '' redirect-ok
fi

# ---- 7. record: every running image, so a rollback can re-run release.sh with one line's tags.
running_image() {
  id=$(compose ps -q --status running "$1" 2> /dev/null || true)
  if [ -n "$id" ]; then docker inspect -f '{{.Config.Image}}' "$id"; else printf 'none'; fi
}
printf '%s commit=%s image=%s customer=%s business=%s admin=%s updated=[%s] public=%s migrations=[%s]\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$commit" "$LIWA_IMAGE" "$(running_image customer)" "$(running_image business)" \
  "$(running_image admin)" "$updated" "$public_origin" "$migrations" >> "$record"
log "release recorded in $record"
