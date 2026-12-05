# 06 — AirPay checkout, payments, receipts and refunds

**Purpose:** make a merchant's sale produce trustworthy order evidence and an eligible passport outcome with little friction. **AirPay is a working feature name**, not a statement of affiliation with an existing payment company. The wallet and provider-specific live capabilities are OPEN-LIVE D-003.

## 1. Customer-visible behavior

The owner taps **Sell**, selects the products and shows a QR. The customer scans, sees exactly what they are buying, chooses a method and confirms. After confirmed payment and the relevant fulfillment step, the receipt and eligible stamp arrive automatically. The scan itself never charges the customer.

| Actor | Screen sequence | Required information |
| --- | --- | --- |
| Merchant | Sell → Items → Review → QR → Payment status → Handover/receipt | Business/branch, quantities, discounts, total, expiry and allowed methods |
| Customer | Scan → Review → Claim/session → Method → Confirm → Status → Receipt/passport | Merchant identity, immutable item summary, complete amount, method and explicit action |
| Guest buyer | Same purchase flow → Save receipt/passport | Secure claim proof and verified login, separately from marketing |

A scan can be viewed again while valid. “Single-use” means it cannot complete another payment or transfer the claim to another buyer after consumption; it does not mean a harmless page refresh must fail.

## 2. Sale preparation

The server validates merchant/branch permission, operational eligibility, variant ownership, quantity, offer eligibility and stock. It computes discounts and configured tax/fees. Opening the checkout freezes the sale snapshot and reserves stock. There are no arbitrary cashier price overrides in the baseline; a permitted discount must be represented by an approved offer or separately audited future capability.

The payable total must be positive for this commerce flow. A zero-total basket returns `ZERO_TOTAL_USE_REDEMPTION` before payment processing. Free `PRODUCT` and `EXPERIENCE` rewards use the dedicated redemption workflow, which records the benefit without fabricating a payment, paid order or purchase stamp. Supported discounts may reduce prices, but a discount that brings the complete basket to zero cannot use the initial checkout flow. A general no-charge order lifecycle is a future decision, not an implicit payment success.

The QR contains an opaque secret link, not customer data, price authority or merchant credentials. Store a hash of its secret. Do not leak token URLs to analytics, referrers or logs. Default link lifetime is five minutes; stock hold is ten minutes. `expiresAt`, reservation expiry and amount come from the server. A new QR does not silently extend a stale price or inventory promise.

A customer explicitly claims the reviewed checkout. The claim binds one authenticated user or guest session. A second device belonging to the same authenticated user can read status through protected access; another user cannot seize the checkout. Recovery/reset is allowed only before financial processing, with merchant authority and a visible audit trail.

## 3. Keep three states separate

| Object | States | Meaning |
| --- | --- | --- |
| Checkout | `DRAFT`, `OPEN`, `PAYMENT_PENDING`, `PAID`, `CANCELLED`, `EXPIRED` | The sale proposal and whether it was paid |
| Payment attempt | `CREATED`, `PENDING`, `SUCCEEDED`, `FAILED`, `CANCELLED`, `REFUND_PENDING`, `PARTIALLY_REFUNDED`, `REFUNDED` | Financial processing and subsequent refund facts |
| Merchant order | `CONFIRMED`, `PREPARING`, `READY`, `SHIPPED`, `COMPLETED`, `CANCELLED` | The customer's fulfillment journey |

An online `OrderIntent`/checkout exists before capture; a confirmed merchant order is created once payment is authoritatively confirmed. An unpaid intention is not reported as a sale. Refunds never change a `PAID` checkout into an unpaid one, and a delivered order does not become historically undelivered because it was refunded.

| Transition | Allowed authority and condition |
| --- | --- |
| `DRAFT → OPEN` | Merchant; valid snapshot and stock reservation |
| `OPEN → PAYMENT_PENDING` | Bound buyer/manual-payment selection; one active attempt |
| `PAYMENT_PENDING → PAID` | Verified provider result or authorized manual receipt confirmation |
| `PAYMENT_PENDING → OPEN` | Authoritative attempt failure/cancellation and still-valid checkout |
| `DRAFT/OPEN → CANCELLED` | Authorized cancellation before unresolved payment processing |
| `OPEN → EXPIRED` | Server expiry when no unresolved successful payment can be assumed away |
| Pending beyond bounded hold | Reconciliation/exception processing; never declare money failed merely because a timer elapsed |

Post-payment fulfillment completion is an independent operation unless in-person handover is explicitly confirmed as part of the manual sale. Refund/dispute state does not share the fulfillment enum.

## 4. Payment methods and assurance

| Method | Who confirms success | Evidence/assurance | Prototype behavior |
| --- | --- | --- | --- |
| Cash | Authorized merchant after receiving cash | Actor, time, amount, receipt; `MERCHANT_CONFIRMED` | Real recording flow, labeled test data in demo |
| External card terminal | Authorized merchant after terminal reports success | Terminal reference and actor; `MERCHANT_CONFIRMED` | No claim of automatic terminal integration |
| Integrated card/eligible digital pay method | Payment provider | Verified event/reference/amount/currency; `PROVIDER_VERIFIED` | Provider sandbox or clearly labeled simulator |
| AirPay wallet experience | Suitable wallet/payment provider for live use | Provider transfer evidence | Demo ledger only until live arrangement exists |

Apple Pay/Google Pay visibility depends on the selected provider and customer environment; do not display an enabled method that cannot actually be used. Physical terminal success is not independently verified unless a real terminal integration exists. This difference can affect eligibility for high-value sponsor rewards.

Only one active payment attempt is allowed. If a card attempt is uncertain, a cashier cannot press cash to force completion. First reconcile or obtain definitive cancellation. Split tender and partial payments are excluded from the initial implementation; introducing them requires a new payment allocation design.

## 5. Commit sequence and retry safety

1. Lock the checkout and relevant inventory/funding rows in stable order.
2. Verify acting scope, claim/session, current state, attempt uniqueness and exact amount/currency.
3. Persist payment evidence once. Unique provider identifiers and idempotency keys reject duplicate financial effects.
4. If the sale can progress, consume/reserve the appropriate inventory, record the paid checkout and create the merchant order and immutable receipt snapshot.
5. Record an outbox event in the same database transaction.
6. Commit; downstream workers issue eligible passport/review availability and notifications idempotently.
7. Return the authoritative state. Socket messages accelerate the UI but REST status remains sufficient.

Provider network calls happen outside long-held database transactions. Persist the attempt intent before calling the provider, use the provider's supported idempotency mechanism and reconcile after ambiguous responses. The webhook endpoint authenticates the provider event, records its identity and raw protected evidence as needed, then acknowledges safely. It does not trust browser-reported success.

The same idempotency key and same payload return the same result. Reusing a key with different business meaning produces a conflict. If the response is lost after commit, the frontend retrieves/retries the same operation instead of creating a second checkout.

## 6. Automatic stamp timing

An eligible `COMPLETED` merchant order is the source of a purchase stamp. For cash/terminal in-person sale, payment and confirmed handover can happen in one command, so the stamp feels immediate. For provider checkout, if goods are not handed over yet, show paid/awaiting handover. For shipped orders, show pending passport progress until delivery/collection completion.

The stamp worker uses a uniqueness constraint on program plus merchant order and the claimed customer identity. Replaying the completion event returns the existing stamp. It does not mint another stamp for each payment retry, purchased product, receipt view or channel.

If payment succeeded but the passport worker is delayed, show **Purchase confirmed; passport updating**. The team must never roll back a legitimate payment simply because a celebratory animation failed.

## 7. Guest receipts and privacy

A guest may complete a supported payment without first creating a permanent account. The checkout is still bound to a protected guest session. The receipt claim is a separate one-time capability with a server-declared expiry. It is not the permanent storefront QR and is not merely the order number.

After verified login, claiming the order attaches it exactly once. A completed qualifying order then produces its stamp; an unfulfilled order remains pending. Repeating the claim as the same owner is idempotent. A conflicting account receives a non-disclosing conflict/support outcome.

The receipt identifies merchant, items, quantities, applied offers, goods/fees/tax breakdown where configured, total, method, assurance, date and references. Do not show raw payment credentials. Receipt access never enrolls the customer in a newsletter.

## 8. Refunds and reconciliation

Refunds reference original order lines, quantities and monetary allocations. Authorize the actor; lock refundable capacity; subtract successful and pending refunds from the refundable limit; create a refund attempt. Provider refunds become final only from authoritative confirmation. Cash returns require authorized merchant recording and remain merchant-confirmed evidence.

Stock is restocked only after an explicit suitable-return decision. A financial refund does not prove that a consumable product is back on the shelf. Confirmed refund events recompute stamp qualification and dependent reward state using original terms. Reviews remain a record of the actual experience, with refund context.

Reconciliation cases include captured payment on cancelled/expired checkout, wrong amount/currency, duplicate provider references, provider success without a known attempt, pending refunds and terminal/manual mistakes. The operator sees evidence, current exposure and allowed resolution. Do not “fix” discrepancies by editing historical amounts.

Late success after expiry is retained as a real financial fact, but it does not authorize overselling or silently reopening the basket. Default resolution is a controlled refund/reconciliation workflow; any alternative fulfillment requires explicit availability checks and customer agreement.

## 9. Wallet boundary

The demo wallet may show a simulated balance, merchant transfer, receipt and reversal. Its ledger uses atomic paired debit/credit entries, idempotent transfer IDs and no negative spendable balance. Seeded demo credits are labeled as test funds. Refunds reverse the corresponding simulated transfer rather than editing balances directly.

There is no live customer top-up, cash-out or person-to-person transfer in the prototype. A production wallet requires the suitable provider, contractual model and operating review identified in D-003. Loyalty stamps and promotional grants are not silently converted into stored money. See [sources and assumptions](26-SOURCES-AND-ASSUMPTIONS.md) for primary payment references.

## 10. Required proof before this flow is called complete

- Two simultaneous confirmations yield one payment/order and one eligible stamp.
- A forged client success and a wrong provider signature cannot create payment success.
- A second customer cannot steal an already bound checkout.
- Unknown provider status blocks switching to cash.
- Out-of-stock and expired checkouts cannot be paid through ordinary stale UI actions.
- Captured late payment opens a recoverable exception rather than disappearing.
- An online paid but undelivered order has pending, not final, purchase stamp status.
- Partial/full refunds do not exceed received funds or create duplicate reversal effects.
- Guest claim cannot succeed with only the order ID.
- Cash/terminal/provider/simulation assurance is visible in records and internal reports.

The endpoint contract is [12-API-SPECIFICATION.md](12-API-SPECIFICATION.md); the cross-feature policy is [04-BUSINESS-RULES.md](04-BUSINESS-RULES.md).
