# 04 — Business rules and cross-feature invariants

Rules in this file are the shared behavior contract. Feature documents explain how to apply them. A new screen or endpoint may not weaken them. Unless explicitly marked USER-CONFIRMED, operational defaults below are DESIGN-BASELINE and changes require a recorded decision and corresponding contract/test update.

## 1. Precedence and units

| Rule | Invariant |
| --- | --- |
| BR-001 | Follow the user's explicit product decisions, then the current decision register, then these shared rules and the specialized feature specification. Resolve contradictions visibly; do not choose whichever source is easiest to implement. |
| BR-002 | Money uses integer minor units in AED: `20000` represents AED 200. APIs use `...Minor` fields; SQL uses `..._minor`. Never calculate money with floating-point fractions. |
| BR-003 | Store timestamps as UTC instants. Display local times and evaluate local calendar-day limits using `Asia/Dubai`, not the browser or server's accidental timezone. |
| BR-004 | Product prices, discounts, taxes, terms, merchant payout commitments and descriptive line information are snapshotted at confirmed quote/checkout. Historical receipts do not change when the catalog changes. |
| BR-005 | The server calculates eligibility, totals and state transitions. Client totals and success screens are presentations, not authority. |

Price display includes the total the customer is agreeing to pay, with itemized fees and a tax breakdown when configured. Live tax treatment, receipt obligations and returns policy are OPEN-LIVE D-007. A demonstration tax setting must be labeled as a test configuration. Do not infer that a merchant is tax-exempt or that every business has the same tax treatment.

**Zero-total commerce is excluded from the initial baseline.** If the authoritative payable total is zero, reject opening/payment of that commerce checkout with `ZERO_TOTAL_USE_REDEMPTION`. Free `PRODUCT` or `EXPERIENCE` rewards use the dedicated reward-redemption flow. Do not invent a successful zero-value payment, a paid order or a purchase stamp to complete a free benefit. Percentage/fixed discounts remain supported, but a resulting zero-total basket cannot proceed through the initial payment flow. A future no-charge order lifecycle requires an explicit contract change.

## 2. Identity, ownership and public visibility

| Rule | Invariant |
| --- | --- |
| BR-006 | Public browsing does not require registration. Ownership, saved passport, reviews, follows and protected data require a verified account or the explicitly bound guest-checkout capability. |
| BR-007 | Every protected action checks active membership, permission, resource scope and state. A valid login alone does not grant merchant or region access. |
| BR-008 | Only verified and operationally eligible businesses can publish sellable listings. Draft/rejected/suspended businesses cannot open new sales. |
| BR-009 | Suspending or archiving a business prevents new activity without erasing paid obligations, receipts, audit records or valid support paths. |
| BR-010 | A location is public only when the business intentionally publishes it. Temporary stalls require dates; expired stalls cannot be described as currently operating. |

## 3. Catalog, stock and offers

| Rule | Invariant |
| --- | --- |
| BR-011 | A sellable item identifies a variant/SKU, fulfillment location, current price and available quantity. Historical order lines retain snapshots even if the product is archived. |
| BR-012 | Availability is stock on hand less active reservations and other accepted allocations. Reservation, consumption and release are transactional and cannot produce negative availability. |
| BR-013 | Cart display is not a stock guarantee. Stock is guaranteed only for the documented reservation window returned by the server. |
| BR-014 | A merchant controls its offer, eligible products, duration, cap, customer eligibility and funding. Administrators cannot apply an unfunded or unaccepted discount to the merchant. |
| BR-015 | No stacking is the default: one economic promotion per affected line. Community box pricing excludes additional discounts unless its accepted version explicitly permits them. |
| BR-016 | Offer eligibility is checked at quote/reservation and applied terms are snapshotted. An expired link cannot resurrect a promotion. Cancelled/failed unpaid checkouts release reserved discount capacity. |

The default stock reservation is **10 minutes**. The QR link is valid for **5 minutes**, which is a separate control. A payment already pending can receive a bounded server-managed stock extension up to **30 minutes total**. A reloaded screen does not extend either period by itself. All three values are configurable versioned defaults, with changes reflected in server responses and UI copy.

Catalog edits use optimistic concurrency. A stale owner screen receives a conflict rather than silently overwriting another edit. Editing a variant's price cannot mutate an already open checkout. The merchant cancels and reopens the checkout when a material correction is needed.

## 4. Checkout, payment and order state

| Rule | Invariant |
| --- | --- |
| BR-017 | A QR scan opens a reviewable checkout; it never automatically charges a customer or grants a purchase stamp. |
| BR-018 | The checkout must be bound to one authenticated customer or one guest session before a customer payment attempt. A second claimant cannot hijack an active claim. |
| BR-019 | Exactly one payment attempt can be active for a checkout. Unknown provider status is not equivalent to failed payment. Do not collect cash while a potentially successful provider attempt remains unresolved. |
| BR-020 | Cash and non-integrated terminal payments are confirmed by an authorized merchant and labeled `MERCHANT_CONFIRMED`. Online provider success requires verified provider evidence and is labeled `PROVIDER_VERIFIED`. |
| BR-021 | Financial mutations use idempotency, database uniqueness, row locking and durable evidence. Duplicate requests, webhooks and worker delivery cannot create duplicate payment settlement, order or reward. |
| BR-022 | `PAID` preserves a checkout's payment fact. Refund/dispute facts are separate; do not rewrite a paid checkout to make it appear never paid. |
| BR-023 | An in-person order completes when paid and handed over. A shipped/pickup online order completes when fulfillment is confirmed by the supported evidence path. Payment alone does not mean delivery. |
| BR-024 | Late provider success after cancellation/terminal expiry creates a reconciliation exception and controlled refund/resolution. Never discard the success event, reopen automatically or consume unavailable stock. |

Opening a sale reserves stock. Final confirmation consumes the reservation when the transaction can legally progress, creates the immutable receipt/order snapshot and writes a durable event for downstream processing. Any downstream delay is recoverable from that event. A socket animation is not part of the financial commit.

## 5. Passport and reviews

| Rule | Invariant |
| --- | --- |
| BR-025 | One qualifying completed merchant order creates at most one purchase stamp per passport program. Online is a channel attribute; do not issue an additional online stamp for the same order. |
| BR-026 | A passport collection persists. Challenges, offer eligibility, claim windows, grants and redemption reservations have their own explicit dates. Persistent collection does not imply an eternal reward promise. |
| BR-027 | Visit evidence, experience evidence and purchase evidence are distinct. A visit stamp cannot satisfy a purchase-only challenge. |
| BR-028 | The default qualifying purchase has positive eligible merchandise value after discounts and confirmed refunds. Shipping, processing fees and taxes excluded by the challenge definition cannot inflate its threshold. The definition is versioned and snapshotted. |
| BR-029 | A visit stamp is limited to one per customer/location/local calendar day in the baseline. Presence evidence must use the supported staff/location challenge protocol; GPS alone is insufficient. |
| BR-030 | A guest purchase becomes associated with a passport only after secure account claim. Possession of an order ID or a public QR is insufficient. |
| BR-031 | Reviews require the customer's claimed qualifying transaction and are unique per customer/merchant order. Refunds preserve authentic review history with an accurate label. Owners cannot delete negative reviews. |

For merchandise tax treatment, the program must name the field it uses rather than infer from display formatting. The baseline uses the eligible goods amount after line discounts and excluding shipping/fees; the configured tax treatment is recorded with the program. A numeric threshold is not silently changed after a customer has made the qualifying purchase.

The receipt claim token is separate from the public storefront and checkout QR tokens. Its expiry is returned explicitly as `claimExpiresAt`. Expired claims use a support recovery path with evidence; no operator promises that presenting an order number alone recovers ownership.

## 6. Rewards and campaigns

| Rule | Invariant |
| --- | --- |
| BR-032 | A reward has an accountable issuer/funder, terms, budget or stock capacity, eligibility and redemption policy. No grant is promised beyond reserved capacity. |
| BR-033 | Redeeming a grant reserves it, verifies the correct merchant/customer, then atomically consumes it. Expiry, cancellation and failed payment release or expire the reservation according to its terms. |
| BR-034 | Participating merchants accept the exact version of a community campaign, including products, quantities, payouts and fulfillment obligations. Material changes require new acceptance. |
| BR-035 | Every permitted Liwa Box combination must fit the committed funding bound. Check a conservative worst case or an exact constrained maximum; average cost is insufficient. |
| BR-036 | Each selected box is checked again against current stock, per-item limits, campaign capacity and funding. Reserve the complete selection atomically or reject it clearly. |
| BR-037 | Buyer refund allocations and merchant payout commitments are separate records. Neither can be invented by dividing the box price equally between merchants. |

A paused campaign accepts no new checkouts. Existing paid commitments remain valid. A merchant can withdraw unreserved future stock through a controlled change, but cannot silently abandon already paid or actively reserved obligations. Price/subsidy/participation changes create a new campaign version and invalidate unaccepted quotes; paid snapshots remain unchanged.

## 7. Refunds, consent and honest reporting

| Rule | Invariant |
| --- | --- |
| BR-038 | Refunds are limited by captured/received value less previously completed refunds. Pending refunds also reserve refundable capacity to prevent concurrent over-refund. |
| BR-039 | A confirmed refund recomputes stamp qualification from original terms and affected lines. Reverse only when eligibility no longer holds. Revoke unspent dependent grants; flag spent-grant exceptions without automatic debt or unauthorized deduction. |
| BR-040 | Following, registering, buying, reviewing or claiming a receipt does not authorize marketing. Consent is explicit per sender/channel/purpose, revocable and checked again before sending. |
| BR-041 | Published content and customer reviews have a report/appeal path. Moderation requires a policy reason and audit event; it cannot be used to hide valid customer criticism. |
| BR-042 | Public cached data may be shown offline with freshness context. Payments, stock reservation, stamp issuance, redemption and account changes require an online authoritative response. |
| BR-043 | Reports distinguish live/sandbox, provider-verified/merchant-confirmed, paid/refunded and first/repeat orders. A scan, follow or simulated transaction is not revenue. |
| BR-044 | The customer-facing Personal Impact Score and charity framing remain out of scope. Merchant/community internal reporting remains available. |

## 8. Failure policy

| Situation | Required behavior |
| --- | --- |
| Payment response lost | Show pending, fetch authoritative status and retry safely with the same idempotency key |
| Duplicate webhook/event | Return safe acknowledgment and do not repeat side effects |
| Out-of-order provider events | Use monotonic verified financial facts; reconcile ambiguous state |
| Stock exhausted before reservation | Reject with current availability and offer a fresh quote |
| Price changes before checkout opens | Show corrected quote and require confirmation |
| Reward expires while displayed | Refetch and explain expiry; do not rely on the stale button |
| Box item unavailable | Reject/requote or obtain explicit substitution approval; no silent swap |
| Merchant suspended after payment | Preserve support/refund/fulfillment case; block new sales |
| Video service unavailable | Keep products, location and checkout usable |
| Routing service unavailable | Show manual/list alternatives and honest estimates |
| SMS/email provider unavailable | Provide retry state; do not accept a universal OTP in production |
| Customer declines marketing | Complete purchase/passport normally |
| Customer declines geolocation | Allow manual route start and supported staff visit confirmation |
| Refund arrives after reward used | Record exception, apply abuse review if warranted, do not manufacture a balance debt |

## 9. Change discipline

Business rule changes identify the rule ID, reason, data migration implications, old/new term versions and acceptance tests. Existing paid orders and issued promises follow their recorded terms except where a documented lawful operational resolution requires otherwise. The team must not silently revise terms to make a demonstration pass. See [decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md), [testing](15-TESTING.md) and [progress](22-PROGRESS.md).
