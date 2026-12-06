# Backend implementation guide (as built)

**Owner:** Agegnew. **Scope:** `backend/` (NestJS modular monolith). This file records how the code is actually
organized so every backend task (BE-xxx) follows the same conventions. The product/contract source of truth
remains `docs/Liwa-Documentation-v1.0/docs/` (business rules 04, architecture 09, database 11, API 12,
security 14, testing 15, backend tasks 20) and `docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml`.
Status, evidence, frontend notes and known gaps for M0–M3: [BACKEND-PROGRESS.md](BACKEND-PROGRESS.md).

## 1. Run it

```bash
docker compose up -d postgres          # PostGIS 17 on 127.0.0.1:5544 (dev credentials only)
pnpm install
cp .env.example backend/.env           # then set DATA_ENCRYPTION_KEY to 32 random bytes (base64)
pnpm db:migrate                        # explicit versioned SQL migrations (backend/migrations/*.sql)
pnpm dev                               # API on http://localhost:4000/v1, health on /health/live|ready
pnpm --filter @liwa/backend start:worker   # optional separate worker (outbox + jobs)
pnpm test                              # unit + integration (real PostgreSQL, one disposable DB per file)
pnpm --filter @liwa/backend exec jest tests/integration/auth.spec.ts   # a single file
pnpm --filter @liwa/backend typecheck && pnpm --filter @liwa/backend lint
pnpm api:op createCheckout             # compact OpenAPI view of an operation (also '#SchemaName' or '/path')
pnpm --filter @liwa/backend demo:reset    # synthetic demo world (guarded); then: pnpm --filter @liwa/backend smoke:demo
```

Pinned versions (BE-001): Node 22, pnpm 10.29, NestJS 11.2, TypeScript 5.9, TypeORM 0.3 (connection only),
pg 8, zod 4, Jest 30 + @swc/jest, PostGIS 17-3.5.

## 2. Layout

```
backend/
  migrations/NNNN_name.sql        explicit, append-only; applied by src/core/database/migrator.ts
  src/core/                       infrastructure only (never imports features/)
    config/      AppConfig (zod-validated env; production refuses dev adapters)
    database/    Db (explicit SQL unit of work), migrator, pg type parsers
    http/        DomainError/Errors, error filter, ZodPipe, pagination (ok/list/paginate), ETag, @Idempotent
    security/    sessions, CSRF, SecurityGuard, @RequireUser/@RequireActor/@RecentAuth/@SkipCsrf, CryptoService, RateLimiter
    messaging/   OutboxService (publish), ConsumerRegistry, OutboxDispatcher (drain), OutboxRunner
    jobs/        JobRegistry (periodic jobs under pg advisory locks)
    audit/       AuditService (append-only audit_events, joins the ambient transaction)
    integrations/ OtpProvider (dev inbox) and other provider ports
    health/      /health/live, /health/ready
  src/features/<feature>/         one NestJS module per feature (kebab-case folder)
  src/app.module.ts               imports every feature module
  tests/support/                  harness (createTestApp), TestClient, factories/
  tests/integration/*.spec.ts     integration specs; unit specs live next to code as *.spec.ts
```

## 3. Rules that every module follows

1. **Database access is explicit parameterized SQL through `Db`** (`query`, `maybeOne`, `one`, `exec`,
   `transaction`). Never interpolate request values into SQL. `db.transaction(fn)` joins an ambient
   transaction (AsyncLocalStorage), so a coordinator can call exported services of other features inside one
   transaction. Use `{ requiresNew: true }` only for independent work. `db.afterCommit(cb)` for best-effort hints.
   Lock rows with `SELECT ... FOR UPDATE` in a deterministic order (sort ids) when several rows are touched.
   `bigint` money columns arrive as JS numbers; `date` columns arrive as `'YYYY-MM-DD'` strings.
2. **Module boundaries:** a feature owns its tables. Another feature must use an exported service (synchronous
   command) or an outbox event (asynchronous). Do not write another feature's tables. Read-only projections
   for public discovery may query published rows directly; document it in the service.
3. **Controllers are thin.** Validate input with `z.strictObject` + `new ZodPipe(Schema)` (unknown fields are
   rejected). Return `ok(data)` or `list(items, nextCursor)`. Status codes follow OpenAPI exactly (201 for
   creates where the contract says 201, 202 for accepted async, etc.). DTOs are camelCase; SQL is snake_case.
4. **Errors:** throw `Errors.*` / `DomainError(status, CODE, message)` with the canonical codes from
   12-API-SPECIFICATION §4 (`VALIDATION_ERROR`, `PERMISSION_DENIED`, `NOT_FOUND`, `STOCK_CHANGED`,
   `QR_EXPIRED`, `VERSION_CONFLICT`, `INELIGIBLE`, `ZERO_TOTAL_USE_REDEMPTION`, …). The filter renders
   `{ error: { code, message, details?, requestId } }`. Throwing inside a transaction rolls it back.
5. **Authorization:** `@RequireUser()` / `@RequireActor()` (user or bound guest) / `@RecentAuth()` on the
   handler; then in the service call `AccessService.requireBusiness(actor, businessId, 'permission', { branchId })`
   or `requireRegion(actor, regionId, 'region.x')`. Non-members get **404**, members without the permission
   **403**. Permission names are exactly the OpenAPI `x-permission` values (catalog:
   `src/features/memberships/permissions.ts`). Always scope the resource query by `business_id` (never
   fetch globally and check afterwards). `requireOperational(access)` gates new sales/publication (BR-008).
6. **CSRF** is enforced globally for POST/PUT/PATCH/DELETE (header `X-CSRF-Token`). Only signed non-browser
   callbacks (payment webhooks) and signed-token endpoints use `@SkipCsrf()`.
7. **Idempotency:** operations marked `x-idempotency-required: true` use `@Idempotent('<operationId>')`
   (add `{ sensitive: true }` when the response contains a claim/QR secret). The record and the business
   effect commit in one transaction; a duplicate replays the stored response with `Idempotent-Replayed: true`.
   Exception: operations that call an external provider must not hold a transaction across the call — they
   use durable domain identities (e.g. a payment attempt row with a stable provider idempotency key).
8. **Optimistic concurrency:** versioned resources return `ETag: "<version>"` (`setEtag`) and updates require
   `If-Match` (`requireIfMatch`, `assertVersion` → 412 `VERSION_CONFLICT`). Increment `version` on change.
9. **Outbox events:** `outbox.publish({ type, aggregateType, aggregateId, aggregateVersion, payload })` inside
   the same transaction as the state change. Consumers implement `EventConsumer` and register in
   `onModuleInit` via `ConsumerRegistry.register`. Consumers are idempotent (consumer_inbox + domain unique
   keys) and must tolerate redelivery and reordering. Payloads: ids, versions, amounts — never tokens,
   OTPs, card data or full addresses. In tests call `await t.drainOutbox()`.
10. **Jobs:** register periodic work with `JobRegistry.register({ name, intervalMs, run })` in `onModuleInit`.
    Tests call `t.jobs.runNow(name)`.
11. **Audit:** `AuditService.record({ action, resourceType, resourceId, businessId?, regionId?, reason?, detail })`
    for high-risk actions (verification decisions, suspensions, refunds, manual payments, permission changes).
12. **Money** is integer AED fils (`*Minor` in API, `*_minor` in SQL). No floating point; allocate remainders
    deterministically. **Time** is UTC; local-day rules use the region timezone (default `Asia/Dubai`), e.g.
    `(now() AT TIME ZONE r.timezone)::date`. API timestamps are ISO-8601 strings (`toISOString()`).
13. **Secrets/tokens:** generate with `CryptoService.randomToken()`, store only `hashToken(token, purpose)`;
    log only `fingerprint(token)`. Encrypt contact/address fields with `CryptoService.encrypt`.
14. **Sensitive reads** keep the default `Cache-Control: no-store`. Public read endpoints may set
    `@Header('Cache-Control', 'public, max-age=60')`.
15. **Unimplemented P2 operations** stay unrouted (404) or return `403 FEATURE_DISABLED` — never fabricated success.

## 4. Event contracts (schemaVersion 1)

| type | aggregate | payload |
|---|---|---|
| `business.verified` / `business.suspended` / `business.reinstated` | business | `{ businessId, regionId }` |
| `checkout.opened` / `checkout.expired` / `checkout.cancelled` | checkout | `{ checkoutId, businessId, branchId }` |
| `payment.succeeded` | payment_attempt | `{ paymentAttemptId, checkoutId, businessId, amountMinor, assurance }` |
| `payment.reconciliation_required` | payment_attempt | `{ paymentAttemptId, checkoutId, reason }` |
| `order.confirmed` | order | `{ orderId, checkoutId, businessId, branchId, regionId, customerUserId, channel, totalMinor }` |
| `order.completed` | order | `{ orderId, checkoutId, businessId, branchId, regionId, customerUserId, channel, assurance, eligibleMerchandiseMinor, totalMinor, completedAt }` |
| `order.claimed` | order | `{ orderId, businessId, regionId, customerUserId, status }` (guest receipt attached to a verified user) |
| `order.cancelled` | order | `{ orderId, businessId, regionId, customerUserId }` |
| `refund.succeeded` | refund | `{ refundId, orderId, businessId, regionId, customerUserId, amountMinor, remainingEligibleMerchandiseMinor, fullyRefunded }` |
| `passport.stamp.awarded` / `passport.stamp.reversed` | stamp | `{ stampId, passportId, userId, programId, kind, businessId, orderId?, regionId }` |
| `review.created` | review | `{ reviewId, orderId, businessId, regionId }` |
| `reward.granted` / `reward.redeemed` / `reward.revoked` | reward_grant | `{ rewardGrantId, rewardDefinitionId, userId, businessId }` |
| `consent.changed` | consent | `{ userId, businessId?, regionId?, channel, purpose, status }` |

`channel` ∈ `IN_STORE | ONLINE`; `assurance` ∈ `MERCHANT_CONFIRMED | PROVIDER_VERIFIED`. `customerUserId`
is `null` for an unclaimed guest purchase.

## 5. Tests

* `createTestApp()` boots the real app on a fresh database cloned from a migrated template
  (`tests/support/harness.ts`). One DB per spec file, so files run in parallel.
* `t.client()` is a browser-like client (cookies + CSRF). `await c.login()` runs the real OTP flow via
  the dev inbox; `await c.actAs(userId)` mints a session for a fixture user (fast, counts as recent auth);
  `await c.asGuest()` for guest flows. Pass `{ idempotencyKey: true }` / `{ ifMatch: 3 }` as options.
* Fixtures: `tests/support/factories/identity.ts` (regions, users, businesses with owner membership,
  members, branches, region admins, `createMerchantWorld`) and `catalog.ts` (products, variants, stock).
  Add new factories in a new file `tests/support/factories/<feature>.ts` (do not edit others' files).
* Cover the task's acceptance criteria, especially adverse cases: cross-business access, branch scope,
  duplicates/retries, concurrency (use `Promise.all` on parallel requests), expiry, invalid transitions.

## 6. Migrations

The reference schema is applied verbatim as `0001_reference_schema.sql`. Schema changes are new files only;
never edit an applied migration (the migrator rejects checksum changes). Number ranges reserved per
workstream to avoid collisions when developed in parallel: merchant 0100–0119, catalog 0120–0139,
discovery/routes 0140–0159, follows/notifications 0160–0179, sale loop 0200–0219, passport/reviews
0220–0239, live-liwa/events 0240–0259, refunds 0300–0319, challenges/rewards/visits 0320–0339,
offers/online orders 0340–0359.

## 7. Implementation decisions (recorded per 24-DECISIONS)

* **D-IMPL-01** Explicit SQL over TypeORM `QueryRunner` instead of entity classes: precise locking
  (`FOR UPDATE`, `SKIP LOCKED`), `RETURNING`, PostGIS, and one schema source (the SQL migrations).
* **D-IMPL-02** Own migration runner (`schema_migrations`, checksum, advisory lock) instead of TypeORM
  migration classes; API replicas never migrate.
* **D-IMPL-03** Outbox delivery by PostgreSQL polling with leases (no Redis/BullMQ yet). Redis remains optional.
* **D-IMPL-04** CSRF token = HMAC(pepper, session token): stable across tabs, rotates with the session.
* **D-IMPL-05** In-process rate limiter (single-host pilot); move to Redis before multi-replica deployment.
* **D-IMPL-06** Dev OTP inbox, payment simulator, local media storage and straight-line route estimates are
  the only adapters; production configuration refuses dev adapters. Live providers remain OPEN-LIVE (D-003).
