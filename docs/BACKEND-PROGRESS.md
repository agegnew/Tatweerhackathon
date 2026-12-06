# Backend progress — M0 to M3 (Agegnew)

**Snapshot:** 6 December 2026, Asia/Dubai. Branch `be/m0-m3-backend` (local only, not pushed). Implementation mode: **simulator** for payments, the dev inbox for OTP, and local storage for media. No live provider is connected (D-003).

This file tracks the backend as built. The v1.0 documentation package (`docs/Liwa-Documentation-v1.0/`) is left unchanged so its `SHA256SUMS.txt` still verifies. Copy the statuses below into `22-PROGRESS.md` when the team updates the package.

## 1. How to run and verify

```bash
docker compose up -d                     # PostGIS 17 on 127.0.0.1:5544
pnpm install --frozen-lockfile
cd backend
pnpm db:migrate                          # versioned SQL migrations (checksummed, advisory-locked)
pnpm demo:reset                          # wipes app data and seeds the synthetic Liwa demo world (guarded: local/demo/test only)
pnpm dev                                 # API on :4000, outbox worker + jobs in-process
pnpm smoke:demo                          # live HTTP smoke: discovery → OTP login → QR checkout → claim → cash → order → stamp → receipt
pnpm typecheck && pnpm lint && pnpm test # unit + integration suites on real PostgreSQL (one disposable DB per spec file)
```

Demo users sign in by email OTP (for example `cashier@example.invalid` or `visitor@example.invalid`). In local/demo mode the code can be read from `GET /v1/dev/otp-inbox/latest?destination=<email or phone>`. That endpoint returns 404 unless `OTP_PROVIDER=dev-inbox`, `DEMO_FEATURES_ENABLED=true` and the environment is not staging or production.

## 2. Evidence

**Test suites**
- There are 28 integration spec files plus unit specs, about 408 test cases in total.
- The last complete full-suite run on the integrated branch passed **319/319 (30 suites)** at `d650e61`, after the sale-loop merge.
- Each later slice was verified by a full-suite run on its own branch: support cases 346/346, refunds 339/339, offers and online orders 355/355. After merging, the overlapping specs were re-run on the integrated branch: payments, checkout, offers and online orders, 72/72.
- **Pending:** a final full-suite run on the fully integrated tip. The machine ran critically low on memory, so the run was stopped. Re-run `pnpm test` (or `pnpm exec jest --runInBand` on a constrained machine).

**Other checks**
- `pnpm typecheck` and `pnpm lint` are clean on the integrated tip.
- The live smoke test `pnpm smoke:demo` passed against the running API with the demo seed, including a passport stamp awarded by the outbox worker.
- An independent review of the money path and security core found no critical issues. All five medium/low findings were fixed with tests:
  - CSRF is now bound to the session that authorises the request.
  - Development secrets are refused on staging and demo.
  - Provider attempts stranded by an outage are resumed.
  - A success webhook that matches no known attempt is retried while it is recent, then quarantined.
  - A provider status check must report amount, currency and destination before a success is applied.

**OpenAPI coverage:** 153 of 189 operations are implemented. The 36 remaining are all outside M0–M3:
- P2 campaigns and box (BE-029–031)
- settlements (BE-032)
- the demo wallet (BE-033)
- reports (BE-034)
- AI drafts (BE-040)
- platform region grants
- `requestPrivacyAction` (BE-036)

## 3. Task status

| ID | Task | Status | Notes |
|---|---|---|---|
| BE-001 | Workspace and configuration | IN_REVIEW | NestJS 11 / TS 5.9 / pnpm. Validated env refuses simulator, dev inbox and dev secrets in production, and dev secrets on staging/demo. |
| BE-002 | Migration foundation | IN_REVIEW | Versioned SQL with checksums (CRLF-normalised) and an advisory lock. Test DBs are cloned from a template named by the migrations fingerprint. |
| BE-003 | OTP auth and sessions | IN_REVIEW | Opaque hashed sessions; CSRF bound to the authorising session; step-up / recent auth. |
| BE-004 | Business/branch/region permissions | IN_REVIEW | `AccessService`: 404 for non-members, 403 for missing permission. Invitations: hashed one-time token, grant limits, financial permissions owner-only, last OWNER protected. |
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
| BE-038 | Security and reliability gates | IN_PROGRESS | Race, replay and forgery tests per slice plus an independent review. Final full-suite run pending (see §2). |
| BE-039 | Fixtures and demo reset | IN_REVIEW | `pnpm demo:seed` / `demo:reset` (guarded, idempotent); `pnpm smoke:demo`; dev OTP inbox. |
| BE-029–034, BE-036, BE-037, BE-040 | M4 / operations | TODO | Outside the M0–M3 scope. |

"IN_REVIEW" means implemented with automated acceptance evidence but not yet exercised through Nati's frontend. Per `20-BACKEND-TASKS.md`, DONE requires the integrated journey (INT-00x).

## 4. Things the frontend needs to know

**Contract anchor defects.** In `api/openapi.yaml` a shared YAML anchor turns some booleans into `const: true`. The backend returns and accepts real booleans for:
- `Consent.granted` / `ConsentInput.granted`
- `Notification.read`
- `HoursInterval.closesNextDay`
- `Review.purchaseRefunded`
- challenge `allowHistoricalStamps`
- visit `confirmed` / `completed`

Fix the anchors before generating clients.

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

**Infrastructure**
- The rate limiter is in-memory (per instance). Use a shared store before running more than one API replica.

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

The next free ranges are 0400 and up, for M4.
