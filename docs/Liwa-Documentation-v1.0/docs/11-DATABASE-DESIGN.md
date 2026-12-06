# 11 — Database design

**Status:** DESIGN-BASELINE. **Owner:** Agegnew (Simeion writes the migrations for his analytics, settlement and box-economics modules). The [reference SQL](database/schema.sql) describes the full vision. Implement it through reviewed, phase-appropriate migrations; do not interpret the number of tables as the amount required for the first working sale.

The SQL file gives exact column names, types, defaults, primary keys, foreign keys, checks and initial indexes. This document explains why those records exist and the transactions that keep them truthful. A syntax-valid schema does not by itself enforce authorization, financial provider behavior or every cross-row invariant.

## 1. Storage conventions

| Topic | Rule |
|---|---|
| IDs | UUID primary keys; public slugs are presentation identifiers, never authorization |
| Money | Signed/unsigned as appropriate `bigint` integer fils; AED only. JSON input/output uses safely bounded integer `*Minor` fields, no floating-point arithmetic |
| Display price | Inclusive customer price. `tax_included_minor` is a subset of paid amount, not added twice |
| Time | `timestamptz` UTC instants; IANA region/branch timezone for day limits and opening hours |
| Names | SQL `snake_case`; API `camelCase`; localized names map `name_en`/`name_ar` to `{en, ar}` |
| Ownership | Foreign keys plus business/branch/region-scoped queries; resource IDs do not confer access |
| State | Explicit text checks and command transitions; never accept a generic client status overwrite |
| Versions | Positive integer for optimistic edits; published pricing/terms are immutable snapshots |
| Deletion | Archive public business/catalog records; retain or anonymize required transaction evidence under the agreed retention policy |
| Secrets | Opaque token hashes; encrypted personal addresses/provider payloads where needed; encryption keys outside database |
| JSONB | Versioned rule inputs, immutable snapshots and bounded metadata only. Validate their structure in the owning feature; not a substitute for order lines or financial relations |
| Updates | Application unit of work sets `updated_at`; SQL does not pretend an automatic trigger exists |
| ORM | TypeORM data mapper; explicit migrations; production schema synchronization disabled |

PostgreSQL provides the underlying constraints and locking primitives; the chosen transaction design is specific to this project. See sources S-04/S-05 in [references](26-SOURCES-AND-ASSUMPTIONS.md).

## 2. Relationship diagrams

### Identity and catalog

```mermaid
erDiagram
  REGIONS ||--o{ BUSINESSES : contains
  USERS ||--o{ BUSINESSES : owns
  USERS ||--o{ MEMBERSHIPS : holds
  BUSINESSES ||--o{ MEMBERSHIPS : grants
  BUSINESSES ||--o{ BRANCHES : operates
  BUSINESSES ||--o{ PRODUCTS : lists
  PRODUCTS ||--o{ VARIANTS : offers
  BRANCHES ||--o{ INVENTORY : stocks
  VARIANTS ||--o{ INVENTORY : counts
```

### Commerce and loyalty

```mermaid
erDiagram
  CHECKOUTS ||--o{ PAYMENT_ATTEMPTS : attempts
  CHECKOUTS ||--o{ ORDERS : creates
  ORDERS ||--|{ ORDER_LINES : contains
  PAYMENT_ATTEMPTS ||--o{ REFUNDS : returns
  ORDERS o|--o{ REFUNDS : allocates
  ORDERS ||--o{ STAMPS : qualifies
  PASSPORTS ||--o{ STAMPS : collects
  STAMPS ||--o{ CHALLENGE_EVIDENCE : supports
  CHALLENGE_EVIDENCE }o--|| CHALLENGES : progresses
  REWARD_GRANTS ||--o{ REDEMPTIONS : reserves
```

There can be several merchant child orders for one box checkout. Only one normal payment attempt is applied to its checkout, but unexpected external captures are retained as financial evidence and resolved rather than discarded. A refund may reference an unapplied capture without a merchant order. A customer can receive at most one purchase stamp per order and passport program.

## 3. Table catalog

All tables below are present in the SQL reference. Core identity/catalog/checkout/order/payment/passport/outbox records support P0. Routes, videos, offers, visits, communication and delivery deepen P1. Community-box economics, operator assignments, settlement simulation and the demo wallet are P2. Audit and isolation controls apply from the first phase, not as a final cosmetic task.

### Identity/community

| Table | Purpose |
|---|---|
| `regions` | Regional administrative scope and local-day timezone |
| `users` | Account without global merchant role flags |
| `user_identities` | Verified identifiers; normalized uniqueness survives login method differences |
| `otp_challenges` | Hashed OTP, retries, expiry and purpose; no plaintext code |
| `sessions` | Hashed opaque authenticated or guest sessions |
| `region_memberships` | Regional admin authorization; explicit permissions |
| `platform_roles` | Narrow platform operator grants with auditable assignment |
| `businesses` | Business identity, owner and verification state |
| `business_verifications` | Private evidence references and reviewer decision |
| `business_memberships` | Business-scoped membership; role does not cross business boundaries |
| `membership_invitations` | Expiring owner-approved employee invitation |
| `branches` | Published pickup/stall locations; private residence not required |
| `branch_hours` | Local recurring open intervals; overnight interval represented explicitly |
| `branch_exceptions` | Local-date closures and override open intervals |
| `membership_branches` | Explicit employee branch grants within the same business |

### Catalog/content

| Table | Purpose |
|---|---|
| `media_assets` | Private originals, approved derivative and processing state |
| `products` | Merchant-owned product catalog; archive instead of destroying sold history |
| `product_media` | Ordered media associations; application checks asset ownership |
| `product_variants` | Sellable SKU and current inclusive unit price |
| `inventory_balances` | Physical on-hand and temporary reserved quantities per branch SKU |
| `inventory_movements` | Append-only sale, return and count adjustments |
| `posts` | Merchant video/product promotion and expiring Live Liwa items |

### Promotions

| Table | Purpose |
|---|---|
| `offers` | Merchant offer identity; published rules versioned separately |
| `offer_versions` | Immutable accepted offer economics and eligibility |
| `offer_usages` | Reserved and confirmed promotion usage with stable deduplication |

### Campaigns

| Table | Purpose |
|---|---|
| `campaigns` | Regional opt-in community campaign identity |
| `campaign_versions` | Immutable box constraints, fulfillment plan and budget assumptions |
| `campaign_participations` | Merchant acceptance of one exact campaign version |
| `campaign_products` | Agreed eligible SKU quantity cap and fixed payout; not a blind catalog discount |
| `campaign_funding` | Committed sponsor budget; no implied unfunded platform subsidy |
| `campaign_operator_grants` | Named authenticated fulfillment operators; displayed company name is not authority |
| `campaign_capacity` | Atomic per-campaign version capacity and validation proof metadata |
| `settlement_allocations` | Contractual merchant payable simulation; payment allocation is separate |
| `settlement_adjustments` | Append-only refund/dispute adjustment against original allocation |

### Commerce

| Table | Purpose |
|---|---|
| `quotes` | Expiring server-calculated immutable quote; offers and taxes snapshotted |
| `checkouts` | Authoritative checkout lifecycle; payment fact is never rewritten by refund |
| `checkout_lines` | Immutable priced sale rows; sold business independent from parent box |
| `inventory_reservations` | Idempotent checkout stock holds and release/consumption lifecycle |
| `checkout_links` | QR secret hash; repeated views allowed, one payer binding |

### Payments

| Table | Purpose |
|---|---|
| `payment_attempts` | Local payment identity, provider reference and assurance class |
| `provider_events` | Verified webhook inbox, deduplicated by provider event identity |
| `refunds` | Amount reservation then confirmed refund; supports unapplied late capture without fake order |
| `refund_lines` | Confirmed refundable line allocation and quantity |
| `reconciliation_cases` | Late success, amount mismatch or uncertain provider outcome |

### Orders

| Table | Purpose |
|---|---|
| `order_groups` | Paid community purchase parent and fulfillment policy |
| `orders` | Paid merchant order; refund and dispute status tracked separately |
| `order_lines` | Receipt snapshots and deterministic paid allocation for refunds |
| `order_payment_allocations` | Merchant child share of one captured checkout payment |
| `order_status_events` | Append-only fulfillment evidence and actor |
| `fulfillments` | Carrier/pickup handover evidence; address encrypted and minimally shared |
| `receipt_claims` | Separate one-time claim proof, never raw order ID authorization |

### Passport

| Table | Purpose |
|---|---|
| `passport_programs` | Region collection and default stamp policy |
| `passports` | Persistent authenticated customer collection |
| `visit_challenges` | Short-lived on-site proof token, not location-only proof |
| `visitor_proofs` | Customer-issued single-use pairing token for an observed visit or experience |
| `visit_checkins` | Staff-verified visit and local-day uniqueness |
| `experience_attendances` | Staff-recorded participation in an actual named local experience |
| `stamps` | Append-only award with reversal state and unique source evidence |
| `challenges` | Versioned merchant/regional exploration or purchase rules |
| `challenge_progress` | Rebuildable materialized progress; not primary evidence |
| `challenge_evidence` | Distinct stamps contributing to a challenge |

### Rewards

| Table | Purpose |
|---|---|
| `reward_definitions` | Issuer-funded immutable reward terms and bounded capacity |
| `reward_grants` | Individual entitlement distinct from wallet money |
| `reward_grant_evidence` | Evidence dependencies for refund-driven entitlement re-evaluation |
| `reward_redemptions` | Expiring single-use redemption reserved before merchant confirmation |

### Community/retention

| Table | Purpose |
|---|---|
| `reviews` | One historical purchase review per merchant order; refund does not delete |
| `review_revisions` | Review edit history for moderation and author transparency |
| `review_replies` | Merchant reply without authority to erase customer review |
| `follows` | Saved/followed businesses; never marketing permission |
| `events` | Return-to-Liwa public experience/event announcement |
| `communication_consents` | Purpose/channel-scoped positive consent with policy version |
| `consent_events` | Append-only grants/revocations with exact wording version |
| `notification_campaigns` | Merchant or regional newsletter draft, approved send and recipient rules |
| `notifications` | In-app and outbound delivery records, suppressed at send time |
| `notification_suppressions` | Bounce, complaint or opt-out prevents unwanted delivery |

### Discovery

| Table | Purpose |
|---|---|
| `route_plans` | Optional saved itinerary with public stops, not continuous tracking |

### Wallet sandbox

| Table | Purpose |
|---|---|
| `demo_wallet_accounts` | Demo only: user, merchant and system accounts; not real stored funds |
| `demo_wallet_transfers` | One double-sided transfer row, immutable, balanced by construction |

### Operations

| Table | Purpose |
|---|---|
| `audit_events` | Immutable high-risk action log, with redacted before/after detail |
| `support_cases` | Customer or merchant dispute, moderated access and resolution |
| `moderation_reports` | Reported content with neutral reason and appeal state |
| `privacy_requests` | Authenticated account export/deletion tracking and protected-retention explanation |
| `idempotency_records` | Scoped request identity and payload hash; response retained for safe replay |
| `outbox_events` | Domain event committed with business state, retried at least once |
| `consumer_inbox` | Consumer-level deduplication for outbox replay safety |
| `analytics_daily` | Rebuildable aggregates, separated by source and assurance |

## 4. Identity and tenancy constraints

`businesses.owner_user_id` identifies the accountable owner. Ownership must match the active OWNER membership created in the same transaction. Ordinary membership updates cannot replace ownership. Owner transfer is a separate audited acceptance/recovery workflow; it is not exposed as a general profile field.

`business_memberships` has one record per business/user, explicit permission names and an `all_branches` flag. `membership_branches` uses compound foreign keys so a branch grant cannot point to another merchant. Product variants similarly reference `(product_id, business_id)`, and inventory references `(variant_id, business_id)` plus `(branch_id, business_id)`.

Some relationships still need application checks: a branch's `region_id` must match its business, an uploaded logo must belong to the business, and a campaign product's selected branch/variant must match its accepted participation. Implement these through the scoped application services and test hostile foreign IDs. Do not claim that every tenant invariant is already encoded by one SQL foreign key.

OTP challenges for `LINK_IDENTITY` and `STEP_UP` store initiating user/session IDs and require them through a check. Verify that the session is still active before consumption. Step-up targets an identity already linked to that user. The foreign key alone does not prove that the identifier belongs to the initiating account. Public LOGIN is a different purpose. Session secrets and OTPs are never stored in plaintext.

## 5. Quotes, stock and sale snapshots

### Monetary arithmetic

The quote invariant is:

`total_minor = subtotal_minor - discount_minor + delivery_minor + fee_minor`

Tax is reported as `tax_included_minor <= total_minor`. Calculate using the verified merchant tax policy; a zero tax field in a demo is not a legal classification. Do not convert a SQL bigint to JavaScript Number until checking the safe application range. Reject multiplication or addition outside the configured bound.

At line level, store quantity, unit price, discount and final paid allocation. A box can have a customer line allocation different from the merchant's contractual payout. Both are needed and must not be confused. The sum of customer paid line allocations plus the stated delivery/fee allocations equals the actual captured amount, exactly to the fil.

Zero-total commerce is excluded from this baseline. Opening a checkout that totals zero returns `ZERO_TOTAL_USE_REDEMPTION`. Free product/experience rewards use their own redemption record; no fake charge, commerce order or purchase stamp is created. Draft rows may temporarily total zero while being composed.

### Atomic reservations

`inventory_balances.on_hand` includes unsold physical stock; `reserved` is the amount temporarily held by unpaid open checkouts. Available equals on-hand minus reserved. Lock all affected rows in stable ID order, check availability, increment reserved and insert each `inventory_reservations` record in one transaction. A sold movement consumes both on-hand and reserved; releasing a hold reduces reserved only. Never decrement stock twice on repeated provider events.

Campaign allocated quantity is a merchant commitment cap, separately tracked from physical stock. Availability is the minimum of remaining campaign allocation and current usable branch stock. A campaign allocation is not secretly another deduction from on-hand. At checkout, reserve both limits atomically. If a merchant wants physically ring-fenced stock, that is a later explicit inventory policy rather than an accidental interpretation of `allocated_quantity`.

`quotes.snapshot`, `checkouts.snapshot`, `checkout_lines.snapshot` and `order_lines.snapshot` retain the exact names, variant identifiers, prices, offer version, tax policy and accepted terms. Archive products instead of cascading deletion through receipts. Inventory adjustment reasons and source keys make audits reproducible.

## 6. Payment, orders and refunds

### One effective settlement, complete external evidence

`payment_attempts` has a partial unique index for one CREATED/PENDING attempt per checkout. Another partial index permits only one `applied_to_checkout=true` attempt. Several external capture facts must remain representable if a provider behaves unexpectedly; a failed uniqueness check must never make money disappear from the audit trail.

The webhook inbox has unique `(provider,event_id)`, encrypted payload, content hash and verification state. An incoming event's provider reference, amount, currency and destination are checked against the attempted operation. Invalid signatures do not enter the trusted event table. Store a separate minimal security event if investigation requires logging the rejection.

Create actual merchant orders only once a valid positive payment is applied. `UNIQUE(checkout_id,business_id)` prevents duplicate children. The common online endpoint creates an OrderIntent/Checkout first; it does not force an unpaid state into the merchant order lifecycle. Orders record `financial_status` separately from fulfillment status.

### Core confirmation transaction

```text
begin transaction
  lock checkout and selected payment attempt
  verify actor/provider authority, state, totals and payer binding
  if already applied: return original successful result
  if checkout is terminal or resources unavailable: record reconciliation; do not fulfill
  lock held stock, offer/reward capacity and campaign allocations in stable order
  mark selected attempt applied and checkout PAID
  consume reservations and append inventory movements
  create one order per involved merchant plus immutable lines/receipt allocation
  for actual in-store handover, mark completed with evidence
  insert domain events into transactional outbox
commit
```

This pseudocode omits adapter network calls deliberately: those happen outside the database transaction with a stable attempt/provider idempotency key. Failure to get a browser response does not establish failure to charge.

### Refund accounting

`refunds` reserves an amount while requested/pending. Lock the payment attempt and existing refund rows before checking:

`new refund + successful refunds + still-pending refunds <= actual captured amount`

For scope ORDER, allocate customer refund amounts to its order/lines and enforce the same cap per paid line. For UNAPPLIED_CAPTURE, `order_id` is null and an authorized reconciliation case references proven captured money that could not produce an order. No invented order is necessary to return it. Such refunds use the original provider method and do not generate stock or loyalty effects.

A request is not a completed refund. Electronic confirmation comes from the provider. Cash/external-terminal return requires the explicit merchant confirmation command, actual returned amount/reference and actor; it cannot masquerade as a provider-verified refund. Restocking is a separate decision based on actual returned saleable goods, not a blind consequence of any financial refund.

Partial refunds recalculate the retained merchandise eligibility against original passport/reward terms. Maintain all reversal evidence. A cancelled or refunded order's history and genuine review are not deleted. Group refunds serialize against the shared captured payment so merchants cannot collectively over-refund the parent charge.

## 7. Passport, challenges and reward integrity

`passports` is unique by user/program. Purchase stamps use `UNIQUE(program_id,order_id)` independently of user ID; the composite foreign key to `(order_id,business_id,customer_user_id)` ensures the stamp identifies the actual order owner and business. A guest cannot receive an owned stamp until the one-time receipt claim attaches the order to its authenticated user. Guest claim of a box attaches all children atomically.

A stamp references exactly one order, visit check-in or experience attendance. `kind` agrees with the source. Purchase channel is IN_STORE, ONLINE or BOX; an online order does not also mint a duplicate “online” stamp. Reversal changes eligibility state but keeps history.

Visit scans create PENDING_CONFIRMATION. Staff confirms actual presence; the uniqueness `(user_id,branch_id,local_date)` limits the day. Rejected reattempts update the same daily record through a controlled retry, not create an unlimited new record. The database must not issue a stamp from a pending visit. Pairing proofs for staff fallback/experiences expire and are consumed once.

Challenges are versioned eligibility rule rows; baseline `repeatable=false`. `challenge_evidence` links distinct stamps; `challenge_progress` is a rebuildable aggregate. A repeat campaign uses a new published version/ID and new terms. Enabling unlimited repeated completion would require a cycle/occurrence model, which this schema does not pretend to implement.

Reward definitions name issuer/funding/capacity. Grant creation locks capacity and records a unique deterministic source key; challenges are not allowed to promise a benefit whose funding cannot be reserved. A grant's `terms_snapshot` survives later merchant changes. Redemptions permit one live reservation or confirmation for a grant. Expiry/release restores AVAILABLE only if the entitlement is still valid. An already-redeemed reward affected by a later refund creates review/abuse evidence; it does not cause an automatic debit or customer debt.

## 8. Community campaign and box records

The chain is campaign → immutable campaign version → merchant participation/terms hash → eligible products and payouts. A merchant accepts exactly one proposal version. Admin edits require a successor version and renewed acceptance where obligations change. No table grants an admin the ability to sign a merchant's acceptance.

`campaign_funding` records committed, reserved and consumed subsidy with a hard bound. `campaign_capacity` tracks box limits and a proof-input hash for the last economics validation. Changing eligible SKU, payout, quantity cap, shipping cost or funding invalidates that proof and blocks publication until recomputed. The runtime quote still checks its exact basket.

`order_groups` represents the paid parent; child `orders` belong to individual merchants. A hub company name in the fulfillment plan is descriptive only. `campaign_operator_grants` assigns actual authenticated users and permitted work. API authorization checks active regional membership plus assignment. Sellers receive their own pick/pack lines; the authorized hub receives necessary consolidated delivery data.

`settlement_allocations` and adjustments describe **simulated** obligations. Their check enforces `is_simulated=true` in this reference. Turning on live payouts requires a deliberately reviewed migration/provider implementation, not changing a frontend label. Contractual merchant payout may differ from customer refund allocation; refund consequences follow the accepted payout contract.

## 9. Demo wallet ledger

`demo_wallet_transfers` stores each debit and credit account on one transfer row with one positive amount, so the two sides balance by construction. User/merchant/system issuer accounts have currency AED and `is_simulated=true`. The system issuer is the only allowed source of demo credits; ordinary user accounts cannot go negative.

For a charge, lock participating account rows in stable ID order, sum prior transfer debits/credits under those locks and verify the debit account can cover it. One forward transfer per payment attempt is enforced by a partial unique index. All writers must use this same locking protocol; a cached balance alone is not authorization.

Partial refunds can create several reverse transfers. `refund_id` and source key deduplicate each refund; `reversal_of` is not unique. Lock the original transfer/accounts and bound the sum of confirmed reversals to its original amount. Transfers are immutable. A reversal is a new row, not deletion or editing of the original.

These balances cannot be topped up with real money, withdrawn, transferred as real funds or represented as cash-backed stored value. A future provider wallet is a separate adapter and operating decision, not simply reuse of the demo database.

## 10. Retention and reporting boundaries

Public media contains only approved image/video derivatives. Evidence documents and private originals stay private. Review public projections omit private order IDs; internal interfaces authorize access separately. Campaign costs and reward funding references never leak through public DTO reuse.

`follows` is independent from consent. Positive sender/purpose/channel consent has a unique current record and append-only history. Suppression is rechecked at send time, including scheduled messages created before an unsubscribe. Transactional messages use their own narrowly defined purpose.

Analytics derives from order/payment/refund facts and records channel/assurance. Rebuild aggregates after corrections. Exclude seeded/simulated records from live outcomes. No customer Personal Impact Score is computed for product display. Location history is not continuously collected; route previews expire and saved routes are optional.

## 11. Migrations, operational controls and limits

1. Implement P0 tables/migrations first, keeping the full reference as the intended logical design.
2. Add database-level immutable-table grants/triggers and application service constraints before a live pilot. The SQL reference's append-only comments are not an executed access policy.
3. Use a limited application database role, separate migration role and separate operational credentials. Optional row-level security must be explicitly designed/tested; the reference does not claim it is enabled.
4. Validate migrations on an empty database and upgrade from the previous schema; exercise backup/restore. SQL parsing alone cannot prove extension availability or migration execution.
5. Use expand/migrate/contract changes for deployed APIs. Do not drop order, refund or ledger evidence to solve a migration conflict.
6. Use deterministic locks, bounded retries for deadlocks/serialization failures and stable idempotency identities. Never retry a financial provider call as a new payment.
7. Version seed data separately and require explicit demo environment before reset. Never seed real identity documents or a shared production OTP bypass.

The reference contains relational checks and initial indexes; query plans, actual migrations, PostgreSQL/PostGIS runtime tests and permission enforcement remain implementation acceptance gates in [backend tasks](20-BACKEND-TASKS.md) and [testing](15-TESTING.md).
