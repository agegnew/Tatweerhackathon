# Backend progress — M0 to M3, operations and P2 (Agegnew)

**Snapshot:** 9 December 2026, Asia/Dubai. All 37 of Agegnew's backend tasks are implemented and merged on `main`: M0–M3, BE-036/037 (privacy, operations) and the P2 tasks BE-029, BE-031, BE-033 and BE-040. Simeion's P2 tasks BE-030, BE-032 and BE-034 are implemented and merged on `main` (PRs #1 to #3, 9 Dec 2026). **Update 14 December 2026:** the leftovers branch `be/leftovers-gate-sku-contract-seed` fixes the BE-029 funding gate (delivery charge), the BE-031 per-SKU cap, the contract booleans, and adds descriptive demo data plus `pnpm demo:content` (wallet money, a challenge, a reward and a published Liwa Box). The AI Liwa Guide is on `be/ai-liwa-guide` (`docs/AI-GUIDE.md`). Implementation mode: **simulator** for payments, the dev inbox for OTP, and local storage for media. No live provider is connected (D-003).

This file tracks the backend as built. Changes to the v1.0 documentation package (`docs/Liwa-Documentation-v1.0/`) are limited to contract fixes and additions, the demo fixtures and `TASK-INDEX.csv`; `SHA256SUMS.txt` is recomputed with each, so it still verifies. Copy the statuses below into `22-PROGRESS.md` when the team updates the package.

## 1. How to run and verify

```bash
docker compose up -d                     # PostGIS 17 on 127.0.0.1:5544
pnpm install --frozen-lockfile
cd backend
pnpm db:migrate                          # versioned SQL migrations (checksummed, advisory-locked)
pnpm demo:reset                          # wipes app data and seeds the synthetic Liwa demo world (guarded: local/demo/test only)
pnpm demo:content [baseUrl]              # against a RUNNING demo API: wallet money, Passport challenge, reward, published Liwa Box (idempotent)
pnpm dev                                 # API on :4000, outbox worker + jobs in-process
pnpm smoke:demo                          # live HTTP smoke: discovery → OTP login → QR checkout → claim → cash → order → stamp → receipt
pnpm typecheck && pnpm lint && pnpm test # unit + integration suites on real PostgreSQL (one disposable DB per spec file)
pnpm exec jest --runInBand               # same suite, one file at a time (use this on machines with little RAM)
pnpm ops:reconcile                       # read-only money/stock/stamp invariants for the database in DATABASE_URL
```

Deployment, release, backup, restore and monitoring are covered in `infrastructure/README.md`. Build with `docker build -f backend/Dockerfile -t liwa-backend:<sha> .`, then deploy with `LIWA_IMAGE=liwa-backend:<sha> infrastructure/scripts/release.sh`.

Demo users sign in by email OTP (for example `cashier@example.invalid` or `visitor@example.invalid`). In local/demo mode the code can be read from `GET /v1/dev/otp-inbox/latest?destination=<email or phone>`. That endpoint returns 404 unless `OTP_PROVIDER=dev-inbox`, `DEMO_FEATURES_ENABLED=true` and the environment is not staging or production.

## 2. Evidence

**Test suites**
- **M0–M3 tip (`fe723a8`):** full suite in band, **408/408 tests, 39 suites**, 544 s (Windows 11, PostGIS 17-3.5). This closes the BE-038 full-run gate.
- **With BE-036/BE-037:** the first full run in band passed **426/427 tests (41 suites)** in 341 s. The one failure was a test-only clock issue: the Docker VM clock runs about 1–1.5 s ahead of the host, and five specs backdated an expiry by only 1 s against checks that use the host clock. Those specs now backdate by 1 minute and pass 70/70. The final complete re-run passed **427/427 tests, 41 suites**, in 163 s.
- New specs: `privacy.spec.ts` (10 tests: export, staged deletion, blockers, audit append-only, retention sweep) and `observability.spec.ts` (9 tests: readiness, metrics auth, log leakage, effects pause, reconciliation).
- **With BE-029, BE-033, region grants and BE-040 (`9475d88`):** full suite in band, **484/484 tests, 46 suites**, 518 s.
- **With BE-031 (`eb63b99`, integrated P2 tip):** full suite in band, ****506/506 tests, 47 suites**, 443 s**.
- **With BE-030, BE-032 and BE-034 (`16be5fe` on `6d41ef2`, integrated P2 tip):** full suite, **600/600 tests, 54 suites**, 69 s (`--maxWorkers=2`, macOS, PostGIS 17 under amd64 emulation). `pnpm typecheck` and `pnpm lint` clean; `smoke:demo` OK against the built API after `db:migrate` and `demo:reset`.
- **BE-032 (branch `be/BE-032-settlements`, on `513c097`):** `settlements.spec.ts` **19/19** and the unit spec `settlement-math.spec.ts` **19/19**. Regression in band: `liwa-box.spec.ts` 22/22, `refunds.spec.ts` 16/16, `campaigns.spec.ts` 24/24, `refund-allocation.spec.ts` 4/4. `pnpm typecheck` and `pnpm lint` are clean. Full suite **544/544 tests, 49 suites** locally; `smoke:demo` OK after `db:migrate`.
- P2 specs: `campaigns.spec.ts` (24), `liwa-box.spec.ts` (22), `demo-wallet.spec.ts` (14), `platform-region-grants.spec.ts` (8), `content-assist.spec.ts` (6) and the unit spec `anthropic-text-provider.spec.ts` (5). The specs touched by the shared changes were re-run one by one and pass: payments, checkout, online orders, orders/receipts, refunds, passport, inventory, privacy, observability, memberships, access, admin moderation.

**Deployment rehearsal (BE-037, 6 Dec 2026, local Docker)**
- `release.sh` on an empty host: PostGIS started, the one-shot `migrate` job applied 13 migrations, then the API (healthy on `/health/ready`), worker and Caddy started. Through the proxy, `/internal/metrics` and the dev OTP inbox both returned 404.
- Demo seed plus `smoke-demo.mjs` **through Caddy** passed end to end: OTP → QR checkout → claim → cash → order → stamp from the worker → receipt. The API and worker ran as the limited `liwa_app` role. `liwa_app` has INSERT on `audit_events` but no UPDATE, no TRUNCATE, and no CREATE on the schema.
- API logs were JSON lines with route templates. A scan for cookies, CSRF values, emails and OTP codes found nothing.
- `backup.sh` produced a verified custom-format dump, a media archive and a sha256 file. `restore-rehearsal.sh` restored it into a fresh PostGIS on an `--internal` (no egress) network. Migrations were a no-op, and **reconciliation was OK with all 8 invariants at 0**: 8 users, 4 businesses, 1 order of 4000 fils, 1 payment, 1 stamp.
- The `.github/workflows/backend-ci.yml` workflow is committed but has **not run on GitHub yet**. Its secret-scan step was dry-run locally and is clean.

**Other checks**
- `pnpm typecheck` and `pnpm lint` are clean on the integrated tip.
- The live smoke test `pnpm smoke:demo` passed against the running API with the demo seed, including a passport stamp awarded by the outbox worker.
- An independent review of the money path and security core found no critical issues. All five medium/low findings were fixed with tests:
  - CSRF is now bound to the session that authorises the request.
  - Development secrets are refused on staging and demo.
  - Provider attempts stranded by an outage are resumed.
  - A success webhook that matches no known attempt is retried while it is recent, then quarantined.
  - A provider status check must report amount, currency and destination before a success is applied.

- **Leftovers (14 Dec 2026, `be/leftovers-gate-sku-contract-seed`):** new tests: `campaigns.spec.ts` delivery-charge gate (fails without the fix), unit `box-rules.spec.ts` (4). Focused run `box-rules`, `campaigns`, `liwa-box`: **51/51**. `demo:content` ran twice against a fresh `demo:reset` (second run all "already present"), then `smoke:demo` OK.

- **AI Liwa Guide (14 Dec 2026, `be/ai-liwa-guide`):** integration `guide.spec.ts` **13/13** (scripted model turns against the real tools and database: grounded cards, unknown ids dropped, coordinates never in the prompt, planner route returned, tool errors fed back, refusal 422, loop bound 503, validation, session, rate limit, route assistant notes filtered to its stops) and units `anthropic-guide-llm.spec.ts` **5/5** and `guide-text.spec.ts` **2/2**. Hardened after an independent review: final call forced to answer (`tool_choice: none`), one 75 s deadline per request, 16 requests in flight per process, coarsened distances for the model, honest null routes, guide plans outside the planner's rate limits (max 3 per answer). Live probes: multi-turn chat to a walking route, prompt injection refused, off-topic declined, no invented shop or phone number; per-IP limits confirmed per real client through both proxies. Live against Claude (`claude-opus-5-5`, effort low) on a local API with the demo seed: English chat 11.7 s (2 model calls, prompt cache hit), Arabic chat 10.9 s, route assistant 13.6 s with a 3-stop plan inside the stated budget.

**OpenAPI coverage:** 189 of 189 operations are implemented (route table of the running app checked against `openapi.yaml`, 9 Dec 2026). The last 7 were Simeion's: `quoteBox` and `validateCampaignEconomics` (BE-030), `listMerchantSettlements`, `listRegionSettlements` and `simulateSettlementRelease` (BE-032), `getMerchantReports` and `getRegionalReports` (BE-034).

## 3. Task status

| ID | Task | Status | Notes |
|---|---|---|---|
| BE-001 | Workspace and configuration | IN_REVIEW | NestJS 11 / TS 5.9 / pnpm. Validated env refuses simulator, dev inbox and dev secrets in production, and dev secrets on staging/demo. |
| BE-002 | Migration foundation | IN_REVIEW | Versioned SQL with checksums (CRLF-normalised) and an advisory lock. Test DBs are cloned from a template named by the migrations fingerprint. |
| BE-003 | OTP auth and sessions | IN_REVIEW | Opaque hashed sessions; CSRF bound to the authorising session; step-up / recent auth. |
| BE-004 | Business/branch/region permissions | IN_REVIEW | `AccessService`: 404 for non-members, 403 for missing permission. Invitations: hashed one-time token, grant limits, financial permissions owner-only, last OWNER protected. Platform `createRegion` and regional grants (list/assign/revoke) with recent auth, reasons, audit and immediate revocation. |
| BE-005 | Merchant onboarding and branches | IN_REVIEW | Lifecycle DRAFT → PENDING_REVIEW → VERIFIED/REJECTED; suspend/reinstate; temporary stalls; timezone-aware hours and exceptions. |
| BE-006 | Products, variants, prices | IN_REVIEW | If-Match versions; public projection is VERIFIED businesses / ACTIVE products only. |
| BE-007 | Inventory, holds, movements | IN_REVIEW | Deterministic lock order; parallel-hold race tests; append-only movements; hold expiry never touches checkouts with payment in flight. |
| BE-008 | Media upload and publication | IN_REVIEW | Signed local uploads, magic-byte inspection, quarantine, private originals, approved public derivatives. Video processing is an honest bounded stub (no transcoding). |
| BE-009 | Public map and discovery | IN_REVIEW | PostGIS queries; `OpeningHoursService` handles overnight hours, exceptions and stall validity. |
| BE-010 | Checkout composition and quoting | IN_REVIEW | Server-side totals; frozen snapshot; `ZERO_TOTAL_USE_REDEMPTION`; pluggable pricing rules (offers). |
| BE-011 | QR links, payer binding, receipt claims | IN_REVIEW | Hashed secrets in URL fragments; one payer wins; guest receipt claim needs secret + verified login. |
| BE-012 | Manual cash / terminal | IN_REVIEW | MERCHANT_CONFIRMED evidence; blocked while an electronic attempt is unresolved; handover completes in one transaction. |
| BE-013 | Payment adapter and simulator | IN_REVIEW | Provider-neutral port; HMAC webhooks with timestamp tolerance and event dedupe; reconciliation cases; live mode refused (D-003). Simulator evidence only. |
| BE-014 | Outbox and consumers | IN_REVIEW | Same-transaction outbox; leased dispatch; per-consumer inbox dedupe; backoff; dead-letter. |
| BE-015 | Orders, fulfillment, receipts | IN_REVIEW | Order created only after payment; immutable receipt snapshot; one `order.completed` per order. |
| BE-016 | Passport and purchase stamps | IN_REVIEW | Qualification recomputed from DB facts; one stamp per program and order; reversal on refund under original terms. |
| BE-017 | Versioned challenges | IN_REVIEW | Frozen rule versions; progress recomputed from stamps (safe under redelivery and reordering). |
| BE-018 | Funded rewards and redemption | IN_REVIEW | Funding reference and cap enforced under concurrency; atomic reserve/confirm; revoke an unredeemed grant on reversal. |
| BE-019 | Reviews and replies | IN_REVIEW | Completed-order owner only, once; revision history; merchants cannot delete; refund label shown. |
| BE-020 | Cancellations, refunds, compensation | IN_REVIEW | Capacity locking; provider and manual refunds; restock only on explicit decision; `refund.succeeded` drives stamp/reward recompute; unapplied-capture refunds. |
| BE-021 | Visits and experiences | IN_REVIEW | Single-use visitor proof; staff confirmation at an open, in-scope branch; one visit stamp per user, branch and local day. |
| BE-022 | Offers and pricing eligibility | IN_REVIEW | Versioned terms frozen into the checkout; caps race-safe; one offer per checkout (stacking flag stored only). |
| BE-023 | Smart Explorer Route | IN_REVIEW | Deterministic planner; travel times labelled as estimates; honest fallback when the map provider fails; no location trails stored. |
| BE-024 | Live Liwa posts and feed | IN_REVIEW | Approved media only; moderation hide/restore; `following` filter requires a session. |
| BE-025 | After-visit online ordering | IN_REVIEW | Single merchant; provider payment only; ONLINE channel; stamp only after completion; address encrypted and minimised. |
| BE-026 | Follows and consent | IN_REVIEW | Following never grants consent; consent is per sender/channel/purpose with an append-only event log. |
| BE-027 | Notifications | IN_REVIEW | Transactional in-app inbox from events; newsletters re-check consent and suppressions at send time; signed unsubscribe. Dev provider never sends. |
| BE-028 | Return to Liwa events | IN_REVIEW | Merchant and regional events; public projection; moderation. |
| BE-035 | Admin verification, moderation, support | IN_REVIEW | Region-scoped decisions with reasons and audit; affiliated admins blocked; support cases with purpose-bound access. |
| BE-036 | Privacy, audit and retention | IN_REVIEW | `PersonalDataRegistry`: each module exports, restricts, erases and sweeps only its own tables. Staged deletion: restrict at once, anonymize after a configurable grace period. Blockers: open orders, refunds or disputes, payment in progress, business owner. Encrypted exports that expire. Audit rows are append-only (trigger + role). Retention sweeps. Periods are placeholders (D-011). |
| BE-037 | Deployment, backups, observability | IN_REVIEW | Single image; staging compose with a private DB, one-shot migrations and a Caddy edge; limited DB role; release, backup and isolated restore scripts with read-only reconciliation; JSON redacted logs; private Prometheus metrics; readiness checks migrations; `EXTERNAL_EFFECTS_ENABLED=false` quarantine; CI workflow. Rehearsed locally (§2), not yet on a real host. |
| BE-038 | Security and reliability gates | IN_REVIEW | Race, replay and forgery tests per slice, an independent review, and a passing full suite in band on the integrated tip (§2). Log-leakage and audit-immutability tests were added with BE-036/037. P2 adds last-item races, duplicate finalization, double-spend and stale-terms tests. |
| BE-039 | Fixtures and demo reset | IN_REVIEW | `pnpm demo:seed` / `demo:reset` (guarded, idempotent); `pnpm smoke:demo`; dev OTP inbox. Demo businesses and products carry categories, Arabic names and EN/AR descriptions (still marked as invented). `pnpm demo:content` creates wallet money, a published Passport challenge, its reward and a published Liwa Box through the real API. |
| BE-029 | Community campaigns and merchant consent | IN_REVIEW | Admin lifecycle DRAFT → INVITING → READY → PUBLISHED ⇄ PAUSED → ENDED; versions sealed at first invitation and immutable once published (DB triggers); merchant acceptance per exact version with a terms hash; admins cannot accept for a merchant; allocation never below reserved + sold; withdrawal keeps obligations. Publish needs a fresh BE-030 validation (`ECONOMICS_NOT_VALIDATED`). Public projection hides payouts and funding. |
| BE-031 | Box checkout and merchant child orders | IN_REVIEW | `prepareBoxOrder` consumes a BE-030 quote and reserves capacity, campaign allocations, stock and funding in one transaction; release on expiry/cancel/failure exactly once. Payment creates one order group and one child order per merchant (channel BOX); one stamp per completed child. Hub operators advance fulfillment; merchants see only their child. Delivery simulated (D-005). The box rules' `maximumPerSku` counts a variant across all campaign products that offer it (`MAXIMUM_PER_SKU {variantId, selected, maximum}`), like the BE-030 quote. |
| BE-033 | AirPay demo wallet | IN_REVIEW | Double-entry ledger (immutable transfers, locked accounts, no negative balance); demo credits; `DEMO_WALLET` in-store payment through the normal finalization; refunds as reversals. 404 outside local/test/demo. |
| BE-040 | Optional AI listing/translation drafts | IN_REVIEW | `createAiDraft` behind a provider port, **disabled by default** (503). Opt-in Claude adapter. Drafts are returned only, never applied; prompt uses approved product fields only. |
| BE-032 | Settlement statements and payout simulation | IN_REVIEW | One simulated statement per Liwa Box merchant child, built from `box.order_group.paid` and database facts: payable = accepted per-item payouts (checked against campaign products, the merchant's acceptance and the frozen order lines), platform fee 0 (D-006), box funding and sponsor contributions frozen in the terms snapshot. Refunds append one payout reversal per refund line (returned units reverse the per-unit payout, money-only compensations the same share of the line payout, the completing refund the exact remainder: T-040, no drift). Holds: open refund, dispute, cancelled child, funding shortfall (missing sponsor contribution), reconciliation mismatch. `simulateSettlementRelease` records a labelled simulated release only (demo environments). No transfer route exists; allocations are frozen and adjustments append-only in the database. |
| BE-030 | Box economics and selection constraints | IN_REVIEW | `quoteBox` checks one selection against the published rules, stock, allocation and remaining funding and stores the quote BE-031 reserves. `validateCampaignEconomics` proves the exact worst-case basket in every box up to the cap is funded and records it for publication. No migration. See §8. |
| BE-034 | Internal business and community reporting | IN_REVIEW | `getMerchantReports` and `getRegionalReports`: bounded period (366 days), business or region scope, all metrics read from one snapshot and reconciled to raw orders and refunds. Regional output has no customer identifiers. No migration. See §7. |
| BE-041 | Optional AI Liwa Guide and route assistant | IN_REVIEW | `askGuide` and `planRouteWithAssistant` on Claude, **disabled by default** (503). Bounded tool loop over public data; the BE-023 planner alone decides routes; cards and routes built server-side from tool results; coordinates never sent to the model; nothing stored. See `docs/AI-GUIDE.md`. |

"IN_REVIEW" means implemented with automated acceptance evidence but not yet exercised through Nati's frontend. Per `20-BACKEND-TASKS.md`, DONE requires the integrated journey (INT-00x).

## 4. Things the frontend needs to know

**Contract booleans (fixed 14 Dec 2026).** A shared YAML anchor in `api/openapi.yaml` used to turn 28 boolean fields into `const: true` (for example `Consent.granted`, `Notification.read`, `HoursInterval.closesNextDay`, `isOpenNow`, `allBranches`, `active`, `isDemo`, challenge `allowHistoricalStamps`, visit `confirmed`/`completed`), and `Review.purchaseRefunded` was pinned the same way. They are now plain `type: boolean`, as the backend always returned. `const: true` is left only where the value really is always true: acknowledgements (`Ack.accepted`, `confirmedMerchantAndTotal`, `handoverConfirmed`, `cashReturnedConfirmed`), the `openNow`/`following` query flags, `isSimulated` on settlements, `paymentRequired`, `originalMethodOnly` and `requiresOwnerApproval`. Regenerate clients from the current file.

**If-Match handling.**
- Where the contract declares If-Match, it is required: 400 `IF_MATCH_REQUIRED` when missing, 412 `VERSION_CONFLICT` when stale.
- On `updatePost`, `updateMerchantEvent`, `updateRegionalEvent` and `updateSupportCase` the contract doesn't declare the header. There it is optional, but still enforced (412) when sent.
- Versions travel in the `ETag` response header.

**Error codes not in the contract:**
- `ROUTE_PREVIEW_EXPIRED` (410), `ROUTE_EMPTY` (422), `ROUTE_STOPS_CHANGED` (409)
- `INVALID_STATE` (409) and `EMPTY_AUDIENCE` (422) for newsletters
- `POST_NOT_EDITABLE` (409)
- `ORDER_DISPUTED` (409)
- `CONFLICT_OF_INTEREST` (403)
- `MEDIA_NOT_ATTACHABLE` / `EVIDENCE_NOT_AVAILABLE` (422)

**Demo-only routes** (404 unless demo features are on and the environment is not production-like):
- `GET /v1/dev/otp-inbox/latest`
- `POST /v1/demo/payment-simulator/attempts/{id}/complete`
- `POST /v1/demo/payment-simulator/refunds/{refundId}/complete`
- `GET /v1/me/demo-wallet`, `POST /v1/me/demo-wallet/credits` (BE-033)

**Privacy (BE-036).**
- `POST /v1/me/privacy-requests` with `{kind: EXPORT | DELETE}` returns 202 `{accepted, reference}`. It needs recent auth (401 `RECENT_AUTH_REQUIRED`) and an `Idempotency-Key`. A second request of the same kind while one is open returns the open one.
- A DELETE request signs the user out everywhere at once and clears the cookie. A later sign-in with the same phone or email gets 403 `ACCOUNT_UNAVAILABLE` until the account is anonymized. After that, it creates a new account.
- 422 `DELETION_BLOCKED`, with `details: [{code}]`: `OPEN_ORDERS`, `REFUND_OR_DISPUTE_OPEN`, `PAYMENT_IN_PROGRESS`, `BUSINESS_OWNER`. Show the user what to finish first.
- **Not in the contract (added):**
  - `GET /v1/me/privacy-requests` and `GET /v1/me/privacy-requests/{id}`: status, `exportAvailableUntil`, `exportExpired`.
  - `GET /v1/me/privacy-requests/{id}/export`: JSON attachment; needs recent auth. Returns 409 `EXPORT_NOT_READY` or 410 `EXPORT_EXPIRED`.
- An in-app notice `privacy.export.ready` links to `/settings/privacy/<id>`.

**P2 campaigns and box (BE-029, BE-031).**
- A campaign version is sealed at its first invitation. Editing a sealed version creates the next version; every continuing merchant must accept again (their products come back as PROPOSED). A successor of a published version copies operator grants but not funding.
- Publication needs every participating merchant ACCEPTED, the minimum distinct businesses, an operator for consolidated modes and a BE-030 validation whose input hash matches the current version.
- Public `GET /v1/campaigns` lists PUBLISHED campaigns whose window has not ended; `GET /v1/campaigns/{id}` also shows PAUSED/ENDED with 0 availability.
- A BOX checkout has `campaignId` and no `businessId`/`branchId`. It offers provider methods only (no cash, no demo wallet yet).
- Merchants see only their own child order. In hub modes they cannot ship or complete it; the hub operator's DELIVERED/collected completes each child once.
- Extra codes: campaigns `CAMPAIGN_STATE_CONFLICT`, `CAMPAIGN_VERSION_STALE`, `TERMS_HASH_MISMATCH`, `CAMPAIGN_VERSION_IMMUTABLE`, `ALLOCATION_BELOW_OBLIGATIONS`, `CAMPAIGN_NOT_READY`, `ECONOMICS_NOT_VALIDATED`, `UNFUNDED_CAMPAIGN`, `SIMULATION_ONLY`; box `QUOTE_INVALID` (422), `QUOTE_ALREADY_USED` (409), `QUOTE_EXPIRED` (410), `QUOTE_STALE`/`QUOTE_MISMATCH` (409), `CAMPAIGN_UNAVAILABLE` (422), `CAMPAIGN_SOLD_OUT`/`STOCK_CHANGED`/`FUNDING_EXHAUSTED` (409), `BOX_SELECTION_INVALID` (422), `NOTHING_TO_COMPLETE` (409).
- Contract deviations: INVITED participations return an empty `products` array; funding amounts must be at least 1; the campaign invitations list is not paginated.

**Seams for Simeion (BE-030, BE-032).**
- BE-030 reads `CampaignEconomicsService.economicsInputs(versionId)` (canonical inputs + sha256 `inputHash`) and records a passing check with `recordEconomicsValidation(versionId, {inputHash, costUpperBoundMinor, valid})` (`features/campaigns/campaign-economics.service.ts`).
- BE-030 writes box quotes as `quotes` rows whose `snapshot` parses with `BoxQuoteSnapshotSchema` (`schema: 'liwa.box.quote/1'`). Use `boxSelectionHash` and `allocateBoxMerchandise` from `features/liwa-box/box-quote.contract.ts` so both sides agree.
- BE-032 builds settlement statements from the `box.order_group.paid` event (child orders with payout snapshots). BE-031 does not write `settlement_allocations`.

**Settlements (BE-032).**
- Only Liwa Box child orders have settlements. Ordinary sales are paid straight to the merchant, so there is nothing to settle.
- `GET /v1/businesses/{id}/settlements` needs `finance.read` (owner by default; managers by grant). `GET /v1/admin/regions/{id}/settlements` and the release need `region.campaigns.finance`, which is **not** a COMMUNITY_ADMIN default: it must be granted. Both lists are newest first, `limit` 1–100 (default 20), `no-store`.
- `amountMinor` is the agreed payout of the child (sum of per-item payouts) and never changes. `adjustmentMinor` is the sum of the appended changes (refund reversals, always negative). Net payable = `amountMinor + adjustmentMinor`.
- Status: `PENDING` (child not completed yet), `ELIGIBLE` (completed, nothing on hold), `HELD` (open refund, dispute, cancelled child, missing sponsor contribution or a reconciliation mismatch), `SIMULATED_PAID` (simulated release recorded), `REVERSED` (nothing payable any more; after a release this means the simulated payout was fully reversed). A refund after a release keeps `SIMULATED_PAID` and shows as a negative `adjustmentMinor` (simulated recovery). Statuses are computed live, so an open refund shows `HELD` at once.
- Every settlement carries `isSimulated: true`. Label every amount and status as simulated; no money is held, released or transferred.
- `simulateSettlementRelease` (`Idempotency-Key`, CSRF, no body) returns 201 with the Settlement. Errors: 409 `SETTLEMENT_HELD` (`details: [{code}]`, codes `REFUND_OPEN`, `DISPUTED`, `ORDER_CANCELLED`, `FUNDING_SHORTFALL`, `RECONCILIATION_MISMATCH`), 409 `SETTLEMENT_NOT_ELIGIBLE` (`details: [{status, code: FULFILLMENT_NOT_COMPLETED | NOTHING_PAYABLE}]`), 409 `SETTLEMENT_ALREADY_RELEASED`, 403 `CONFLICT_OF_INTEREST` (the admin belongs to that business), 403 `FEATURE_DISABLED` (production/staging or demo features off).

**Demo wallet (BE-033).** `GET /v1/me/demo-wallet`, `POST /v1/me/demo-wallet/credits` (`amountMinor` 1–100000, balance cap 5,000 AED). Pay with `method: DEMO_WALLET` on `createPaymentAttempt` (signed-in bound payer, in-store checkouts). Wallet orders start CONFIRMED like other in-store payments. Extra codes: 422 `INSUFFICIENT_DEMO_BALANCE` (with balance and required amount), 422 `DEMO_CREDIT_LIMIT`.

**Platform grants.** Users without platform authority get 404; a platform operator missing the permission gets 403. Extra codes: 403 `SELF_GRANT_FORBIDDEN`, 422 `OPERATOR_NOT_VERIFIED`, 409 `SLUG_UNAVAILABLE`.

**AI Liwa Guide (BE-041).** `POST /v1/guide/messages` and `POST /v1/routes/assistant`; full handoff with states, errors and UI rules in `docs/AI-GUIDE.md`. 503 `AI_GUIDE_UNAVAILABLE` means fall back to search and the manual route form.

**AI drafts (BE-040).** `POST /v1/businesses/{id}/content-drafts` returns 503 `AI_DRAFTS_UNAVAILABLE` unless `AI_DRAFT_PROVIDER=anthropic` is configured. Show manual editing in that case. 422 `AI_DRAFT_DECLINED`, 503 `AI_DRAFT_UNAVAILABLE` (retryable with the same key). The draft is never saved: the merchant edits and saves through `updateProduct`.

**Health.** `GET /health/live` and `GET /health/ready` sit outside `/v1`. `/internal/metrics` is never public.

**Payments.** Simulator payments carry assurance `SIMULATED`; cash and terminal payments carry `MERCHANT_CONFIRMED`. Receipts and records show which.

**Realtime.** `createRealtimeTicket` issues single-use scoped tickets, but there is no WebSocket gateway yet. Poll the REST status endpoints, which are authoritative.

## 5. Known gaps (deliberate, documented in code)

**Payments and sale loop**
- There is no live payment provider, wallet or terminal integration (D-003).
- Tax is reported as "not configured" (0).
- There is no API for a refund return decision under the INSPECT policy (service method only), and no API to configure delivery/pickup (rows only; flat delivery fee).
- In-store offers limited to an audience are rejected (the payer is unknown when the sale is priced). Guest per-customer offer caps are per guest session.

**Content and notifications**
- Video has no transcoding or thumbnails. PDF evidence screening is heuristic.
- Push notifications reach nobody: there is no device registry.
- There is no HTTP route for provider bounce/unsubscribe feedback.
- There is no notification when a support case is resolved.

**Privacy and retention (BE-036)**
- Every retention period is an engineering placeholder in configuration. D-011 (legal retention) is OPEN-LIVE.
- Some transaction evidence is kept after deletion and only de-identified through the anonymized user: orders, receipts, stamps, redeemed grants, consent events, support cases, and moderation report snapshots.
- The deletion grace period defaults to 0 hours. There is no cancel API.
- Backups keep erased data until they rotate out. After a restore, deletions have to be replayed (`infrastructure/README.md`).
- There is no merchant or business operational export: the contract has no such operation.
- Append-only audit is an application-role control. A database superuser can still bypass it.

**P2**
- No API cancels a campaign, and there is no per-customer box limit (neither is in the contract).
- Box payment by demo wallet is not offered: there is no campaign collection account (D-006). Group-level delivery and fees cannot be refunded (no contract endpoint). A merchant's box lines from several branches use the first line's branch for the child order. A FAILED box leaves its children CONFIRMED as exceptions for the merchant or support to resolve.
- Settlements (BE-032): a money-only compensation (refund line without quantity) reverses the same share of the line payout as the share of the buyer allocation refunded. This is the recorded baseline (`liwa.settlement.refund-policy/1`), not a clause the merchant accepted; the campaign terms have no compensation clause yet. There is no API to resolve a `FUNDING_SHORTFALL` or `RECONCILIATION_MISMATCH` hold, to see the released amount or the recovery due after a release (the contract `Settlement` has no such fields), or to settle group-level delivery/fees. There is no dispute flow, so `DISPUTED` comes only from the order's financial status. The stored `status` column is the last recorded value; the API computes the live one.
- The demo wallet is in-store only; guests see `DEMO_WALLET` listed but get 422 `METHOD_UNAVAILABLE`. `pnpm demo:content` gives `visitor@` and `visitor2@example.invalid` AED 1,000 of demo money (fixed 14 Dec 2026).
- AI drafts: provider cost and terms need approval before `AI_DRAFT_PROVIDER=anthropic` is used outside development. The idempotency transaction holds one DB connection during the provider call (timeout ≤ 30 s, rate limits 20/user/h and 60/business/h).

**Infrastructure (BE-037)**
- The rate limiter is in-memory (per instance). Use a shared store before running more than one API replica.
- HTTP and job metric counters are per process. The DB gauges are global.
- No log shipping, alert manager or uptime probe is configured. Suggested alert rules are in `infrastructure/README.md`.
- The hosting provider, domain and off-host backup target are not chosen. The scripts only assume Docker Compose on one host.
- The CI workflow has not run on GitHub yet.

## 6. Migrations

| Range | Owner | File(s) |
|---|---|---|
| 0001–0002 | foundation | reference schema, `sessions.authenticated_at` |
| 0100–0119 | merchant/admin | `0100_merchant_onboarding_moderation`, `0110_support_cases` |
| 0120–0139 | catalog | `0120_catalog_media_inventory` |
| 0140–0159 | discovery/routes | `0140_route_previews_and_discovery_indexes` |
| 0160–0179 | notifications | `0160_notification_delivery` |
| 0200–0219 | sale loop | `0200_sale_loop` |
| 0220–0239 | passport/reviews | `0220_review_moderation_order` |
| 0240–0259 | live liwa/events | `0240_live_liwa_posts_and_events` |
| 0300–0319 | refunds | none needed |
| 0320–0339 | challenges/rewards/visits | `0320_challenge_versions_reward_corrections` |
| 0340–0359 | offers/online orders | `0340_offers_online_orders` |
| 0400–0419 | privacy/operations | `0400_privacy_retention` (append-only audit trigger and `liwa_app` revoke, privacy request processing, export storage, retention indexes) |
| 0420–0439 | campaigns (Agegnew) | `0420_campaigns` (acceptance evidence, sealed/published version immutability triggers, published-terms guard on campaign products) |
| 0440–0459 | demo wallet, region grants (Agegnew) | `0440_demo_wallet` (immutable transfers, refund-is-reversal check, grant provenance columns) |
| 0460–0479 | Liwa Box (Agegnew) | `0460_liwa_box` (fulfillment modes, order group money columns, `box_reservations`, `box_reservation_funding`) |
| 0500–0599 | Simeion (BE-030/032/034) | `0520_settlements` (BE-032, see the next row). BE-030 and BE-034 need no migration. |
| 0520–0539 | settlements (Simeion, BE-032) | `0520_settlements` (statement scope columns, one-time simulated release fact, list indexes, frozen allocations and append-only adjustments by trigger, `liwa_app` revokes) |

Agegnew's next free numbers are 0480–0499, then 0600–0699.

## 7. BE-034 internal business and community reporting

**Status:** IN_REVIEW, merged on `main` (PR #1, 9 Dec 2026).

**Served operations** (contract schema `AnalyticsReport`, response `{ data: AnalyticsReport }`):
- `GET /v1/businesses/{businessId}/reports` (`getMerchantReports`, `analytics.read`): the OWNER by default; a MANAGER only when `analytics.read` is granted. Non-members get 404, members without the permission get 403 `PERMISSION_DENIED`.
- `GET /v1/admin/regions/{regionId}/analytics` (`getRegionalReports`, `region.analytics.read`): COMMUNITY_ADMIN and ANALYST by default. Same 404/403 rule. It covers every business of the region and returns aggregates only: no customer, owner or business identifiers.
- Query: `from` and `to` are ISO-8601 date-times with `Z` or an offset (`from` inclusive, `to` exclusive). `to` must be after `from` and the period may not exceed 366 days. Plain dates, missing bounds and unknown parameters get 400 `VALIDATION_ERROR`. Without a session: 401.
- Module `src/features/analytics`: owns no tables, publishes no events, needs no migration. It only SELECTs orders, refunds, stamps, reward redemptions and campaign participations, scoped by business or region, in one REPEATABLE READ snapshot. Reports keep the default `Cache-Control: no-store`.

**Metrics.** RECORDED = `MERCHANT_CONFIRMED` or `PROVIDER_VERIFIED`. Money is AED fils. Order channels are `IN_STORE`, `ONLINE` and `BOX`; stamp channels add `VISIT` and `EXPERIENCE`.

| name | channel | assurance | denominator | meaning |
|---|---|---|---|---|
| `completed_orders` | order channel | order assurance | - | orders with status COMPLETED and `completed_at` in the period |
| `gross_sales_minor` | same | same | - | sum of `total_minor` of those orders (merchandise, delivery, fees), before refunds |
| `refunded_minor` | same | same | - | SUCCEEDED order refunds against those same orders, whenever confirmed; pending refunds excluded |
| `net_sales_minor` | same | same | - | gross minus refunded |
| `average_order_value_minor` | same | same | `completed_orders` | gross / orders, rounded to whole fils |
| `fully_refunded_orders` | same | same | `completed_orders` | orders whose refunds reach the whole total |
| `distinct_customers` | `ALL` | `RECORDED` or `SIMULATED` | - | signed-in customers with a completed order (unclaimed guest orders not counted) |
| `returning_customers` | `ALL` | `RECORDED` or `SIMULATED` | `distinct_customers` | customers with 2+ completed orders at the same business |
| `selling_days` | `ALL` | `RECORDED` or `SIMULATED` | - | distinct local days (region time zone) with a completed order |
| `stamps_awarded` | stamp channel | stamp assurance | - | stamps awarded in the period and still ACTIVE |
| `stamps_reversed` | stamp channel | stamp assurance | - | stamps reversed in the period |
| `rewards_redeemed` | `ALL` | `ALL` | - | reward redemptions CONFIRMED in the period |
| `campaign_acceptances` | `ALL` | `ALL` | - | campaign participations ACCEPTED in the period (not withdrawn) |

**FE-039 notes.**
- A missing (channel, assurance) row means zero. `rewards_redeemed` and `campaign_acceptances` are always present, so an empty period returns just those two rows plus the warning "No completed orders in this period."
- Never add `SIMULATED` rows to other rows. Show them apart, labelled as simulated (payment simulator or demo wallet).
- Show `definition` as the card tooltip. `denominator` is present only on ratio metrics (it may be 0).
- `warnings` are English display text: no completed orders, simulated activity present, and guest orders not linked to a signed-in customer. `warningCodes` (`NO_SALES`, `SIMULATED`, `UNCLAIMED_GUESTS`) gives the stable code of each one in the same order, so the business and admin apps render their own Arabic copy and detect an empty period by `NO_SALES` instead of matching English text.
- Refunds are attached to the period in which the order completed. A past period's `refunded_minor` and `net_sales_minor` can therefore change when a late refund succeeds.

**Evidence (9 Dec 2026, macOS, PostGIS 17 in Docker).**
- Unit: `report-window.spec.ts` (4) and `analytics-report.spec.ts` (5).
- Integration: `analytics.spec.ts` (12): access and contract shape, sales reconciled to raw orders and refunds, distinct and returning customers, local-day grouping, stamps, rewards, campaign acceptances, regional scope and no identifiers in the body.
- Analytics plus neighbour specs in band (orders-receipts, refunds, passport, rewards, campaigns): **96/96 tests, 8 suites**, about 19 s. `pnpm typecheck` and `pnpm lint` are clean.
- Full suite on the branch before merge: **527/527 tests, 50 suites** (`--maxWorkers=2`); `smoke:demo` OK. Integrated run with BE-030 and BE-032 in §2.

**Open points.**
- A CSV or file export is not built. The task card mentions "bounded authorized exports"; the two operations above are the bounded (366 days), authorized, aggregate output. A file export needs a contract change first.
- The contract caps `denominator` at 1,000,000, so a region with more completed orders in one period would exceed it.
- Regional reports have no small-number suppression: a region with one shop or very few customers shows exact small counts.

## 8. BE-030 box economics and selection constraints (Simeion)

**Status:** IN_REVIEW, merged on `main` (PR #2, 9 Dec 2026). Module `backend/src/features/box-economics/`; it owns no table and needs no migration (0500–0599 unused).

**Endpoints**
- `POST /v1/campaigns/{campaignId}/quote` (quoteBox, customer or bound guest, 200 `BoxQuote`). Validates one selection against the version customers are served, prices it and stores one `quotes` row with the `liwa.box.quote/1` snapshot that `prepareBoxOrder` consumes (`liwa-box/box-quote.contract.ts`). A quote reserves nothing.
- `POST /v1/admin/regions/{regionId}/campaigns/{campaignId}/validate` (validateCampaignEconomics, `region.campaigns.manage`, 200 `EconomicsProof`, no body). Proves the latest version and records the result with `CampaignEconomicsService.recordEconomicsValidation`, so publication no longer needs a simulated validation.

**Rules as built**
- One definition of an allowed basket, shared by the quote and the proof: each eligible product once, quantity ≤ min(merchant per-box cap, `maximumPerSku`, allocation), per SKU (one variant offered from several branches) ≤ `maximumPerSku`, exactly `itemCount` units, distinct shops within the min/max.
- Worst case is exact, not a heuristic: greedy by payout inside each business (nested caps), then a DP over (shops used, units) across businesses. Per-box cost = payouts + the cost policy's per-box bounds (packaging, delivery, provider fee, other, reserve). Revenue per box = configured `priceMinor` + the plan's `deliveryMinor`.
- A proof is valid only if `maxBoxes × worst deficit ≤ committed funding` (every allowed basket in every box). `safeBoxCap` = floor(committed / deficit), capped at `maxBoxes`. `costUpperBoundMinor` recorded = worst payout + costs; `validated_at` only when valid; nothing is recorded when no bound exists (incomplete terms, another kind, no allowed box).
- The quote checks, in order: 404 campaign, 404 foreign `acceptedQuoteId`, 422 `CAMPAIGN_UNAVAILABLE` (paused, ended, not started, after cutoff), 412 `VERSION_CONFLICT`, 422 `FULFILLMENT_UNAVAILABLE`, 422 `BOX_SELECTION_INVALID` (all broken rules at once), 409 `CAMPAIGN_SOLD_OUT`, 409 `STOCK_CHANGED`, 409 `FUNDING_EXHAUSTED`. The subsidy of the actual basket = max(0, payouts + costs − price − delivery), split over the commitments in id order by what is left.
- Money is integer fils. Buyer allocation (`allocateBoxMerchandise`) and the contractual payout per unit are separate snapshot fields; lines are sorted by business then campaign product, so the same selection always gives the same quote. No fee, no separate tax (TAX_POLICY NOT_CONFIGURED). Quote TTL 15 minutes, never past the cutoff or end.

**For the frontend (FE-036, FE-034)**
- `BoxQuote.lines[].id` is the `campaignProductId`; send the lines back as `items` with `acceptedQuoteId` to `prepareBoxOrder`.
- `BOX_SELECTION_INVALID` details: `{field: 'items', code}` with `ITEM_COUNT {selected, required}`, `MAX_PER_BOX {campaignProductId, maximum}`, `MAXIMUM_PER_SKU {variantId, selected, maximum}`, `DISTINCT_BUSINESSES {selected, minimum, maximum}`, `NOT_IN_CAMPAIGN`, `NOT_SELLABLE`. `STOCK_CHANGED` details carry `{campaignProductId, available}`. `FUNDING_EXHAUSTED` has no amounts (sponsor money is never shown); suggest other items.
- With `acceptedQuoteId`, `issues` lists `TERMS_CHANGED`, `PRICE_CHANGED` or `SELECTION_CHANGED`; otherwise it is empty.
- `EconomicsProof.valid` is a real boolean (the contract's `const: true` is the YAML-anchor defect in §4); a failing proof is 200 with `valid: false` and `issues` (`TERMS_INCOMPLETE`, `UNSUPPORTED_KIND`, `NO_ALLOWED_BOX`, `WORST_CASE_UNFUNDED` with the safe box cap). 409 `ECONOMICS_INPUTS_CHANGED` if the terms changed during validation.
- `address` / `contactPhone` are optional on the quote and never stored by it.

**Known gaps**
- No per-customer box limit (not in the contract or `BoxRules`).
- Box `quotes` rows are not in a privacy contributor yet (like in-store quotes); they hold the payer id and the selection, no address.
- ~~BE-029's publication gate compares the bound with `priceMinor` only~~ Fixed 14 Dec 2026: the gate now counts the delivery charge the customer pays (`priceMinor + fulfillmentPlan.deliveryMinor`), matching the BE-030 proof; the `UNFUNDED_CAMPAIGN` detail carries `deliveryMinor`.

**Evidence**
- Unit `box-economics.spec.ts` (18): validator codes, 400 random small catalogues where every quantity vector is enumerated and the solver equals the best allowed basket, 250 random campaigns where every allowed basket is covered by a passing proof (and a failing proof names an uncovered one), T-038 with one expensive SKU, safe cap rounding.
- Integration `box-economics.spec.ts` (17): real validate → publish, T-038 publication blocked until funded, stale proof after a payout change, authorization (404/403/401/400), quote shape and stored seam row, reproducibility, guest binding, rule/version/mode errors, paused and draft campaigns, stock and merchant withdrawal, sold out, funding withdrawal at quote and at reservation, delivery charge, quote → prepareBoxOrder → payment with exact allocations and payouts.
- `campaigns.spec.ts` (24) and `liwa-box.spec.ts` (22) still pass; run in band: 4 suites, 81/81. `pnpm typecheck` and `pnpm lint` clean.
- Full suite on the branch before merge: **541/541 tests, 49 suites** (`--maxWorkers=2`); `smoke:demo` OK. Integrated run with BE-032 and BE-034 in §2.

## 9. Lead items for the finals UI (14 Dec 2026, branch `feat/liwa-complete`)

Contract: every new or changed operation is in `openapi.yaml` (SHA256SUMS regenerated; `sha256sum -c` passes). After merge, platform-fe regenerates the api-client and can drop the matching blocks from `api-client/src/extras.ts`.

**New endpoints**
- `GET /v1/admin/regions/{regionId}/impact?from&to` (getRegionalImpact, `region.analytics.read`; 404 non-member, 403 without the grant, 400 bad window over 366 days). Implements admin-programs §6.1 as written: one REPEATABLE READ snapshot (`analytics/impact.queries.ts`), pure mapping and warnings in `impact-report.ts` (each with a stable code in `warningCodes`: `DEMO_BUSINESSES`, `SIMULATED`, `UNCLAIMED_GUESTS`, `SMALL_NUMBERS`, `NO_SALES`; the guest count is `proof.guestOrders`), definitions in `metric-definitions.ts` (`IMPACT_DEFINITIONS`, keyed by dotted path). RECORDED and SIMULATED are never added together; Liwa Box money is always `isSimulated: true`. Aggregates only: the body has no business, customer or owner id or name. On the local demo data it returns the spec's verified sample (3 earning businesses, 9 recorded orders, gross 29 500 fils, refunds 3 500, largest share 8077 bp).
- `GET /v1/admin/regions/{regionId}/businesses` (listRegionBusinesses) and `GET …/businesses/{businessId}` (getRegionBusiness). Allowed with `region.businesses.verify` OR `region.businesses.suspend` (`AccessService.requireRegionAny`). The list covers every status, newest first, with keyset paging and the latest submission; filters `status`, `verificationStatus` (DRAFT + NEEDS_INFORMATION = "changes requested") and `q` (English/Arabic name or slug, LIKE wildcards escaped). The detail adds `statusReason`, `statusChangedAt`, `statusHistory` (from the audit trail), every submission (its private `evidenceMediaIds` only for `region.businesses.verify`; suspend-only members get an empty list), every branch, and counts (active products, open or appealed reports, unresolved help requests). Read-only; suspend and reinstate stay separate audited commands.
- `GET /v1/reviews/{reviewId}` (getMyReview): the author's own review in any status (including HIDDEN); anyone else gets 404.
- `GET /v1/dev/invitation-inbox/latest?destination=` (getDevInvitationInboxLatest): the twin of the dev OTP inbox, with the same gating (404 unless dev-inbox delivery, `DEMO_FEATURES_ENABLED=true` and not staging/production). It returns the invitation link, token, business and live status.

**Changed**
- Invitation `acceptPath` is now `/business/invite/{token}`. Notice links: campaign invitation → `/business/{businessId}/campaigns/{participationId}`, data export ready → `/account#privacy`.
- `Order` gains `createdAt`, `paymentMethod` (from the sale snapshot) and `reviewId` (the buyer's own review; `canReview` stays for an unreviewed completed order).
- Guide tools pass Arabic names to the model: `nameAr` on route stops, `countsAt: [{name, nameAr?}]` on challenges, `passportChallenges: [{title, titleAr?}]` on place details.
- Abuse limits are configurable, with the same defaults: `RATE_LIMIT_OTP_REQUEST_PER_IDENTIFIER` (5/15 min), `_OTP_REQUEST_PER_IP` (30/15 min), `_OTP_VERIFY_PER_IP` (60/15 min), `_GUEST_SESSION_PER_IP` (120/h), `_AI_GUIDE_PER_SESSION_MINUTE|HOUR` (8, 60), `_AI_GUIDE_PER_IP_MINUTE|HOUR` (30, 300). They are documented in `.env.example` and `infrastructure/compose/staging.env.example`, with suggested finals-day values for a venue where everyone shares one IP.
- Demo fixtures: the operator also gets `region.analytics.read`, `campaigns.finance`, `fulfillment.read`, `support.manage` and `marketing.send`. The seed's region membership insert now merges grants (`ON CONFLICT DO UPDATE`, a union that keeps manual extras and does nothing when nothing is new). This was checked on a temporary table only; the local demo DB was not reseeded.
- The reconciliation-case endpoints were already in the contract (`listReconciliation`, `recheckPayment`, `refundUnappliedCapture`), so nothing changed there.

**Evidence** (in band): new `impact.spec.ts` (5), `admin-businesses.spec.ts` (4), dev invitation inbox in `dev-otp-inbox.spec.ts` (+2), `reviews.spec.ts` (+1), `guide.spec.ts` (+1), `auth.spec.ts` (+1, configurable limits), and unit tests `impact-report.spec.ts`, `templates.spec.ts`, `guide-limits.spec.ts` and `app-config.spec.ts` (+2). `typecheck` and `lint` are clean. Test responses are checked against the contract schemas by `tests/support/contract.ts`. Related suites still pass in band: auth, orders-receipts, memberships, notifications, businesses, admin-moderation, analytics, campaigns (8 suites, 111/111), guide 13/13, dev-otp-inbox 4/4, reviews. Two guide route tests used to fail after 21:00 Dubai time, because the stall fixture closes then. They now open their stalls all day.

## 10. backend-A additions for the finals UI (15 Dec 2026, branch `feat/liwa-complete`)

Items A1–A11 of the Phase 3 plan plus biz-core G2/G3/G5/G6/G7. All additive; every new operation and field is in `openapi.yaml` (SHA256SUMS **not** regenerated by this change: the lead regenerates it once both backend agents are done). Deviations and extras are listed under "backend-A implementation notes" in the Phase 3 `_backend-additions.md`.

**Before restarting the local API:** run `pnpm db:migrate` (new migration `0610_product_moderation.sql`: `products.moderation_hidden`, `moderation_reason`, `moderated_at`).

**New endpoints**
- `GET /v1/posts/{postId}` (getPublicPost, public, 60 s): a feed item; status `PUBLISHED` or `EXPIRED`; drafts, scheduled, unpublished, moderation-hidden posts and posts of non-verified businesses are 404.
- `GET /v1/features` (getFeatures, public, 30 s): `{aiGuide, aiDrafts}` booleans.
- `GET /v1/me/follows/{businessId}` (getFollowStatus): `{following}`.
- `POST /v1/me/notifications/read-all` (markAllNotificationsRead): `{updated}`.
- `GET /v1/businesses/{id}/management/reviews?unanswered&cursor&limit` (listManagedReviews, `reviews.reply`, no-store): PUBLISHED and HIDDEN reviews with `reply: {body, repliedAt} | null`; page `unansweredCount`.
- `GET /v1/me/visit-checkins/{checkinId}` (getMyVisitCheckin): the caller's own check-in only.
- `GET /v1/businesses/{id}/branches/{branchId}/exceptions?from&cursor&limit` (listBranchExceptions, `branches.read` in branch scope) and `DELETE …/exceptions/{localDate}` (removeBranchException, `branches.write`, audited `branch.exception.removed`, 422 `DATE_IN_PAST`, 404 when none).

**Changed responses**
- Business: `logo`/`cover` (PublicMedia or null) on getBusiness, getManagedBusiness and the owner's commands; ids are validated (422 `MEDIA_NOT_ATTACHABLE`).
- Feed: optional `businessId`; every public post carries `business {id, name, slug}`.
- Map locations: `isOpenNow` is always a boolean.
- Notifications: page `unreadCount`; `sender {type, id, name}` on marketing notices (null otherwise). New transactional notice `review.replied` (first reply to a published review, en/ar, link `/businesses/{id}#reviews`).
- Visit challenge: `url` = `${PUBLIC_APP_BASE_URL}/visit#<token>`.
- Memberships: `member {displayName, contactHint}` with a masked contact (email preferred). Invitations: `role`, effective `permissions`, `allBranches`, `branchIds`, masked `destinationHint`, `createdAt`.
- Products: managed `moderation {hidden, reason} | null`; public product cache 10 s.

**Behaviour changes to know**
- A `moderation.decided` HIDE of a PRODUCT (consumer `products.moderation-decisions`) hides it everywhere public: product reads, discovery category match, guide, feed promotions; new posts cannot promote it (`PRODUCT_NOT_LINKABLE`); `getSellableVariants` reports it `active: false` (`moderationHidden: true`), so it cannot be quoted or bought. RESTORE undoes it; the merchant's status and version are never touched.
- Putting a product on sale needs an active option: PATCH to ACTIVE or create with ACTIVE → 422 `NO_ACTIVE_VARIANTS`.
- `submit-verification` needs at least one APPROVED document/photo uploaded by the business (422 `EVIDENCE_NOT_AVAILABLE`, details name the bad ids or `reason: REQUIRED`). `demo-story.mjs` and the business app already upload a document first.

**Evidence** (all in band): new `storefront-feed-additions.spec.ts` (5), `visitor-engagement-additions.spec.ts` (6), `merchant-workspace-additions.spec.ts` (6), `guide.spec.ts` (+1, feature flags); updated products, businesses, admin-businesses, admin-moderation, discovery, live-liwa, memberships and visits specs for the new rules and fields. Passing: products + businesses 28/28, admin-businesses + admin-moderation 15/15, discovery + live-liwa 23/23, memberships + visits 19/19, guide + reviews 22/22, notifications + follows-consents 21/21, media + access 17/17, checkout 22/22, unit specs of the touched features 18/18. `typecheck` and `lint` are clean.

## 11. backend-B additions for the finals UI (15 Dec 2026, branch `feat/liwa-complete`)

Items B1–B12 of the Phase 3 plan, plus the backend-B lines of `_requests/backend.md`. Everything is additive: every new operation and field is in `openapi.yaml`, and new fields are optional. No migration is needed. SHA256SUMS is **not** regenerated (the lead does that once both backend agents are done). Deviations and extras are listed under "backend-B implementation notes" in the Phase 3 `_backend-additions.md`.

**New endpoints**
- `GET /v1/businesses/{id}/checkouts?status&source&branchId&cursor&limit` (listBusinessCheckouts, `checkout.read`, branch-scoped): recent checkouts, newest first; `source` defaults to `IN_STORE`; lapsed OPEN holds are expired on read.
- `POST /v1/checkouts/{id}/receipt-claim` (issuePayerReceiptClaim, Idempotency-Key, sensitive replay): the guest bound as payer of a PAID checkout gets the one-time `ReceiptClaimProof`. A signed-in payer or a claimed purchase gets 409 `RECEIPT_ALREADY_CLAIMED`; anyone else gets 404. Audited `receipt.claim_issued_to_payer` without the secret.
- `GET /v1/reward-redemptions/{id}` (getMyRedemption, owner) and `GET /v1/businesses/{id}/reward-redemptions/{id}` (getBusinessRedemption, `rewards.redeem`): status and reward summary, never the proof. A lapsed RESERVED proof reads `EXPIRED`.
- `GET /v1/admin/regions/{r}/campaigns/{id}/readiness` (getCampaignReadiness, `region.campaigns.manage`, no-store): the live publication checklist publishCampaign enforces.

**Changed responses**
- Checkout: `branchDisplayName` (null for a Liwa Box). Merchant views add `payer {bound, boundAt}`; confirm-manual-payment and a merchant cancel now answer with the merchant view. CheckoutLink: `branchDisplayName`.
- Order: `branchId` on all views. Merchant views add order and line `refundableMinor`, computed with the refund workflow's own allocation rules (open refunds count as used; 0 when disputed or not captured), and, for BOX children, `box {campaignId, payoutMinor}`. `listMerchantOrders` accepts `channel=IN_STORE|ONLINE|BOX`. `canReview` is omitted for members and owners of the business.
- Receipt: `paymentMethod`, `branchName`; `refunds[]` add `reason` and `confirmedAt`.
- Redemption: `reward {title, kind}` from the grant's frozen terms.
- Offer (managed views): `usage {applied, reserved}` across all versions.
- Newsletter: `delivery {sent, failed, suppressed}` once sending started.
- Participation lists: `campaign {name, kind, status, startsAt, endsAt}` and `businessName`. Settlement: `businessName`, `orderReference`, `orderGroupReference`. PublicCampaign: `remainingBoxes`, `soldOut` for capped BOX campaigns.

**Behaviour changes to know**
- `activateMerchantReward` without a linked challenge → 422 `REWARD_NEEDS_CHALLENGE` (`details: [{field: 'challengeId'}]`). Active rewards are untouched; the demo fixture reward is linked.
- The demo payment simulator refuses a second outcome for a finished attempt (409 `PAYMENT_STATE_CONFLICT`). Before this, FAILED then SUCCEEDED left the attempt SUCCEEDED on an OPEN checkout (as a reconciliation case).
- `smoke-demo.mjs` checks the QR `checkoutUrl`:
  - it must start with `<origin>/pay#`, where the origin is `EXPECT_PUBLIC_ORIGIN` or a non-loopback base URL;
  - on a local loopback run it checks the shape only.
- demo-fixtures.json: the operator also gets `region.payments.refund`. This takes effect on the next demo re-seed (the lead's step).

**Evidence** (all `--runInBand`):
- New specs:
  - `merchant-sale-views.spec.ts` (7, B1–B7);
  - `newsletters-delivery.spec.ts` (2, B11).
- Updated specs:
  - rewards (+1 test, B8/B9 shapes);
  - offers (+1, B10);
  - campaigns (+2, B12 and readiness);
  - liwa-box (+1 box payout/channel; G4 on the sold-out race);
  - payments (+1, simulator);
  - settlements (display fields).
- Passing:

  | Spec | Result |
  |---|---|
  | merchant-sale-views | 7/7 |
  | rewards | 13/13 |
  | newsletters-delivery | 2/2 |
  | offers | 17/17 |
  | campaigns | 27/27 |
  | liwa-box | 23/23, then the 2 changed tests again after G4 |
  | checkout | 22/22 |
  | orders-receipts | 11/11 |
  | payments | 24/24 |
  | refunds | 16/16 |
  | challenges | 11/11 |
  | online-orders | 11/11 |
  | notifications | 14/14 |
  | settlements | 21/21 |
  | demo-wallet + settlements | 35/35 |
  | reviews | 8/8 |
  | box-economics | 17/17 |
  | unit specs of the touched features | 13/13 |

- `typecheck` and `lint` are clean.
