# 08 — Merchant offers, community campaigns and Liwa Box

**USER-CONFIRMED:** business owners create their own offers; community administrators can coordinate wider offers such as a selectable Liwa Box. The administrator defines a controlled eligible pool and campaign terms. Participation and merchant payouts require merchant agreement. The example “choose any 10 eligible items for AED 200” is illustrative, not a promised live price.

## 1. Two distinct authorities

| Decision | Business offer | Community campaign |
| --- | --- | --- |
| Benefit and customer terms | Merchant | Admin proposes accepted campaign terms |
| Eligible product/variant | Merchant | Merchant nominates; admin selects within accepted scope |
| Stock quantity | Merchant | Merchant commits allocation to the campaign |
| Merchant payout | Own sale economics | Explicit per-variant contractual amount accepted by merchant |
| Funding source | Named merchant/sponsor | Named participating funders/sponsor/operator |
| Fulfillment | Merchant | Declared campaign plan and responsible operator |
| Publication | Authorized merchant | Regional admin after all validation gates |
| Withdrawal | Stop future valid reservations | Controlled unreserved-capacity change; paid obligations preserved |

An administrator cannot impersonate acceptance, force below-cost participation or quietly reduce payouts after sales occur. Campaign authority coordinates commitments; it does not replace ownership.

## 2. Merchant promotion engine

Supported types are percentage discount, fixed discount, buy-one-get-one, defined product bundle, passport benefit and returning-customer offer. A promotion includes:

- Business, variant/category scope and permitted sale channels.
- Start/end dates and local-time display.
- Benefit calculation and any maximum discount.
- Minimum eligible merchandise amount and item quantity rules.
- Total capacity, per-customer cap and stock/funding commitments.
- Customer eligibility based on verified platform evidence.
- Combinability; default no stacking on the affected line.
- Returns/cancellation treatment, terms version and issuer.

For buy-one-get-one, specify which items qualify, how the free/discounted item is selected, how many times the benefit repeats and how refunds allocate discounts. “Buy one get one” text without these rules is not publishable. For bundles, list exact variants or a bounded selection rule. For returning-customer offers, default qualifying history is an earlier completed, non-invalidated order from the same merchant, not simply having opened its storefront.

Offers have draft, scheduled/live, paused and ended operational behavior. The exact stored status is defined by the implementation contract; effective availability also depends on dates and capacity. Pausing prevents new reservations without breaking completed promises. Cached banners cannot override checkout validation.

## 3. Community campaign configuration

The campaign builder records:

| Group | Required fields |
| --- | --- |
| Identity | Region, title, description, owner/operator, version |
| Timing | Publication window, purchase cutoff, fulfillment period |
| Customer offer | Exact count, fixed goods price, separately charged fees if any, displayed total policy |
| Product selection | Accepted variants, quantity cap per variant, optional category limits, minimum/maximum distinct businesses |
| Capacity | Maximum boxes, stock allocations, per-customer limit and funded budget |
| Merchant commitment | Per-unit payout, allocated quantity, accepted terms version, acceptance identity/time |
| Costs | Packaging, shipping/pickup, processing, applicable configured tax costs, contingency and any commission |
| Funding | Customer revenue, committed subsidy/sponsor funding, reservation/release rules |
| Fulfillment | Consolidation hub/pickup or declared split-shipping plan, packing owner, handover deadlines, support owner |
| Returns | Missing-item policy, cancellation/refund allocations, substitution approval process, settlement reversals |

A “10 items” campaign counts selected units, not distinct product names, unless its terms explicitly require distinct items. If a customer may choose two jars of the same honey, the per-variant cap permits it. A minimum of three shops must be shown in the builder; it cannot appear as a surprise at payment.

## 4. Lifecycle and version acceptance

| State | Entry requirements | Permitted next action |
| --- | --- | --- |
| `DRAFT` | Administrator starts configuration | Complete terms and invite merchants |
| `INVITING` | Defined proposed version | Merchants accept/decline commitments |
| `READY` | Required acceptances, cost validation and operational ownership complete | Authorized publication |
| `PUBLISHED` | Active valid version and capacity | Accept qualified orders; pause or end |
| `PAUSED` | Capacity, issue or operator action | Resolve/revalidate and resume, or end |
| `ENDED` | Window/capacity concluded | Fulfill/reconcile existing obligations |
| `CANCELLED` | Cancelled before operation or with controlled resolution | Preserve history and resolve affected commitments |

Material changes to price, selected products, per-unit payouts, shipping obligations, funding or customer eligibility require a new version and affected merchant acceptance. A version already used by paid orders remains immutable. A merchant can decline without losing ordinary marketplace visibility.

## 5. Economics: test the worst allowed basket

Define, in minor units:

`availableFunding = customerCollectedAmount + committedSponsorContribution`

`requiredFunding = merchantPayouts + configuredTaxesAndFees + packaging + fulfillment + contingency`

A publishable campaign requires a proven upper bound on `requiredFunding` for **every allowed selection** that does not exceed `availableFunding`. The same check runs for the actual selected basket. A typical or average selection is not proof.

For a simple count-only campaign with per-variant quantity caps, a conservative bound selects the highest permitted per-unit payout/cost units until the required count is reached, then adds bounded non-product costs. Additional category, distinct-shop and shipping constraints require an exact bounded solver or a conservative bound that still safely covers all feasible combinations. Never use a fast heuristic that can underestimate the maximum expense.

**Illustrative demonstration:** a 10-item AED 200 campaign allows only a pool whose maximum merchant payout total is AED 140. Bounded packaging/delivery cost is AED 25, processing cost AED 5 and contingency AED 10. The demonstrated funding requirement is at most AED 180. These are fictional demonstration numbers. Live taxes, shipping quotes, provider charges and contractual payout obligations must be configured and verified before publication; the remaining AED 20 is not a claim of real profit.

If unlimited high-priced products are permitted, the bound fails. The operator must adjust eligible items, quantity caps, price or committed funding. The system cannot repair the campaign by paying merchants less than accepted terms.

## 6. Selection, quote and atomic reservation

The customer sees eligible products, merchant identity, images, item limits, total count and required shop/category conditions. Sold-out choices cannot be added. A local counter helps selection but does not reserve inventory.

On final quote/reservation, the backend:

1. Validates active accepted campaign version and all selected variants.
2. Checks exact count, duplicate limits, category/shop rules and per-customer eligibility.
3. Computes authoritative price, shipping/fees, cost bound and payout snapshot.
4. Locks campaign capacity, affected stock and sponsor/reward commitments in stable order.
5. Reserves the entire basket and creates a checkout/OrderIntent with expiry.
6. Returns its terms and amount for explicit customer confirmation.

If any component cannot be reserved, the whole reservation fails or returns a new quote for customer approval. Do not silently charge for fewer items or create a partially reserved box. Failed/cancelled payment releases all relevant reservations idempotently. Published item availability must account for ordinary shop sales and campaign reservations without double allocation.

## 7. Payment, order decomposition and passport

Confirmed payment creates one campaign parent order and merchant child orders grouping that customer's items by participating merchant. The parent captures customer totals and overall fulfillment; child orders capture the merchant's products, agreed payout and responsibilities. The customer sees one coherent order with any declared separate shipments.

Each merchant can access only its own child order and required fulfillment data. A packing operator receives only the instructions necessary to assemble that box. Do not expose every participating merchant's customer relationships or financial details to the others.

Passport eligibility occurs on completed merchant child orders. Several lines from one business do not create several purchase stamps. A parent order is not an extra merchant and cannot create an additional purchase stamp. A partial box completion must show exactly which child orders completed and which remain unresolved.

## 8. Fulfillment must have an owner

Choose one published mode per campaign:

| Mode | Required operational commitments |
| --- | --- |
| Consolidated delivery | Named receiving/packing operator, merchant drop-off/pickup deadlines, packing inventory, destination/carrier, dispatch evidence and support owner |
| Consolidated pickup | Named pickup point/hours, customer collection verification, uncollected-box policy and support owner |
| Declared split delivery | Clearly shown shipment count, per-merchant delivery responsibilities, total shipping cost and partial-failure/refund terms |

Do not describe multiple independent merchant parcels as one physical box unless somebody is actually consolidating them. Perishable/fragile items require an operational suitability decision before inclusion. The prototype uses a clearly labeled simulated consolidation/payout flow; no real courier, warehouse or cold-chain arrangement is assumed.

Merchant handover to a packing operator is not necessarily customer completion. The published plan defines the event that completes each child order and the parent. The operator records shortages/damage and obtains customer approval before substitution. Equal monetary value alone is not permission to substitute.

## 9. Refund allocation and settlement

A fixed bundle price needs deterministic buyer line allocations. The baseline allocates the paid merchandise amount across selected lines using fixed disclosed reference weights captured at checkout, rounds down to integer minor units and distributes the remaining minor units by largest fractional remainder with a stable line-ID tie-break. Allocations must sum exactly to the paid merchandise amount. Non-merchandise charges have their own disclosed refund rules.

These buyer refund allocations are **not** the merchant's agreed per-unit payout. Store both. For partial refunds, identify affected line quantities and corresponding buyer allocation, then apply the recorded merchant/sponsor cost allocation contract. Do not improvise who absorbs the difference when a complaint arrives.

Settlement records track merchant payable, retained/refunded amount, campaign subsidy and any reversals. They are an accounting explanation in the prototype. Live collection, merchant-of-record obligations, split settlement timing and payout execution remain OPEN-LIVE D-006/D-003. A successful provider payment does not prove that the platform is entitled or equipped to hold and redistribute money.

Payout release conditions must be accepted in advance: fulfillment evidence, refund reserve/holdback if applicable, fees and dispute treatment. Cancellation of a future campaign does not erase outstanding merchant payables. Demo payout statuses must say simulated.

## 10. Edge cases and acceptance

| Case | Required outcome |
| --- | --- |
| Customer selects 9 or 11 items for a 10-item campaign | Cannot confirm; precise count guidance |
| Last available item selected simultaneously | At most one successful reservation |
| Merchant withdraws after accepting orders | Stop future allocation; fulfill or resolve existing obligations through the defined operator |
| Campaign edited after customer payment | Paid terms and payout snapshots unchanged |
| Most expensive permitted selection | Funding bound still passes or publication was correctly blocked |
| Sponsor commitment exhausted | Stop new funded reservations; preserve paid commitments |
| Payment fails | Release all stock/campaign/funding reservations exactly once |
| One item missing after payment | Ask for approved substitution or follow disclosed partial/full refund path |
| Two merchants completed, third delayed | Accurate parent/child status; no fabricated full-completion stamp |
| Partial refund | Buyer allocation exact; merchant payable adjustment contractual and auditable |
| User declines newsletter | Purchase, passport and campaign participation remain available |

Related specifications: [roles](03-ROLES-AND-PERMISSIONS.md), [business rules](04-BUSINESS-RULES.md), [AirPay](06-AIRPAY.md), [Passport](07-PASSPORT.md), [database](11-DATABASE-DESIGN.md), [decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md).
