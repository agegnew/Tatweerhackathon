# 16 — Environments, deployment and operations

**Status:** DESIGN-BASELINE. **Owner:** Agegnew. **Frontend build owner:** Nati. **Implementation:** TODO.

This ZIP contains specifications, not a runnable application. Commands below define scripts and service names the repository bootstrap must provide. They are not evidence that containers, migrations, domains or CI already exist. The planned repository layout is in [repository structure](10-REPOSITORY-STRUCTURE.md).

## 1. Environment separation

| Environment | Data | Payment/OTP behavior | Permitted audience |
|---|---|---|---|
| Local | Synthetic, disposable | Simulator and local OTP inbox | Developers |
| CI | Fresh disposable fixtures | Deterministic test adapters | Automated checks |
| Staging/demo | Synthetic unless a separately approved pilot is configured | Explicit payment sandbox, demo wallet optional, visible demo label | Team/judges/invited testers |
| Production | Real operational data | Approved live providers; no simulator or demo minting | Approved pilot/public release |

Each environment has its own database, object-storage bucket/prefix, encryption/secrets and provider credentials. Never point a staging webhook at production data. The same release artifact should be promoted between environments with different configuration; do not manually edit business logic on the server.

A demonstration must show “Demo payment — no real money” wherever a simulated charge, wallet balance or payout appears. Server enforcement is mandatory even if the frontend label disappears. A cash sale recorded during a genuine approved merchant pilot is a real merchant-confirmed transaction, not a sandbox provider capture; tag the environment and evidence correctly.

## 2. Services and network layout

The initial deployment is Docker Compose with customer, business and admin Next.js applications; Nest API; optional worker using the same backend code; PostgreSQL/PostGIS; Redis; S3-compatible storage in local/demo deployments; and a TLS reverse proxy. A managed database/object store may replace local containers without changing feature contracts.

Only the reverse proxy exposes public application ports. Database, Redis, worker and administrative storage ports stay private. The proxy routes each app's same-origin API path to Nest and forwards authenticated WebSocket traffic. TLS is required for an external pilot. Production must explicitly configure proxy trust instead of accepting arbitrary forwarded IP headers.

Customer, business and admin hosts or path bases must be decided during bootstrap and recorded once. Cookies must be scoped to the intended hosts. Sharing a domain does not grant cross-application permissions; the backend checks the session's actual memberships on each call.

## 3. Configuration contract

The following is the proposed environment variable contract. Bootstrap may rename keys only by updating this document and the validated configuration schema together.

| Key/group | Purpose | Exposure/rule |
|---|---|---|
| `APP_ENV` | `local`, `test`, `staging`, `production` | Required; fail on unknown value |
| `PAYMENT_MODE` | `simulator`, `provider_sandbox`, `live` | Server only; production rejects simulator/sandbox |
| `WALLET_MODE` | `disabled`, `demo`, `provider` | Production rejects demo; provider needs D-003 clearance |
| `OTP_MODE` | `mock`, `provider` | Production rejects mock |
| `ALLOW_DEMO_TOOLS` | Permit seed/reset and synthetic event helpers | Must be false in production |
| `DATABASE_URL`, `REDIS_URL` | Private service connections | Server secret; TLS as required by hosting |
| `COOKIE_SECRETS`, `CSRF_SECRET` | Session signing/encryption and request protection | Secret; support planned rotation |
| `SITE_ORIGIN_ALLOWLIST`, `TRUST_PROXY_HOPS` | Trusted origins and proxy topology | Exact configured values; no wildcard credentialed CORS |
| `OBJECT_STORAGE_*` | Endpoint, bucket, access keys, region | Secret keys never enter frontend bundles |
| `MAPBOX_PUBLIC_TOKEN` | Public map client key | Publish only with provider restrictions; cost/terms D-010 |
| `MAPBOX_SERVER_TOKEN` | Server route/geocoding access if required | Server only |
| `PAYMENT_PROVIDER_API_KEY`, `PAYMENT_WEBHOOK_SECRET` | Selected provider integration | Environment-specific secrets |
| `EMAIL_PROVIDER_KEY`, `SMS_PROVIDER_KEY` | Transactional/consented communication | Server only; no real send in CI |
| `LOG_LEVEL`, `PORT`, job/hold limits | Operations and bounded behavior | Validated, with safe default limits |
| `NEXT_PUBLIC_*` approved subset | Public app origins, public map key, visible mode | Public by definition; never put credentials here |

`.env.example` contains placeholders and descriptions only. Sensitive values come from deployment secrets. Production startup validates mutually consistent settings: a live badge with a simulator backend, demo minting on a live database, missing webhook verification or unapproved real-wallet mode must fail closed.

Exact Node, pnpm, framework, database-extension and image versions are selected and pinned during BE-001/FE-001. Commit the package lock and image version/digest policy. Do not use floating `latest` tags for a reproducible demo. The documentation intentionally does not invent unverified patch numbers.

## 4. Planned development commands

These command names are the repository contract to implement. If package names change during bootstrap, update the scripts and this section together.

```bash
pnpm install --frozen-lockfile
docker compose up -d postgres redis minio
pnpm --filter @liwa/backend db:migrate
pnpm --filter @liwa/backend db:seed:demo
pnpm dev
```

Expected behavior:

- `pnpm dev` starts the three frontend apps and API with documented ports; the worker can run in-process locally or as a separate watched process.
- `db:migrate` applies explicit migrations once. It never enables automatic production schema synchronization.
- `db:seed:demo` inserts deterministic synthetic identities, storefronts, products and test scenarios; rerunning is safe in a demo environment.
- A separate `db:reset:demo` is destructive and requires an explicit environment guard and confirmation flag. It must refuse production regardless of the flag.
- `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:integration`, `pnpm test:e2e` and `pnpm contracts:check` provide the documented quality gates. Do not claim they exist until their bootstrap tasks are done.

## 5. CI and release sequence

For a pull request: validate formatting/types, lint module boundaries, validate OpenAPI and generated client drift, run affected domain/authorization/database integration tests, build changed applications and scan committed files for accidental secrets. Run the critical end-to-end paths when a checkout, payment, order, passport, reward or auth contract changes. Static text fixes do not require every performance test.

For a release:

1. Record commit, migration set, image versions and enabled feature flags.
2. Back up the current database and verify the backup job completed.
3. Apply backward-compatible migrations as a single controlled job, not independently from every API replica.
4. Deploy the API/worker and frontend release with the compatible contract version.
5. Check liveness/readiness, sign in with a designated test user, load public discovery and run a sandbox sale through receipt/passport.
6. Verify no demo endpoints or credentials are exposed on production configuration.
7. Observe payment errors, outbox lag and stock conflicts before widening access.

Use expand/migrate/contract for incompatible schema changes. Keep the previous application release compatible with the expanded schema until a rollback window closes. A destructive migration cannot be safely “undone” by redeploying an old container.

## 6. Health, logs and alerts

Planned `GET /health/live` answers whether the process is running. `GET /health/ready` checks required dependencies and returns a minimal ready/not-ready result. It must not expose credentials, connection strings, table contents or internal exception traces. Readiness can reject new traffic during migration while liveness remains healthy.

Structured logs carry request ID, safe actor/resource identifiers, environment, action and result. Redact OTPs, session cookies, authorization headers, QR/receipt secrets, payment credentials, complete addresses and message bodies. A correlation ID should connect cashier request, provider event, order completion and stamp processing without logging personal data.

Monitor: failed OTP bursts, authorization denials, inventory reservation conflicts, payment success/unknown/reconciliation counts, webhook signature failures, outbox age/retry/dead-letter counts, reward budget exhaustion, campaign oversell attempts, API latency/errors, worker health and backup age. Internal business metrics distinguish sandbox, merchant-confirmed and provider-verified records.

Proposed demo alert thresholds are outbox age over 60 seconds, unresolved payment over five minutes after the provider response window, repeated webhook failures and missing daily backup. Tune to the actual adapter; these are operator prompts, not grounds to automatically assume fraud or failed payment.

## 7. Backups and recovery

For staging with meaningful pilot data, take encrypted database backups at least daily and before migrations. If live financial/order records are enabled, select managed point-in-time recovery and retention through D-010/D-011. A backup file that has never been restored is unproven.

Initial planning targets: a demo environment can tolerate losing disposable seed activity; an approved live pilot should aim for recovery point no worse than 15 minutes and recovery time within four hours, subject to chosen hosting/cost. These are targets to validate, not guarantees. Object storage requires its own recovery/versioning strategy; a database backup does not recreate deleted media.

Restore rehearsal: isolate the environment; restore database and referenced media; run migrations matching the release; block outbound sends/live payments; verify order totals, stock movements, unique stamp history and reward records; then run a read-only reconciliation report. Never replay provider capture or resend all notifications merely because an outbox table was restored. Reconcile provider transaction IDs and consumer effects first.

## 8. Incident and reconciliation runbooks

### Unknown/duplicate payment

Stop collection for that checkout. Retrieve provider truth using its reference; compare merchant account, amount and currency. Preserve all events. If captured once, complete the permitted order path or refund through the approved flow. If duplicate capture occurred externally, open a support case and refund the extra charge; do not delete records to make totals look clean. Customer messaging should state what is known and the next status check.

### Late capture after expiry

Record capture in reconciliation state. Do not automatically fulfill against expired stock. The baseline recovery is refund/exception review using the original transaction reference; any manual alternate fulfillment requires an explicit customer agreement and available stock. No passport stamp is issued for an unfulfilled order.

### Outbox backlog

Keep committed orders/payments intact. Check worker connectivity, poison-event errors and consumer dedupe. Reprocess individual failed events after the cause is fixed. Never mass-delete the outbox to clear a dashboard. UI should show confirmed payment with pending passport processing when that is the truth.

### Inventory/campaign mismatch

Pause new affected sales; reconcile reservations, completed movements and campaign allocations. Release only genuinely expired holds. Do not reduce physical stock by counting a payment twice. If paid orders cannot be fulfilled, contact the customer through the permitted operational channel and use the refund/substitution policy.

### Credential or access incident

Revoke affected tokens/sessions, rotate the secret, pause the exposed action, retain safe evidence and review affected scopes. Restore normal access only after the boundary is fixed. Document any required notification decision using the approved operational/legal policy.

## 9. Release and rollback ownership

Agegnew owns infrastructure, migrations, backups and backend release. Nati owns frontend build compatibility, public-state labeling and UI smoke checks. Both approve an integrated demo milestone through INT-007. A production release additionally needs the resolved OPEN-LIVE provider, merchant, fulfillment, tax/returns and privacy decisions applicable to the enabled feature. Unfinished optional features remain behind server-enforced flags; hiding a button alone is insufficient.

## Root script aliases

The planned root `pnpm db:migrate` delegates to `pnpm --filter @liwa/backend db:migrate`; root `pnpm demo:seed` delegates to `pnpm --filter @liwa/backend db:seed:demo`. Root `pnpm test` delegates to the selected unit/component suites; `pnpm test:unit` is the explicit alias used in CI. These aliases must be implemented in BE-001/FE-001; this ZIP does not contain runnable package scripts.
