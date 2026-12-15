# Liwa infrastructure (BE-037)

Staging/demo runs on one host with Docker Compose. One backend image (`backend/Dockerfile`) is promoted between
environments; configuration differs, the artifact does not. Reference: `docs/.../16-DEPLOYMENT`.

| Path | Purpose |
| --- | --- |
| `compose/docker-compose.staging.yml` | postgres (private) · `migrate` one-shot job · `api` · `worker` · web apps `customer`, `business`, `admin` · `proxy` (Caddy, the only published ports) |
| `compose/docker-compose.behind-proxy.yml` | override when another proxy terminates TLS: Liwa's edge serves plain HTTP on loopback + `LIWA_EDGE_BIND_IP` |
| `compose/staging.env.example` | every setting with a description; copy to `staging.env` (git-ignored) and generate real secrets |
| `caddy/Caddyfile` | TLS edge, one origin: `/v1/*` + `/health/*` → API, `/business` + `/business/*` → business app, `/admin` + `/admin/*` → admin app, the rest → customer app; `/internal/*` is 404; a 503 notice when an app is down; edge logs (access log and Caddy's own log) never hold cookies, credentials, Next router headers or one-time tokens (invitation, unsubscribe, checkout QR, receipt claim, signed media), whether in the path, a Referer or a redirect Location; CI checks this |
| `docker/customer.Dockerfile` | visitor app image (port 3000) |
| `docker/web.Dockerfile` | merchant or region-admin app image: `--build-arg APP=business` (port 3001, basePath `/business`) or `APP=admin` (3002, `/admin`) |
| `postgres/init/01-app-role.sh` | creates the limited `liwa_app` role (no DDL, no TRUNCATE; migration 0400 removes audit UPDATE/DELETE) |
| `scripts/release.sh` | pre-flight (images, `PUBLIC_APP_BASE_URL`, Caddyfile) → backup → migrate once → start api/worker, the given web apps, proxy + `caddy reload` → wait for health → edge checks → record every image tag |
| `scripts/backup.sh` | `pg_dump` custom format + readability check + media archive + sha256 (+ optional `age` encryption) |
| `scripts/restore-rehearsal.sh` | restore into an isolated, no-egress network → migrate → read-only reconciliation (exit 0 = invariants hold) |

The scripts are POSIX `sh` and need `docker compose` v2. On Windows run them from Git Bash with `MSYS_NO_PATHCONV=1`.

## First deploy

```sh
sha=$(git rev-parse --short HEAD)
# Build one image at a time (the host may be shared); about 0.7 GB per web image.
docker build -f backend/Dockerfile -t liwa-backend:$sha .
docker build -f infrastructure/docker/customer.Dockerfile -t liwa-customer:$sha .
docker build -f infrastructure/docker/web.Dockerfile --build-arg APP=business -t liwa-business:$sha .
docker build -f infrastructure/docker/web.Dockerfile --build-arg APP=admin -t liwa-admin:$sha .
cp infrastructure/compose/staging.env.example infrastructure/compose/staging.env   # replace every <generate: ...>
LIWA_IMAGE=liwa-backend:$sha LIWA_CUSTOMER_IMAGE=liwa-customer:$sha \
  LIWA_BUSINESS_IMAGE=liwa-business:$sha LIWA_ADMIN_IMAGE=liwa-admin:$sha \
  LIWA_PUBLIC_ORIGIN=https://<public host> infrastructure/scripts/release.sh
# demo only (refused in staging/production): synthetic fixtures
docker compose -f infrastructure/compose/docker-compose.staging.yml --env-file infrastructure/compose/staging.env \
  run --rm migrate node dist/scripts/demo-seed.js
```

Behind a front proxy that terminates TLS, add `COMPOSE_OVERRIDE=infrastructure/compose/docker-compose.behind-proxy.yml`.
Each web image variable is optional: an app whose variable is not set is left exactly as it is. `LIWA_PUBLIC_ORIGIN`
is optional too; when given, the release stops unless `PUBLIC_APP_BASE_URL` equals it.

The API and worker connect as `liwa_app`; only the `migrate` job (and operators) use the owner role.

### One origin, three apps

Visitors open `/`, merchants `/business`, region staff `/admin`, all on the same host and with one sign-in (the
session cookie has `Path=/`). The business and admin apps use a Next `basePath`, so their pages and assets live under
their prefix; the edge never uses a `/business*` prefix match, which would take the visitor store pages
`/businesses/<id>` away from the customer app. `release.sh` checks that on every release.

`PUBLIC_APP_BASE_URL` must be the exact origin visitors open (`https://<public host>`): every checkout QR, receipt
claim and unsubscribe link is built from it. `release.sh` refuses a missing, non-https, placeholder or path value,
checks that the running API uses it, and warns when the host cannot reach it.

* Redeploy one web app: `release.sh` with `LIWA_IMAGE=<current backend tag>` and only that app's image variable, or by
  hand `docker compose ... up -d --no-deps --force-recreate business`.
* After editing the Caddyfile on a running host (the directory is mounted, so the file is seen at once):
  `docker compose ... exec -T proxy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`. An invalid
  file is rejected and the running config stays.
* A stopped web app gives a short "Liwa is restarting this page" notice (503); the other apps keep working.

## Release and rollback

1. `release.sh` takes a pre-migration backup when a database is running, then runs the release's migrations **once**.
2. API/worker restart on the new image, then each web app whose image is given; the proxy reloads the Caddyfile. The
   script waits for `/health/ready` (database reachable **and** every migration bundled in the image applied) and for
   each started web app's healthcheck, then checks through the proxy that `/internal/metrics` answers 404, that the dev
   OTP inbox is not public on staging/production, that `/` and `/businesses/<id>` come from the customer app and that
   `/business` and `/admin` come from their own apps (each page must reference that app's own asset prefix).
3. Each successful release appends one line to `infrastructure/backups/releases.log`: commit, backend image, the
   image every web app is running, what was updated, the QR origin and the migration set.
4. **Rollback** = run `release.sh` with the previous line's tags. Migrations are forward-only and additive
   (expand/contract), so the previous image keeps working on the newer schema within one release window.
5. Restoring the pre-release backup is the last resort. Follow the restore procedure below; never restore straight
   over production data.

## Backups and restore

* `backup.sh [label]` — run daily (cron) and before every migration. Dumps are verified readable with
  `pg_restore --list`. `BACKUP_RETENTION_DAYS` (default 14) is a placeholder until D-010/D-011. Copy dumps off the host;
  set `BACKUP_AGE_RECIPIENT` to encrypt them.
* `restore-rehearsal.sh <dump>` — restores into a fresh PostGIS container on an `--internal` Docker network (no route to
  providers), applies this release's migrations, and runs `dist/scripts/reconcile-check.js`. `KEEP=1` leaves it running
  with an API in `EXTERNAL_EFFECTS_ENABLED=false` mode (needs `RESTORE_DATA_ENCRYPTION_KEY` from the source environment).
  Set `RESTORE_SUBNET` if Docker's default address pools are exhausted.

### Restoring for real

1. Stop `api` and `worker`. Restore into a new database or volume, never over the only copy.
2. Start the API and worker with `EXTERNAL_EFFECTS_ENABLED=false`. No outbox dispatch, no jobs, and no new provider
   charges or refunds. Reads and provider status lookups still work.
3. Run `node dist/scripts/reconcile-check.js`. Invariants (money composition, payment allocation, refunds within total,
   one applied attempt per paid checkout, no duplicate purchase stamps, inventory bounds and holds) must be 0.
4. Review the attention items: pending/dead-letter outbox, unresolved provider attempts, open reconciliation cases and
   refunds in flight. Check provider truth for the payments window lost since the backup.
5. Only then set `EXTERNAL_EFFECTS_ENABLED=true`. Data erased after the backup was taken (privacy deletions) must be
   erased again: re-run deletion for those users from the privacy request records.

## Observability

* Logs: `LOG_FORMAT=json` writes one redacted JSON object per line to stdout (`requestId`, route **template**, status,
  duration, user id). OTP codes, tokens, cookies, CSRF values, QR secrets, phone numbers and emails are masked. The
  edge (`docker compose ... logs proxy`) logs full request URIs and headers, minus those secrets (see `caddy/Caddyfile`).
* Metrics: set `METRICS_TOKEN` and scrape `GET http://api:4000/internal/metrics` with `Authorization: Bearer <token>`
  from the private network. It covers HTTP rate/latency/errors by route template, job runs and last success, outbox
  pending/oldest age/dead letter, unresolved provider payments, open reconciliation cases, stuck refunds, and open or
  failing privacy requests.
* Suggested alerts: readiness failing; 5xx rate; `liwa_outbox_oldest_pending_age_seconds > 300`;
  `liwa_outbox_dead_letter > 0`; `liwa_payment_attempts_unresolved > 0` for 15 min; `liwa_refunds_stuck > 0`;
  `liwa_privacy_requests_failing > 0`; no `liwa_job_last_success_timestamp_seconds` progress for 2× the job interval.
