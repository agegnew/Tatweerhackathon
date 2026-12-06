# 09 — System architecture

**Status:** DESIGN-BASELINE for implementation; no application has been built by this documentation package. **Accountable:** Agegnew. **Frontend owners:** Nati (UI) and Simeion (frontend logic). Read [business rules](04-BUSINESS-RULES.md) before implementing orchestration.

## 1. System boundary

Build one community commerce system with three browser applications and one authoritative backend. The customer experience covers discovery before arrival, checkout and exploration in Liwa, and continued purchases after departure. The business portal is a lightweight operating tool for sellers. The administration portal verifies participants, moderates content and coordinates voluntary campaigns.

The backend is a **modular monolith**: independently organized feature modules within one application and one transactional PostgreSQL database. This gives two developers a manageable deployment and allows payment, order and inventory changes to commit together. It is not a commitment to separate network services later. A worker may run as another process from the same backend codebase.

```mermaid
flowchart TD
  C["Customer PWA"] --> API["NestJS API"]
  B["Business portal"] --> API
  A["Admin portal"] --> API
  API --> DB["PostgreSQL and PostGIS"]
  API --> OBJ["Media storage"]
  API --> EXT["Provider adapters"]
  DB --> W["Outbox worker"]
  W --> RT["Notifications and updates"]
  API --> CACHE["Redis"]
```

All browser traffic uses HTTPS. Each application proxies `/api/v1/*` to backend `/v1/*` on the same browser origin. The gateway or Next.js proxy has no authority to compute a price, confirm payment, issue a stamp, change stock or evaluate reward eligibility. Server rendering may call read endpoints with an appropriate session; shared caches must never mix users or businesses.

## 2. Technology baseline

| Concern | Choice | Responsibility / reason |
|---|---|---|
| Workspace | TypeScript, pnpm workspace, one committed lockfile | Consistent installation; frontend and backend directories remain separate |
| Browser applications | Three Next.js App Router applications using React | Customer PWA plus business and admin portals; shared UI, no duplicated commerce logic |
| UI | Tailwind CSS and accessible component primitives; Nati owns visual implementation | Design tokens rather than page-specific magic numbers |
| Server state | TanStack Query or equivalent chosen once at FE-001; baseline TanStack Query | Cache and invalidate API data; financial state remains server-authoritative |
| Backend | NestJS | Explicit modules, controllers, dependency injection and validation |
| Persistence | PostgreSQL with PostGIS; TypeORM data mapper and explicit migrations | Transactions, relations, geospatial queries; `synchronize: false` outside isolated experiments |
| Contracts | OpenAPI 3.1 YAML in `docs/api/`; generated frontend client/types | One cross-team transport contract |
| Cache / work dispatch | Redis, with BullMQ if queue dispatch is enabled | Disposable cache and job coordination; never the financial source of truth |
| Durable events | PostgreSQL transactional outbox / consumer inbox | Business change and event committed in one transaction |
| Files | S3-compatible object storage; MinIO for local work | Private original uploads and approved public derivatives |
| Map / directions | Mapbox behind `MapProvider` adapter | Locations and route estimates; pricing, permitted caching and credentials selected at deployment |
| Payments | `PaymentProvider` adapter with sandbox implementation first | Cash and external terminal recording plus hosted provider flows; live provider OPEN-LIVE |
| Messaging | Email/SMS adapters; in-app notification store | OTP and transactional communications; marketing requires distinct consent |
| Live status | Authorized WebSocket rooms; bounded polling fallback | Faster checkout updates, with REST re-fetch as truth |
| Operations | Docker Compose, reverse proxy, structured logs and error tracking adapter | Development and single-host pilot; managed services can be substituted |

Supported runtime and package versions must be checked at bootstrap and pinned in manifests, image tags/digests and the lockfile. This package intentionally does not assert an unverified future patch version. FE-001 and BE-001 record the tested version set in [progress](22-PROGRESS.md). Official references for the frameworks and database are in [sources](26-SOURCES-AND-ASSUMPTIONS.md), S-01 to S-05.

## 3. Backend modules and ownership

Every module exposes an application service or domain contract. Another module must not import its repository and update its tables directly. The order orchestration service can invoke exported services inside the **same transaction context**; this is different from letting a controller write multiple repositories without a consistent policy.

| Module | Owns | Allowed relationships |
|---|---|---|
| `auth`, `users` | OTP challenges, sessions, identities, customer preferences | Membership service resolves access; credentials never leave auth |
| `regions`, `businesses` | Regions, verification, branches, memberships | Public discovery reads approved projections |
| `products`, `inventory` | Product/variant definitions, branch stock, reservations, movements | Commerce reserves and consumes via exported inventory service |
| `media` | Upload intents, scanning/moderation status, derivatives | Other modules reference approved media IDs |
| `discovery`, `routes` | Search projections and itinerary calculation | Read business, location, hours and provider travel estimates |
| `live-liwa`, `events` | Posts, timed announcements, return-visit events | Publication requires ownership/region authority and moderation |
| `promotions` | Merchant offers and immutable published terms | Quote engine calls the eligibility evaluator |
| `airpay` | POS checkout, link tokens, payer claim, quote snapshot | Orders orchestrates successful sale; payments confirms money |
| `payments` | Attempts, webhook inbox, refunds, reconciliation cases | Never assigns stamps itself; emits authoritative financial facts |
| `orders` | Merchant orders, lines, fulfillment, receipts | Owns completion eligibility event and refund consequences |
| `passport` | Programs, stamp evidence, challenge progress | Consumes completed-order and confirmed-refund events idempotently |
| `rewards` | Reward definitions, grants, reservations, redemptions | Debits no real wallet; respects merchant/sponsor inventory and budget |
| `campaigns`, `liwa-box` | Invitations, terms acceptance, selections and aggregate orders | Uses existing catalog, inventory and payment services |
| `settlements` | Contractual allocations, reversals, simulation reports | No live money movement until provider and contracts approved |
| `reviews`, `follows` | Review eligibility, replies, follows | Customer consent stays a separate notification concern |
| `notifications` | Consents, delivery preferences, templates and jobs | Recheck consent and suppression at send time |
| `analytics` | Internal aggregates / attribution | Reports only recorded activity with assurance/channel labels |
| `admin`, `support` | Moderation, disputes, scoped support cases | Invokes existing policy services; never overrides money by editing rows |
| `wallet` | Demo ledger and provider-facing wallet interface | Sandbox balances only; no live top-up, cash-out or peer transfers |

`core/` contains configuration, database unit of work, sessions, authorization primitives, validation, errors, logging, clock, tracing, outbox primitives and adapter interfaces. It contains no passport eligibility, coupon logic or checkout total calculator. A shared `Money` value object may enforce integer currency arithmetic; the decision about what is charged belongs to commerce.

## 4. Transaction boundaries and reliability

### 4.1 Merchant prepares a sale

1. Authenticate the staff member and verify `checkout.create` for the business and branch.
2. Read current product availability, offer terms and tax configuration; calculate a quote on the server.
3. At open, lock relevant stock rows in a deterministic variant/branch order. Check available stock and reserve it. Lock any limited offer capacity and reserve it in the same transaction.
4. Store immutable product descriptions, prices, discounts, tax breakdown, permitted payment methods, stock reservation IDs and terms versions. Increment checkout version.
5. Store a hash of a high-entropy QR secret and its expiration, not the raw secret. Return the usable checkout link once to the authorized caller. Log only token fingerprints.

Edits to an open sale require cancellation/requote before a payer starts payment. Catalog changes never silently alter an already accepted quote. The QR may be viewed again during its valid period; its financial operation and payer claim cannot be duplicated.

### 4.2 Payment confirmation

For cash or an unintegrated terminal, an authorized merchant command records evidence and confirms handover. For a hosted electronic payment, a signed provider webhook or authenticated provider reconciliation confirms the result. A browser success page is not proof. A single active payment attempt prevents cash from being recorded while a provider charge is still uncertain.

The application transaction locks checkout, payment and reservations; validates amount, currency, provider merchant destination and payer binding; records the financial success; consumes stock; converts the checkout into an order exactly once; writes the receipt and outbox events; and commits. A successful webhook event is durably recorded before it is acknowledged. Duplicate provider deliveries return success after finding the existing inbox record.

Do not hold a database transaction open while calling an external provider. First create a locally unique payment attempt and stable provider idempotency key, commit it, then call the provider. Retry/reconcile using that same identity. A crash after the remote call must not generate a fresh charge. Provider truth and local failure can coexist temporarily; the reconciliation queue resolves this explicitly.

### 4.3 Fulfillment and loyalty

`order.completed` is the qualifying event. For a retail sale, paid and handed over can complete in the same command. For delivery, capture alone creates a pending stamp preview; confirmed delivery/collection completes the order. Passport consumes the event, checks versioned rules and assurance, inserts a uniquely constrained stamp and publishes progress changes. Rewards reserve their funded capacity before a grant is promised.

Stock, financial totals and completed-order identity are transactional facts. Feed updates, aggregate dashboards, emails and WebSocket notifications are eventually consistent. The UI displays pending loyalty sync and re-fetches; it must not mint a temporary client-only stamp that appears authoritative.

### 4.4 Expiry, cancellation and late success

Default QR validity is five minutes; initial inventory hold is ten minutes. A provider attempt may extend a hold only within a bounded maximum of thirty minutes. An expiration worker locks the checkout before releasing resources. It must not release a payment-in-flight reservation merely because a browser was closed.

If money is captured after a checkout became terminal and its stock was released, record the capture and create `LATE_PAYMENT` reconciliation. Do not reopen or fulfill automatically. Attempt a supported refund or obtain an explicit resolution through support. The interface shows payment received / resolution pending; no completed-order stamp is awarded prematurely.

### 4.5 Refunds and outbox delivery

A refund request is not a confirmed refund. Reserve the refundable amount while a provider operation is pending so two concurrent requests cannot exceed the captured amount. On confirmation, append refund lines, accounting reversals and a durable event. Never rewrite the historical paid total to hide a refund. Recompute relevant passport and challenge eligibility using the original terms. Reviews remain evidence of a real historical transaction.

Outbox dispatch is at least once. Consumers use `(consumer_name, event_id)` uniqueness and their own domain uniqueness constraints, so repeating a message cannot duplicate a stamp, reward or notification. Store attempts, next retry, last error and dead-letter state. Operators replay events through an audited command, not by altering customer balances.

## 5. Provider interfaces

| Interface | Required operations | Failure behavior |
|---|---|---|
| `PaymentProvider` | Create attempt; inspect attempt; verify webhook; request refund; inspect refund | Unknown is `PENDING`, never fabricated failure/success; reconcile |
| `WalletProvider` | Begin provider-authorized payment; inspect result | Demo adapter available; live disabled until D-003 closes |
| `MapProvider` | Search location if needed; estimate route legs and travel times | Show map/list with explicit unavailable travel estimate; do not invent navigation |
| `OtpProvider` | Send code/reference; delivery status | Generic request response; rate-limit retries; development inbox isolated |
| `NotificationProvider` | Send transactional/consented message; ingest bounce/unsubscribe | Delivery record and suppression, bounded retries |
| `MediaStorage` | Presigned upload; inspect object; sign private read; remove/quarantine | Unverified object stays private; failed upload is retryable |

Every adapter has contract tests for success, invalid credentials, timeout and duplicate callbacks. Provider-specific secrets and identifiers never enter shared frontend packages. Stripe documentation is cited as an engineering reference, not a selected provider or a claim about local merchant eligibility.

## 6. Session and real-time design

Use opaque server-side sessions referenced by Secure, HttpOnly, host-only cookies. SameSite and CSRF controls apply to browser mutations. Each app origin signs in separately or uses a later explicit SSO exchange; do not widen a cookie to every subdomain to avoid designing the exchange. Guest checkout uses a distinct scoped session. An OTP identity links a user; the backend determines all roles from active membership records.

WebSocket subscription authorization is evaluated for the user, checkout/order ownership and current business scope. Subscribe to a specific checkout/order or the user's passport; never broadcast private transactions to an entire public region. A short-lived socket ticket may be issued via authenticated REST. Message payloads contain resource ID/version and minimal state, followed by authorized REST reads. Reconnect uses the last seen resource version, not trust in missed messages.

## 7. Media, discovery and privacy boundaries

Uploads use size/type limits, signature inspection, private originals and approved derivatives. Video processing can be a bounded worker job. Failed moderation must not leave an object publicly accessible. Public content includes approved store profiles, designated branch coordinates, catalog, approved videos and public offers. A home producer must be able to publish a pickup location without revealing a private residence.

Map pins use branch validity dates, opening hours and suspended/verified business state. Routes consider travel, visit duration, start/end window and declared budget. The initial itinerary is deterministic and explainable; it does not require an LLM. A later optional AI listing assistant only drafts text for owner approval.

Personal data includes orders, contact addresses, location history and tokens. Do not retain continuous location trails. Phone numbers collected for authentication do not become marketing permission. The community admin sees scoped aggregate reports; merchants see the order data needed for their own fulfillment. Authorized support access is purpose-bound and audited.

## 8. Offline and performance envelope

Cache the public application shell and selected public storefront data. Show last-refresh time and an offline state. Private payment, wallet, order, receipt and QR claim responses are `no-store`. No offline financial confirmation, reward redemption, verified check-in or stock decrement is allowed. Map tile caching depends on the actual provider terms and capabilities; the safe fallback is a saved public list and addresses.

Use cursor pagination, indexed business/branch/product search and viewport bounds. Lazy-load maps and video, honor reduced motion, and do not autoplay audible media. Define load targets as tests, not promises: start with the twenty visitors/two cashiers baseline in the test plan; use fifty concurrent browsing sessions and ten concurrent checkout confirmations as a later stress profile, then record actual results and agreed peak assumptions in D-012. A failed capacity test narrows the pilot or changes provisioning.

## 9. Architecture acceptance

- Business and tenant decisions can be exercised without a browser.
- A provider timeout cannot cause a new attempt with a fresh identity on every click.
- A customer, staff member or regional admin cannot mutate another merchant's records by changing a URL ID.
- Restarting Redis does not lose orders, stamps or money facts.
- Replaying every payment/outbox event produces the same final financial and loyalty outcome.
- Catalog editing leaves old receipts reproducible.
- Shared UI packages import no backend internals; backend imports no frontend code.
- Private state never leaks through public page caching or WebSocket rooms.

See [repository structure](10-REPOSITORY-STRUCTURE.md), [database](11-DATABASE-DESIGN.md), [API](12-API-SPECIFICATION.md), [security](14-SECURITY.md) and [integration](21-INTEGRATION-PLAN.md) for implementation boundaries.
