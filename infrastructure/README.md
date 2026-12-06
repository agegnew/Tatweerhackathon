# Liwa infrastructure (BE-037)

Staging/demo runs on one host with Docker Compose. One backend image (`backend/Dockerfile`) is promoted between
environments; configuration differs, the artifact does not. Reference: `docs/.../16-DEPLOYMENT`.

| Path | Purpose |
| --- | --- |
| `compose/docker-compose.staging.yml` | postgres (private) · `migrate` one-shot job · `api` · `worker` · `proxy` (Caddy, the only published ports) |
| `compose/staging.env.example` | every setting with a description; copy to `staging.env` (git-ignored) and generate real secrets |
| `caddy/Caddyfile` | TLS edge; `/v1/*` and `/health/*` to the API; `/internal/*` is 404; cookies/authorization stripped from edge logs |
| `postgres/init/01-app-role.sh` | creates the limited `liwa_app` role (no DDL, no TRUNCATE; migration 0400 removes audit UPDATE/DELETE) |
| `scripts/release.sh` | backup → migrate once → start api/worker/proxy → wait for readiness → edge checks → record release |
| `scripts/backup.sh` | `pg_dump` custom format + readability check + media archive + sha256 (+ optional `age` encryption) |
| `scripts/restore-rehearsal.sh` | restore into an isolated, no-egress network → migrate → read-only reconciliation (exit 0 = invariants hold) |

The scripts are POSIX `sh` and need `docker compose` v2. On Windows run them from Git Bash with `MSYS_NO_PATHCONV=1`.

## First deploy

```sh
docker build -f backend/Dockerfile -t liwa-backend:$(git rev-parse --short HEAD) .
cp infrastructure/compose/staging.env.example infrastructure/compose/staging.env   # replace every <generate: ...>
LIWA_IMAGE=liwa-backend:<sha> infrastructure/scripts/release.sh
# demo only (refused in staging/production): synthetic fixtures
docker compose -f infrastructure/compose/docker-compose.staging.yml --env-file infrastructure/compose/staging.env \
  run --rm migrate node dist/scripts/demo-seed.js
```

The API and worker connect as `liwa_app`; only the `migrate` job (and operators) use the owner role.

## Release and rollback

1. `release.sh` takes a pre-migration backup when a database is running, then runs the release's migrations **once**.
2. API/worker restart on the new image; the script waits for `/health/ready` (database reachable **and** every
   migration bundled in the image applied), then checks that `/internal/metrics` is not reachable through the proxy and
   that the dev OTP inbox is not public on staging/production.
3. **Rollback** = run `release.sh` with the previous `LIWA_IMAGE`. Migrations are forward-only and additive
   (expand/contract), so the previous image keeps working on the newer schema within one release window.
4. Restoring the pre-release backup is the last resort. Follow the restore procedure below; never restore straight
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
  duration, user id). OTP codes, tokens, cookies, CSRF values, QR secrets, phone numbers and emails are masked.
* Metrics: set `METRICS_TOKEN` and scrape `GET http://api:4000/internal/metrics` with `Authorization: Bearer <token>`
  from the private network. It covers HTTP rate/latency/errors by route template, job runs and last success, outbox
  pending/oldest age/dead letter, unresolved provider payments, open reconciliation cases, stuck refunds, and open or
  failing privacy requests.
* Suggested alerts: readiness failing; 5xx rate; `liwa_outbox_oldest_pending_age_seconds > 300`;
  `liwa_outbox_dead_letter > 0`; `liwa_payment_attempts_unresolved > 0` for 15 min; `liwa_refunds_stuck > 0`;
  `liwa_privacy_requests_failing > 0`; no `liwa_job_last_success_timestamp_seconds` progress for 2× the job interval.
