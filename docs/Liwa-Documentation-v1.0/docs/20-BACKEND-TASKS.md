# 20 — Backend and infrastructure tasks (Agegnew, with three by Simeion)

**Owners:** Agegnew, except BE-030, BE-032 and BE-034, which Simeion owns from 6 December 2026 ([team responsibilities §2](17-TEAM-RESPONSIBILITIES.md)). **Status:** as of 6 December 2026, see the index below and [progress](22-PROGRESS.md). **Scope:** all backend, database, APIs, security, integrations and infrastructure. Nati and Simeion own the corresponding UI tasks in [frontend tasks](19-FRONTEND-TASKS.md).

Task numbers are stable identifiers, not execution order. Follow dependencies: for example, outbox and order-finalization foundations are needed before completing manual/provider payment tasks. A dependency on a later number is intentional and is not a cycle. Mocking a dependency can unblock UI development but cannot complete an integrated backend task.

All API paths below are relative to `/v1` unless explicitly noted for infrastructure health. Capability references must be resolved in [the API specification](12-API-SPECIFICATION.md) and `api/openapi.yaml` before implementation. Mutating prices/terms uses the version/If-Match contract; financial/claim/redemption/refund operations require scoped idempotency. These cross-cutting requirements apply even when not repeated in every task.

**Completion evidence:** commit/PR, applicable acceptance/test IDs, environment, result and unresolved limitation. Production-sensitive dependencies use the safe demo assumption in [the decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md); do not invent live credentials, agreements or approvals. Add newly discovered work as BE-041 onward without renumbering existing tasks.

## Task index

| ID | Task | Owner | Priority | Status |
|---|---|---|---|---|
| BE-001 | Bootstrap the backend workspace and configuration | Agegnew | P0 | IN_REVIEW |
| BE-002 | Implement the database migration foundation | Agegnew | P0 | IN_REVIEW |
| BE-003 | Implement OTP authentication and server sessions | Agegnew | P0 | IN_REVIEW |
| BE-004 | Enforce business, branch and region permissions | Agegnew | P0 | IN_REVIEW |
| BE-005 | Implement merchant onboarding and branch lifecycle | Agegnew | P0 | IN_REVIEW |
| BE-006 | Build product, variant and price APIs | Agegnew | P0 | IN_REVIEW |
| BE-007 | Implement inventory, holds and movements | Agegnew | P0 | IN_REVIEW |
| BE-008 | Implement safe media upload and publication | Agegnew | P0 basic; P1 video processing | IN_REVIEW |
| BE-009 | Implement public map and discovery queries | Agegnew | P0 | IN_REVIEW |
| BE-010 | Build authoritative checkout composition and quoting | Agegnew | P0 | IN_REVIEW |
| BE-011 | Implement QR links, payer binding and receipt claims | Agegnew | P0 | IN_REVIEW |
| BE-012 | Record manual cash and external-terminal sales | Agegnew | P0 | IN_REVIEW |
| BE-013 | Integrate the payment adapter and provider sandbox | Agegnew | P0 | IN_REVIEW |
| BE-014 | Implement transactional outbox and event consumers | Agegnew | P0 | IN_REVIEW |
| BE-015 | Implement order finalization, fulfillment and receipts | Agegnew | P0 | IN_REVIEW |
| BE-016 | Implement the persistent passport and purchase stamps | Agegnew | P0 | IN_REVIEW |
| BE-017 | Implement versioned challenges and eligibility | Agegnew | P1 | IN_REVIEW |
| BE-018 | Implement funded rewards and atomic redemption | Agegnew | P1 | IN_REVIEW |
| BE-019 | Implement transaction-linked reviews and seller replies | Agegnew | P0 | IN_REVIEW |
| BE-020 | Implement cancellations, refunds and compensation | Agegnew | P0 | IN_REVIEW |
| BE-021 | Implement visit and experience verification | Agegnew | P1 | IN_REVIEW |
| BE-022 | Implement merchant offers and pricing eligibility | Agegnew | P1 | IN_REVIEW |
| BE-023 | Build Smart Explorer Route planning | Agegnew | P1 | IN_REVIEW |
| BE-024 | Implement Live Liwa, posts and video discovery | Agegnew | P1 | IN_REVIEW |
| BE-025 | Implement after-visit single-merchant ordering | Agegnew | P1 | IN_REVIEW |
| BE-026 | Implement follows and separate communication consent | Agegnew | P1 | IN_REVIEW |
| BE-027 | Implement transactional and consented notifications | Agegnew | P1 | IN_REVIEW |
| BE-028 | Implement Return to Liwa events and future offers | Agegnew | P1 | IN_REVIEW |
| BE-029 | Implement community campaign proposals and consent | Agegnew | P2 | IN_REVIEW |
| BE-030 | Validate box economics and selection constraints | Simeion | P2 | TODO |
| BE-031 | Implement box checkout and merchant child orders | Agegnew | P2 | IN_REVIEW |
| BE-032 | Implement settlement statements and payout simulation | Simeion | P2 | TODO |
| BE-033 | Implement the AirPay wallet demonstration adapter | Agegnew | P2 | IN_REVIEW |
| BE-034 | Implement internal business and community reporting | Simeion | P2; basic evidence queries earlier | TODO |
| BE-035 | Implement administrative verification and moderation | Agegnew | P0 basic; P1 expanded | IN_REVIEW |
| BE-036 | Implement privacy, audit and retention jobs | Agegnew | P0 minimum controls; P1 full requests | IN_REVIEW |
| BE-037 | Implement deployment, backups and observability | Agegnew | P0 | IN_REVIEW |
| BE-038 | Verify transaction security and reliability gates | Agegnew | P0, repeated for P1/P2 changes | IN_REVIEW |
| BE-039 | Create reproducible fixtures and demo reset tooling | Agegnew | P0 | IN_REVIEW |
| BE-040 | Add optional merchant listing and translation drafts | Agegnew | P2 optional | IN_REVIEW |

## Detailed tasks

### BE-001 — Bootstrap the backend workspace and configuration

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/; infrastructure/` |
| Depends on | None |
| Contracts / UI handoff | FE-001, INT-001; architecture and repository structure |
| Status | IN_REVIEW |

**Deliverable:** Create the NestJS/TypeScript workspace, package scripts, pinned supported runtime/dependencies, validated environment configuration and local service wiring. Establish lint/import rules, lockfile and a repeatable clean setup.

**Acceptance criteria:**

- Documented scripts install, build and start a fresh checkout; no generated secret is committed.
- Configuration rejects contradictory production/demo settings; core contains infrastructure rather than feature policy.
- Package names and ports agree with frontend setup; no automatic database schema synchronization.

**Verification:** Build/start from a clean temporary checkout and test invalid required configuration. Review the committed dependency lock and environment example.

### BE-002 — Implement the database migration foundation

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/core/database/; backend/migrations/` |
| Depends on | BE-001 |
| Contracts / UI handoff | 11-DATABASE-DESIGN.md; database/schema.sql |
| Status | IN_REVIEW |

**Deliverable:** Translate the reference schema into explicit versioned migrations. Set up PostgreSQL/PostGIS access with TypeORM data mapping, transaction helpers and consistent money/time conventions.

**Acceptance criteria:**

- A fresh database reaches the required schema; foreign keys, business scopes, money bounds and unique entitlement keys exist.
- Migration execution is controlled and repeatable; schema changes are not performed opportunistically by API replicas.
- Document which invariants require service transactions in addition to SQL constraints.

**Verification:** Migrate a disposable real PostgreSQL/PostGIS instance and exercise representative invalid foreign-key/unique/check inserts. No claim of production migration until reviewed.

### BE-003 — Implement OTP authentication and server sessions

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/auth/; users/; core/security/` |
| Depends on | BE-001, BE-002 |
| Contracts / UI handoff | POST /auth/otp/request, /auth/otp/verify, /auth/logout; GET /me; FE-006 |
| Status | IN_REVIEW |

**Deliverable:** Implement purpose-bound OTP challenges, verification, session issue/revocation, CSRF and secure cookie behavior. Provide a local development adapter and a provider interface.

**Acceptance criteria:**

- OTP consumption is atomic; expiry, attempts and resend limits are enforced without exposing account role/existence.
- Logout/revocation works; no credential is returned for local-storage persistence.
- Production refuses the mock adapter and universal bypass credentials.

**Verification:** T-002, T-003 and T-042 with expiry, replay, concurrent verification, CSRF failure and session revocation.

### BE-004 — Enforce business, branch and region permissions

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/businesses/; regions/; core/guards/` |
| Depends on | BE-002, BE-003 |
| Contracts / UI handoff | 03-ROLES-AND-PERMISSIONS.md; FE-007, FE-045 |
| Status | IN_REVIEW |

**Deliverable:** Implement active memberships, scoped permission resolution, owner/manager/staff assignments, region administrators and permission-aware resource queries. Include invitation and revocation service contracts.

**Acceptance criteria:**

- Every private mutation/read checks resource ownership and active permission; branch restrictions apply at sale/order level.
- No self-escalation or client-supplied role assignment; owner transfer/payout changes use separate restricted actions.
- Revocation affects existing sessions; public DTOs never contain private membership or verification data.

**Verification:** T-003–005 and T-047 using at least two businesses and regions; verify every high-risk controller has an authorization test.

### BE-005 — Implement merchant onboarding and branch lifecycle

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/businesses/; regions/` |
| Depends on | BE-003, BE-004 |
| Contracts / UI handoff | Business and branch APIs; FE-008, FE-009, FE-033 |
| Status | IN_REVIEW |

**Deliverable:** Create business drafts, profiles, permanent/temporary branches, hours and verification submissions. Record decisions, reasons and evidence references without exposing private documents.

**Acceptance criteria:**

- Only VERIFIED active businesses and eligible branches appear publicly; draft editing works before approval.
- Temporary stalls have explicit active windows and timezone-aware hours; suspension affects discovery and new sales.
- Admin moderation cannot silently change prices, ownership or accepted campaign payout terms.

**Verification:** T-001, T-004 and T-047 plus state-transition tests for submit/reject/resubmit/approve/suspend/archive.

### BE-006 — Build product, variant and price APIs

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/products/` |
| Depends on | BE-002, BE-004, BE-005 |
| Contracts / UI handoff | Business products APIs; FE-010, FE-013 |
| Status | IN_REVIEW |

**Deliverable:** Implement seller-owned product/variant records, localized fields, price in fils, publication state, category and media references. Separate editable catalog data from immutable checkout snapshots.

**Acceptance criteria:**

- Server validates positive quantities and money bounds; public responses include only published eligible variants.
- Version/If-Match conflicts prevent silent overwrite; archived products remain referenced by historical receipts.
- Later catalog edits cannot change paid order item names/prices/tax snapshots.

**Verification:** T-006–007; verify cross-business access and concurrent update conflict with real persisted data.

### BE-007 — Implement inventory, holds and movements

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/inventory/` |
| Depends on | BE-002, BE-004, BE-006 |
| Contracts / UI handoff | Inventory capabilities; checkout reservation contract; FE-010 |
| Status | IN_REVIEW |

**Deliverable:** Represent stock per variant/location, immutable adjustments/movements and expiring reservations. Use deterministic row-lock ordering when a basket spans several inventory rows.

**Acceptance criteria:**

- Available stock cannot become negative under concurrent requests; decrement occurs once on finalized sale.
- Expired unpaid holds release once; provider-pending holds use the bounded extension policy.
- Merchant stock adjustments require permission/reason and cannot erase committed/reserved obligations.

**Verification:** T-008, T-012 and T-039 with simultaneous buyers, hold expiry and worker restart. Assert stock and movement totals reconcile.

### BE-008 — Implement safe media upload and publication

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 basic; P1 video processing |
| Target | `backend/src/features/media/; core/storage/` |
| Depends on | BE-001, BE-004, BE-005 |
| Contracts / UI handoff | Upload capability and media status APIs; FE-011, FE-027 |
| Status | IN_REVIEW |

**Deliverable:** Provide constrained signed uploads, metadata validation, quarantine/processing states, safe public renditions and controlled deletion. Start with product photos; add short video processing for the feed.

**Acceptance criteria:**

- Actual file content/size is checked; private/quarantined assets cannot be published by client flag.
- Objects belong to the uploading business and cannot be attached to another merchant without authorization.
- Failed processing and deletion are recoverable; upload keys and shell arguments are not user-controlled.

**Verification:** T-043 with disguised files, oversized data, cross-tenant object references and a failed conversion job.

### BE-009 — Implement public map and discovery queries

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/discovery/; core/maps/` |
| Depends on | BE-005, BE-006 |
| Contracts / UI handoff | GET /regions, /businesses, /businesses/{businessId}, /map/locations; FE-012, FE-013 |
| Status | IN_REVIEW |

**Deliverable:** Provide paginated public business/product discovery, category filters, distance/bounds queries and active branch hours using PostGIS. Preserve a list response for users without location access.

**Acceptance criteria:**

- Query bounds/radius/page sizes are capped; public data projection excludes private records.
- Expired temporary stalls and suspended businesses disappear from new results; cache invalidation follows publication changes.
- Location-free discovery remains usable and does not invent a visitor position.

**Verification:** T-001, T-032 and T-033 with region boundaries, closed branches, expired stalls and coordinate validation.

### BE-010 — Build authoritative checkout composition and quoting

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/airpay/; orders/` |
| Depends on | BE-004, BE-006, BE-007 |
| Contracts / UI handoff | POST /businesses/{businessId}/checkouts; open action; FE-014, FE-015 |
| Status | IN_REVIEW |

**Deliverable:** Create DRAFT sales, compute server totals and open a checkout with immutable item/price/offer/tax snapshots and inventory holds. A checkout is not an unpaid order.

**Acceptance criteria:**

- Client totals are ignored/rejected; currency AED and integer Minor values are consistent. Reject zero-total commerce with `ZERO_TOTAL_USE_REDEMPTION`; do not create a payment, order or stamp for that rejected checkout.
- Opening validates seller/branch availability, stock and applicable terms; expiry and optimistic edits are explicit.
- A paid snapshot cannot be edited; changed purchases require a new sale or the refund flow.

**Verification:** T-006–008 and T-010; compare quoted totals to database snapshot and test reopen/cancel/retry paths.

### BE-011 — Implement QR links, payer binding and receipt claims

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/airpay/; orders/` |
| Depends on | BE-003, BE-010 |
| Contracts / UI handoff | GET /checkout-links/{token}; claim; POST /orders/{orderId}/claim; FE-016, FE-017 |
| Status | IN_REVIEW |

**Deliverable:** Generate opaque hashed expiring QR secrets, bind one authenticated or guest payer session, and implement later verified-account attachment through a separate receipt claim secret.

**Acceptance criteria:**

- Scanning/reloading alone never pays or stamps; another payer cannot seize an active claimed checkout.
- Guest receipt claim requires the one-time secret and verified login; order ID alone cannot grant ownership.
- Tokens are redacted in logs, excluded from analytics and not used as general authentication credentials.

**Verification:** T-009–010 and T-020–021, including simultaneous claims, expired tokens and replay after successful attachment.

### BE-012 — Record manual cash and external-terminal sales

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/payments/; airpay/` |
| Depends on | BE-004, BE-010, BE-011, BE-014, BE-015 |
| Contracts / UI handoff | Manual payment confirmation endpoint; FE-017, FE-018 |
| Status | IN_REVIEW |

**Deliverable:** Allow authorized staff to record received cash or non-integrated terminal payment with the proper evidence label. Finalize payment, order/handover, stock and outbox effects in the defined transaction.

**Acceptance criteria:**

- Only authorized branch staff can confirm; capture amount matches immutable sale total.
- Evidence is MERCHANT_CONFIRMED, with cashier and terminal/reference where applicable; never falsely provider-verified.
- Repeated confirmation is idempotent; unresolved electronic attempts block a competing cash completion.

**Verification:** T-011–013 and T-017; verify one completed order, receipt, inventory movement and resulting entitlement.

### BE-013 — Integrate the payment adapter and provider sandbox

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/payments/; core/integrations/` |
| Depends on | BE-010, BE-011, BE-014, BE-015 |
| Contracts / UI handoff | POST /checkouts/{checkoutId}/payment-attempts; webhook; FE-017 |
| Status | IN_REVIEW |

**Deliverable:** Implement a provider-neutral adapter, deterministic simulator and selected provider sandbox when credentials are available. Verify webhooks, persist attempts/events and provide status reconciliation.

**Acceptance criteria:**

- No browser redirect can mark success; server checks provider reference, amount, currency and merchant account.
- One active attempt per checkout; duplicated/out-of-order events have idempotent business effects.
- Unknown status and late capture follow explicit reconciliation; live mode remains gated by D-003.

**Verification:** T-014–019 and T-042 with success/failure/timeout/signature mismatch/replay/late capture. Record whether evidence is simulator or actual provider sandbox.

### BE-014 — Implement transactional outbox and event consumers

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/core/events/; features/*/events/` |
| Depends on | BE-002 |
| Contracts / UI handoff | Domain event contracts in architecture/API; INT-003 |
| Status | IN_REVIEW |

**Deliverable:** Persist outbox events in the same database transaction as the state change, deliver through a worker, and deduplicate each consumer. Provide retries, dead-letter visibility and safe replay.

**Acceptance criteria:**

- A committed sale cannot lose its passport event when a process stops; an uncommitted sale emits no effective event.
- Consumers track processed event IDs and preserve ordering/aggregate-version checks where required.
- Retry metadata and errors are observable without leaking tokens or payment secrets.

**Verification:** T-019 and T-022 with crashes before/after commit and before acknowledgement. Redelivery changes final business state only once.

### BE-015 — Implement order finalization, fulfillment and receipts

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/orders/` |
| Depends on | BE-002, BE-004, BE-007, BE-010, BE-014 |
| Contracts / UI handoff | Merchant order capabilities and GET /me/orders; FE-017, FE-018, FE-029 |
| Status | IN_REVIEW |

**Deliverable:** Create CONFIRMED merchant orders only after successful payment. Counter cash plus handover may complete atomically; online orders follow preparing/ready/shipped/completed states with evidence.

**Acceptance criteria:**

- Order lifecycle is separate from financial refund state; no unsupported unpaid-order status is added.
- Immutable receipt and monetary/merchant snapshots survive later catalog edits.
- Only defined authorized completion actions can trigger purchase eligibility; one payment cannot create duplicate orders.

**Verification:** T-012, T-015, T-019 and T-023 with invalid transitions, duplicate finalization and delivery/pickup authorization.

### BE-016 — Implement the persistent passport and purchase stamps

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/passport/` |
| Depends on | BE-014, BE-015 |
| Contracts / UI handoff | GET /me/passport; passport.stamp.awarded; FE-019 |
| Status | IN_REVIEW |

**Deliverable:** Create a user passport, append eligible completed-order purchase stamps, preserve history and expose challenge-ready provenance. Online is a channel attribute, not a second stamp for one order.

**Acceptance criteria:**

- Exactly one eligible purchase stamp per merchant order/program; no stamp on QR scan or merely paid-but-unfulfilled online order.
- Guests receive the entitlement only after safe attachment; replay does not duplicate it.
- Persistent collection remains while individual challenges/rewards may expire; reversal is an explicit retained record.

**Verification:** T-021–025; inspect unique keys and event consumers under duplicate delivery and guest-claim races.

### BE-017 — Implement versioned challenges and eligibility

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/passport/` |
| Depends on | BE-016, BE-005 |
| Contracts / UI handoff | GET /challenges; passport challenge views; FE-020 |
| Status | IN_REVIEW |

**Deliverable:** Define merchant/community challenge versions, eligible stamp evidence, date windows, distinct-merchant/location counts and completion conditions. Freeze terms when participation begins.

**Acceptance criteria:**

- Visit/purchase/experience evidence is distinct; high-value challenges can require provider-verified evidence.
- One qualifying event may advance distinct allowed challenges but cannot duplicate a grant for one challenge/version.
- Historical eligibility can be recomputed against original terms after refunds.

**Verification:** T-022, T-024–025, T-030 and T-048; include local-day/date boundaries and changed-but-versioned terms.

### BE-018 — Implement funded rewards and atomic redemption

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/rewards/` |
| Depends on | BE-016, BE-017, BE-022 |
| Contracts / UI handoff | GET /me/rewards; reserve/confirm redemption; FE-021 |
| Status | IN_REVIEW |

**Deliverable:** Create merchant-owned reward definitions and grants with stock/budget limits; reserve briefly, confirm at an authorized branch, expire/release safely and revoke unspent dependent grants after refunds.

**Acceptance criteria:**

- AVAILABLE/RESERVED/REDEEMED/EXPIRED/REVOKED transitions are enforced and auditable. Free PRODUCT/EXPERIENCE benefits use this dedicated redemption flow without fictitious payment, commerce order or purchase stamp.
- Simultaneous redemption cannot spend one grant or sponsor budget twice.
- Already-spent benefits affected by refund become a case, not an automatic customer debt or unauthorized charge.

**Verification:** T-028–029 and T-048 with expiry races, repeated staff confirmations and exhausted reward inventory.

### BE-019 — Implement transaction-linked reviews and seller replies

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/reviews/` |
| Depends on | BE-003, BE-004, BE-015 |
| Contracts / UI handoff | POST /orders/{orderId}/reviews; review/reply resources; FE-022 |
| Status | IN_REVIEW |

**Deliverable:** Allow a purchaser to review their completed merchant order once, edit under policy, and receive an owner reply. Preserve moderation/report history and accurate payment-evidence labels.

**Acceptance criteria:**

- No order owner mismatch or duplicate review; merchant cannot erase criticism.
- Refunds update purchase status but do not automatically delete truthful reviews.
- Public review DTO excludes contact/address information and safely renders content.

**Verification:** T-004, T-027 and abuse cases for forged order IDs, owner deletion attempts and reported content.

### BE-020 — Implement cancellations, refunds and compensation

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/src/features/orders/; payments/; passport/` |
| Depends on | BE-012, BE-013, BE-015, BE-016 |
| Contracts / UI handoff | POST /businesses/{businessId}/orders/{orderId}/refunds; FE-023 |
| Status | IN_REVIEW |

**Deliverable:** Cancel unpaid checkouts safely; record line-based partial/full refunds through the appropriate payment adapter/manual evidence; recompute stock and loyalty effects using original sale terms.

**Acceptance criteria:**

- Confirmed refunds cannot exceed captured/remaining amounts even concurrently; pending refunds do not pretend money was returned.
- Stock restocking is a separate condition-aware action; refunding a consumed item does not invent inventory.
- Qualification is recalculated; review retained; dependent reward events support later BE-018 consumption.

**Verification:** T-024–027 and T-048, including provider refund failure, duplicate callback, partial threshold preservation and spent-reward cases.

### BE-021 — Implement visit and experience verification

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/passport/; businesses/` |
| Depends on | BE-004, BE-016, BE-017 |
| Contracts / UI handoff | Visit/experience capability contracts; FE-024 |
| Status | IN_REVIEW |

**Deliverable:** Provide rotating staff challenges or explicit staff confirmation for physical visits and completed experiences. Make location assistance optional and record verification provenance.

**Acceptance criteria:**

- Default visit cap is once per customer/location/local day; Asia/Dubai boundaries are consistent.
- GPS/QR possession alone cannot create purchase proof or unlimited valuable rewards.
- Camera/location denial has a controlled alternative; suspicious patterns remain auditable.

**Verification:** T-030 and T-032 with repeated claims, midnight boundaries, denied location and staff scope misuse.

### BE-022 — Implement merchant offers and pricing eligibility

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/promotions/` |
| Depends on | BE-004, BE-006, BE-007, BE-010 |
| Contracts / UI handoff | Merchant offer APIs and quote integration; FE-025 |
| Status | IN_REVIEW |

**Deliverable:** Support the documented percentage/fixed/BOGO/bundle/returning-customer/passport offer types with duration, SKU scope, minimum spend, caps, funding and explicit no-stacking default.

**Acceptance criteria:**

- Every discount is computed server-side and snapshotted; caps/stock are reserved atomically.
- Merchant controls their offer; admin cannot force a price reduction.
- Expired/ineligible offers return reason codes; box campaigns do not inherit ordinary discounts accidentally.

**Verification:** T-007 and T-031 plus integer allocation properties, overlapping offer selection and last-redemption race.

### BE-023 — Build Smart Explorer Route planning

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/routes/; core/maps/` |
| Depends on | BE-009 |
| Contracts / UI handoff | POST /routes/preview; FE-026 |
| Status | IN_REVIEW |

**Deliverable:** Create a bounded itinerary using selected interests, available time, budget, start point, opening windows and travel estimates. Use a map-provider adapter and explicit estimate/fallback fields.

**Acceptance criteria:**

- Proposed stops are active and feasible within configured assumptions; no claim of exact live travel time without provider evidence.
- Unavailable map service or denied GPS supports manual start/list suggestions.
- Selection can include passport opportunities without imposing a purchase or collecting raw movement history.

**Verification:** T-032–033 with closing times, distant branches, no eligible stops and service timeout. Review sensible results on curated Liwa fixtures.

### BE-024 — Implement Live Liwa, posts and video discovery

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/live-liwa/; discovery/; media/` |
| Depends on | BE-004, BE-008, BE-009, BE-022 |
| Contracts / UI handoff | GET /feed and merchant post resources; FE-027 |
| Status | IN_REVIEW |

**Deliverable:** Publish merchant-controlled videos, announcements, timed offers and local activity with moderation, pagination and deterministic discovery rules.

**Acceptance criteria:**

- Posts have explicit start/end/publication state; expired or suspended content leaves active feeds.
- Product/offer links resolve only to authorized published resources.
- Promotion labeling/ranking is transparent; no fabricated reviews, engagement or paid placement hidden as organic order.

**Verification:** T-034 and T-043; verify cache invalidation, failed media processing, empty feed and cross-business edits.

### BE-025 — Implement after-visit single-merchant ordering

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/orders/; airpay/` |
| Depends on | BE-006, BE-007, BE-010, BE-013, BE-015, BE-020, BE-022 |
| Contracts / UI handoff | POST /orders returns OrderIntent; GET /me/orders; FE-028, FE-029 |
| Status | IN_REVIEW |

**Deliverable:** Prepare a server-quoted checkout for a single seller online cart, with permitted delivery/pickup details and later fulfillment. Actual merchant order creation occurs only after successful payment.

**Acceptance criteria:**

- Response is OrderIntent containing checkout and quoteId, not a fabricated CONFIRMED unpaid order.
- Address/serviceability/fees are displayed before explicit payment; unsupported delivery is unavailable.
- Completion grants the ordinary purchase stamp with ONLINE channel; online buying never asserts a physical visit.

**Verification:** T-007–008, T-023–026 and T-044; demonstrate repeat purchase, failed delivery/cancellation and stock changes before payment.

### BE-026 — Implement follows and separate communication consent

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/users/; notifications/; discovery/` |
| Depends on | BE-003, BE-005 |
| Contracts / UI handoff | GET/modify /me/follows and /me/consents; FE-030 |
| Status | IN_REVIEW |

**Deliverable:** Store followed businesses independently from marketing preferences. Record channel, business/region, purpose/version, source and timestamp for explicit opt-ins/withdrawals.

**Acceptance criteria:**

- Signup, purchase, review and follow do not implicitly subscribe marketing.
- Unfollow and unsubscribe have distinct clear behavior; withdrawal is effective for queued sends.
- Merchants cannot access other businesses' audiences or export universal visitor contacts.

**Verification:** T-035–036 and T-004; inspect the saved consent record and verify no send is authorized by a follow alone.

### BE-027 — Implement transactional and consented notifications

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/notifications/; core/integrations/` |
| Depends on | BE-014, BE-026 |
| Contracts / UI handoff | GET /me/notifications; channel delivery adapters; FE-031 |
| Status | IN_REVIEW |

**Deliverable:** Deliver receipts/order updates through operational channels and newsletters/merchant offers through separately permitted marketing channels. Support in-app inbox, retries, send-time checks and unsubscribe.

**Acceptance criteria:**

- Message dedupe prevents duplicate receipts/campaign sends; marketing checks current consent before dispatch.
- Provider failure retries within bounds without replaying a business transaction.
- Demo/CI does not send to real unapproved recipients; sender, purpose and unsubscribe are clear.

**Verification:** T-019 and T-035–036 with worker retry, withdrawn consent, failed provider and duplicate event delivery.

### BE-028 — Implement Return to Liwa events and future offers

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P1 |
| Target | `backend/src/features/discovery/; live-liwa/` |
| Depends on | BE-004, BE-005, BE-024, BE-026 |
| Contracts / UI handoff | GET /events; merchant/admin event resources; FE-032 |
| Status | IN_REVIEW |

**Deliverable:** Publish dated experiences, seasonal activity and returning-visitor offers with location, organizer, capacity/booking information and validity. Keep event discovery separate from unbuilt ticketing.

**Acceptance criteria:**

- Only authorized business/region organizers publish; past/cancelled events are accurately labeled.
- Offers retain merchant consent and eligibility; no automatic marketing subscription.
- External booking/contact links are clearly identified; an event listing is not a confirmed reservation.

**Verification:** T-033–036 with changed dates, cancellation, disabled organizer and both EN/AR display fields.

### BE-029 — Implement community campaign proposals and consent

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P2 |
| Target | `backend/src/features/campaigns/` |
| Depends on | BE-004, BE-005, BE-006, BE-007, BE-022 |
| Contracts / UI handoff | Admin region campaign APIs; merchant campaign invitations; FE-034, FE-035 |
| Status | IN_REVIEW |

**Deliverable:** Build versioned campaign setup, invitations, merchant product/quantity selection and explicit per-unit payout acceptance. Track proposal, readiness, publish/pause/end states.

**Acceptance criteria:**

- No merchant/product participates without accepted current terms; changing financial terms requires renewed acceptance.
- Owner/delegated authority is checked; admin cannot accept on behalf of a merchant.
- Remaining allocation can be reduced only without violating existing reserved/paid obligations.

**Verification:** T-037 and T-047 with rejected invitations, stale version acceptance, unauthorized manager and post-publication edits.

### BE-030 — Validate box economics and selection constraints

| Field | Value |
|---|---|
| Owner | Simeion |
| Priority | P2 |
| Target | `backend/src/features/box-economics/` (own module; reads campaign terms through the campaigns module’s exported services) |
| Can start before dependencies | Pure validator and exhaustive basket tests on fixtures before BE-029 lands; wire it to campaign tables afterwards |
| Depends on | BE-029, BE-007 |
| Contracts / UI handoff | POST /campaigns/{campaignId}/quote; FE-036 |
| Status | TODO |

**Deliverable:** Implement exact item count, eligible SKUs, quantity/shop limits and a conservative or exact worst-case cost check covering payouts, configured fees/tax/packing/delivery and committed subsidy.

**Acceptance criteria:**

- Every allowed basket is financially covered; average profitability cannot approve a campaign.
- Actual quote revalidates limits, stock and funding; pricing example AED 200 is configuration, not hardcoded promise.
- Integer customer allocation and contractual merchant payout are separate and reproducible.

**Verification:** T-038–040; enumerate small eligible catalogues and compare every allowed basket to the algorithm; test funding withdrawal and highest-cost combinations.

### BE-031 — Implement box checkout and merchant child orders

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P2 |
| Target | `backend/src/features/liwa-box/; orders/; inventory/` |
| Depends on | BE-025, BE-029, BE-030 (Simeion), BE-014 |
| Contracts / UI handoff | POST /campaigns/{campaignId}/orders returns OrderIntent; FE-036, FE-037 |
| Status | IN_REVIEW |

**Deliverable:** Prepare a campaign checkout, reserve multi-merchant stock/funding atomically and create grouped merchant child orders only after payment. Track declared hub/pickup or split fulfillment.

**Acceptance criteria:**

- Failed reservation rolls back the whole preparation; no partially funded box checkout.
- Each merchant sees only their child items and necessary fulfillment data; no unapproved substitution.
- At most one eligible purchase stamp per completed merchant child, never ten stamps merely for ten items.

**Verification:** T-039–040 plus duplicate payment finalization, partial fulfillment failure, child refunds and authorized hub access. Delivery is visibly simulated until D-005 is resolved.

### BE-032 — Implement settlement statements and payout simulation

| Field | Value |
|---|---|
| Owner | Simeion |
| Priority | P2 |
| Target | `backend/src/features/settlements/` (own module; reads campaign, order and refund data through exported services) |
| Can start before dependencies | Statement model, rounding and adjustment rules for single-merchant orders and refunds before BE-031 lands; add merchant child orders afterwards |
| Depends on | BE-020, BE-031 |
| Contracts / UI handoff | Merchant/admin settlement capability; FE-037 |
| Status | TODO |

**Deliverable:** Maintain campaign payable statements, agreed product payouts, sponsor contributions, fees and refund adjustments. Provide reconciled simulated payout statuses without initiating live transfers.

**Acceptance criteria:**

- Statements reconcile to immutable accepted terms and completed/refunded child orders.
- No equal-split shortcut substitutes for per-item agreements; changes append adjustments.
- All simulated payouts are labeled; real release/holding of funds remains disabled until D-003/D-006 arrangements are approved.

**Verification:** T-040 and reconciliation tests for partial refund before/after simulated payout, rounding and missing contribution. Verify no live transfer endpoint is exposed.

### BE-033 — Implement the AirPay wallet demonstration adapter

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P2 |
| Target | `backend/src/features/payments/; airpay/` |
| Depends on | BE-010, BE-013, BE-020 |
| Contracts / UI handoff | Demo wallet capability; FE-038 |
| Status | IN_REVIEW |

**Deliverable:** Provide a clearly separated demo-unit wallet with an auditable balanced ledger, atomic spend/refund and seeded funds. It demonstrates the intended experience without accepting deposits or transferring real money.

**Acceptance criteria:**

- Double spend/negative available balance prevented; idempotent payment/refund effects reconcile.
- Demo funding has an explicit synthetic source; no cash/card top-up or withdrawal is presented as real.
- Production refuses demo minting/ledger mode; a real provider wallet requires separate D-003 implementation.

**Verification:** T-041–042 with simultaneous spend, insufficient balance, duplicate transfer/refund and production configuration refusal.

### BE-034 — Implement internal business and community reporting

| Field | Value |
|---|---|
| Owner | Simeion |
| Priority | P2; basic evidence queries earlier |
| Target | `backend/src/features/analytics/` |
| Depends on | BE-015, BE-016, BE-020, BE-026 |
| Contracts / UI handoff | Business/admin report capabilities; FE-039 |
| Status | TODO |

**Deliverable:** Aggregate completed sales, repeat customers, order value/refunds, stamp/redemption activity and campaign participation with environment/evidence filters. Provide bounded authorized exports.

**Acceptance criteria:**

- Sandbox totals never appear as real economic impact; gross/net/refunded amounts have defined denominators.
- Merchant sees own metrics; region admin sees permitted aggregates, not universal customer contacts.
- No customer Personal Impact Score or charity framing is introduced.

**Verification:** Reconcile reports to seeded raw orders, refunds and manual/provider evidence. Verify time-zone grouping, distinct customers and cross-scope denial.

### BE-035 — Implement administrative verification and moderation

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 basic; P1 expanded |
| Target | `backend/src/features/businesses/; media/; reviews/; regions/` |
| Depends on | BE-004, BE-005 |
| Contracts / UI handoff | Region-scoped admin APIs; FE-033 |
| Status | IN_REVIEW |

**Deliverable:** Provide queues for merchant verification, reported content and appeals, with reasoned decisions, suspension effects and audit references. Separate operational controls from merchant-owned commercial terms.

**Acceptance criteria:**

- Admin cannot approve another region without assignment or mutate seller prices/payouts.
- Suspension blocks new discovery/sales while preserving existing orders/refund support.
- Reported negative reviews are evaluated under policy, not removed on owner demand.

**Verification:** T-004, T-027 and T-047 with approval rejection, self-interest cases, suspension during active checkout and appeal history.

### BE-036 — Implement privacy, audit and retention jobs

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 minimum controls; P1 full requests |
| Target | `backend/src/core/audit/; features/users/; notifications/` |
| Depends on | BE-003, BE-004, BE-014 |
| Contracts / UI handoff | Security/privacy contracts; FE-030 |
| Status | IN_REVIEW |

**Deliverable:** Record sensitive state changes and support access; implement account data requests, consent deletion and configurable retention/anonymization jobs based on D-011.

**Acceptance criteria:**

- Logs/audit omit secrets and unnecessary PII; ordinary app code cannot rewrite audit history.
- Export/request scope is the verified user or permitted merchant operational data.
- Deletion respects resolved transaction-retention requirements and prevents future marketing; caches/media/jobs are addressed.

**Verification:** Review sampled logs for QR/OTP leakage; exercise user request authorization and staged deletion against synthetic data. Do not claim a legal retention period before D-011.

### BE-037 — Implement deployment, backups and observability

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `infrastructure/; backend/src/core/health/; config/` |
| Depends on | BE-001, BE-002 |
| Contracts / UI handoff | 16-DEPLOYMENT.md; /health/live, /health/ready; INT-007 |
| Status | IN_REVIEW |

**Deliverable:** Create Docker/CI configuration, release scripts, safe environment validation, health checks, structured metrics/logs, backups and a documented rollback/restore path.

**Acceptance criteria:**

- Fresh staging deploy is reproducible and required secrets remain server-side.
- Migrations run once; private dependencies are not publicly exposed; demo endpoints unavailable in production.
- Backup restores into isolation; payment/outbox reconciliation is checked before external effects resume.

**Verification:** T-042 and T-046 plus clean deploy/rollback rehearsal and missing-dependency readiness behavior.

### BE-038 — Verify transaction security and reliability gates

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0, repeated for P1/P2 changes |
| Target | `backend/tests/; features/*/tests/` |
| Depends on | BE-004, BE-012, BE-013, BE-016, BE-020 |
| Contracts / UI handoff | 15-TESTING.md T-001..048; FE-042; INT-003/004/007 |
| Status | IN_REVIEW |

**Deliverable:** Run the required adversarial integration/concurrency tests and resolve concrete defects in tenant isolation, payment, stock, claims, refunds and passport effects.

**Acceptance criteria:**

- Required P0 scenarios pass against actual PostgreSQL; simulation boundaries are documented.
- No duplicate charge/order/stamp/stock movement after replay/crash; unknown payment is recoverable.
- Test evidence includes environment/command/commit; unresolved required failures block release.

**Verification:** Execute the applicable test catalogue, inspect persisted effects and capture a concise evidence report. Avoid replacing meaningful assertions with implementation mocks.

### BE-039 — Create reproducible fixtures and demo reset tooling

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P0 |
| Target | `backend/seeds/; backend/tests/fixtures/; infrastructure/` |
| Depends on | BE-002, BE-005, BE-006 |
| Contracts / UI handoff | examples/demo-fixtures.json; FE-043; INT-007 |
| Status | IN_REVIEW |

**Deliverable:** Build deterministic synthetic merchants/products, users/roles, branch locations and scenario states for onboarding, sale, refund, reward, repeat purchase and later box demonstrations.

**Acceptance criteria:**

- Fixtures are labeled synthetic, realistic without impersonating actual merchants, and consistent with APIs.
- Reset is repeatable in allowed environments and refuses production.
- Demo totals/evidence are isolated from any real pilot data; no invented adoption/revenue claims.

**Verification:** Reset and rehearse the core flow twice from clean state; verify IDs/seed scenarios and production guard.

### BE-040 — Add optional merchant listing and translation drafts

| Field | Value |
|---|---|
| Owner | Agegnew |
| Priority | P2 optional |
| Target | `backend/src/features/media/ or dedicated merchant-assistance feature` |
| Depends on | BE-006, BE-008, BE-004 |
| Contracts / UI handoff | Draft assistance capability, contract added before implementation; FE-044 |
| Status | IN_REVIEW |

**Deliverable:** If capacity remains, offer suggestions for product descriptions and EN/AR translation using an approved text provider. This preserves the earlier optional AI assistant idea without making it critical to commerce.

**Acceptance criteria:**

- Output remains a clearly marked editable draft until merchant approval; prices, ingredients and claims are not invented as verified facts.
- Requests are scoped/rate-limited and exclude customer/payment data.
- Provider failure leaves manual editing fully usable; usage cost/terms are approved before live activation.

**Verification:** Review fixture outputs for invented factual claims, cross-tenant context leakage and accidental auto-publication. Test a provider failure. Skip implementation if core gates are incomplete.

## Backend finish checklist

Before marking an integrated milestone done, Agegnew confirms that permission checks run on the server, identifiers are scoped, money remains integer fils, immutable sale terms are retained, database constraints support idempotency, known errors have stable API codes, replay/refund paths are tested and the frontend receives truthful state. Nati confirms the actual integrated journey through the shared client. Update [progress](22-PROGRESS.md); do not mark a parent feature complete just because its last endpoint compiles.
