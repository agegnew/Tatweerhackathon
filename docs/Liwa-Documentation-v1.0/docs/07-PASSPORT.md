# 07 — Passport, challenges and rewards

**USER-CONFIRMED core:** visitors keep a digital passport, collect meaningful stamps during a visit and continue through eligible online purchases after leaving. Businesses create and fund their own offers/rewards. Community administrators may coordinate challenges with participating businesses. The passport collection persists; individual offers do not become permanent obligations.

## 1. Separate the five concepts

| Concept | Meaning | Example |
| --- | --- | --- |
| Passport | The customer's continuing collection in a program/region | Liwa Passport |
| Stamp | Recorded evidence of a qualifying action | Completed purchase from a date producer |
| Challenge | Versioned rule that evaluates eligible evidence | Buy from three distinct participating merchants |
| Achievement | The historical record of meeting a challenge | Taste of Liwa completed |
| Reward grant | A funded, bounded benefit issued to this customer | One defined merchant discount, valid until a stated date |

This separation lets the passport remain meaningful after a promotion ends. A historical achievement can remain visible while its associated unused grant is expired. A reversal is shown as a correction in history rather than deleting every trace of the purchase.

## 2. Stamp types and evidence

| Customer label | Stored evidence model | When earned | Default limit |
| --- | --- | --- | --- |
| Purchase stamp | `PURCHASE`, channel `IN_STORE` | Paid and completed merchant order | One per program/merchant order |
| Online purchase stamp | `PURCHASE`, channel `ONLINE` | Confirmed delivery/collection completes paid merchant order | Same uniqueness rule; not an additional stamp type for the same order |
| Visit stamp | `VISIT` | Approved location/staff verification | One per customer/location/local day |
| Experience stamp | `EXPERIENCE` | Authorized proof of completing a defined activity | One per customer/experience occurrence unless terms specify otherwise |

A label such as “Online stamp” can be used in the interface, but the backend cannot count the same online order twice as both purchase and online evidence. In a Liwa Box, each participating merchant child order is the purchase unit. Ten products from one shop still create at most one purchase stamp for that completed merchant order.

Every stamp records customer, program, merchant/location where applicable, evidence reference, channel/type, issue time, rule version, assurance and state. A purchase stamp has an immutable source order. A visit stamp has a verification occurrence, location-local date and verifier/protocol evidence. A manual support correction must reference the original eligible evidence and an audited case.

## 3. Purchase eligibility

An order qualifies when all of these hold:

1. It belongs to a permitted participating merchant and program.
2. Payment has authoritative success or permitted merchant-confirmed evidence.
3. Fulfillment is `COMPLETED`.
4. The order is securely associated with the customer.
5. Its eligible merchandise amount after applicable discounts and confirmed refunds satisfies the recorded threshold.
6. Its assurance/channel satisfies the challenge/program policy.
7. No existing stamp already represents this program and merchant order.

The default merchandise threshold is a positive eligible goods amount. A merchant challenge can set a higher threshold, but its value and treatment of tax/fees must be explicit before purchase. Shipping and processing fees do not create qualifying merchandise spend. Free reward-only transactions do not count as paid purchases by default.

Refund recalculation uses the original threshold and item eligibility. It does not retrospectively apply a new, harsher campaign definition. Pending refunds can put high-value grant issuance on hold when the program explicitly requires it, but a pending refund is not silently represented as completed money movement.

## 4. Visit and experience verification

The baseline requires staff-supported evidence: an authorized merchant/location creates a short-lived rotating challenge, the customer scans it and the staff confirms the presence or activity through the assigned branch interface. A staff-assisted lookup/confirmation path supports camera or location-permission failure. The verification is recorded once, with issuer and customer identity.

Location data is optional corroboration; GPS alone is not proof of a legitimate visit. A copied static public QR must not mint an economically valuable reward remotely. Rate limits and unusual patterns help detect abuse but do not replace the evidence rule. The map/storefront QR is a discovery tool, not a visit stamp by itself.

For ticketed or hosted experiences, identify the specific occurrence. Completing an activity on one date does not create unlimited future stamps. An organizer can use a rotating challenge and attendee confirmation; a real ticket integration is a separate future adapter, not assumed here.

## 5. Challenge definition

Each published version contains:

- Title, description, region, issuer and visible terms in supported languages.
- Start/end instants and the applicable local calendar timezone.
- Eligible businesses/locations/products or a defined selection rule.
- Required stamp type, channel and assurance level.
- Counting rule: distinct merchants, number of qualifying orders, eligible visits or specific experiences.
- Thresholds, frequency cap and whether one evidence event may count toward this challenge alongside another challenge.
- Whether pre-existing evidence inside a stated time window counts. Default is only evidence occurring within the version's active window; no unannounced historical backfill.
- Completion limit per customer and repeat interval if repeatable. Default is one completion per version.
- Achievement and associated reward terms, funder, availability, expiry and remaining capacity policy.

Examples remain concepts until configured with participating merchants: **Taste of Liwa**, **Heritage Hunter**, **Local Hero**, **Desert Explorer** and **Liwa Legend**. Names alone do not define executable rules. A “visit five places” challenge must not quietly require five purchases.

Changing material challenge terms creates a new version. Existing eligible evidence and issued promises remain tied to their original version. The UI shows progress against a specific version, not whichever rule the admin last edited.

## 6. Reward issuance and funding

The issuer defines the benefit: percentage/fixed discount, named product, bundle, experience or other supported non-cash benefit. The definition specifies who bears the cost and which merchant will honor it. Cross-business benefits require explicit accepted commitments.

The system atomically checks completion, per-customer limit, grant uniqueness and available funding/stock before issuing an `AVAILABLE` grant. A challenge with limited rewards must disclose that limitation before participation. Do not show “reward secured” until capacity has actually been reserved. A guaranteed-reward challenge requires a reserved capacity policy; if the implementation cannot guarantee that capacity, it must use clearly stated limited-availability terms instead.

A completed achievement can remain valid even if an openly limited reward allocation is exhausted, but the customer must not be misled into believing the reward was guaranteed. A published challenge cannot continue promising benefits after its capacity is exhausted. Admins can pause new participation or publish an explicitly unfunded historical exploration challenge, but cannot create debt for merchants.

## 7. Grant lifecycle and redemption

| State | Entry condition | Exit |
| --- | --- | --- |
| `AVAILABLE` | Issued with valid capacity and terms | Reserve, expire or revoke under recorded policy |
| `RESERVED` | Customer initiates valid redemption/checkout | Redeem, release to available if still valid, expire or revoke |
| `REDEEMED` | Authorized merchant/checkout atomically consumes benefit | Historical terminal state; corrections are separate records |
| `EXPIRED` | Grant/unused reservation exceeds its actual validity | Historical terminal state |
| `REVOKED` | Supporting qualification invalidated or confirmed fraud policy applies | Historical terminal state with reason |

The customer sees the merchant, benefit, eligible goods, minimum spend, expiry and combinability before reserving. A short-lived redemption capability is bound to the grant/customer and authorized merchant. Staff confirmation verifies the reservation and inventory. Scanning a redemption QR on the customer phone does not itself consume the benefit; the correct authorized confirmation does.

For a discount used in checkout, grant reservation and eligible item reservation are coordinated. Successful payment consumes the grant once. Failed/cancelled checkout releases it if still valid. No stacking is the default. A reward with expiry cannot be indefinitely preserved by repeatedly reserving it.

## 8. Refund and abuse behavior

On confirmed refund, recompute the original purchase eligibility. If the remaining eligible value still qualifies, retain the stamp. Otherwise mark it `REVERSED`, preserve source history and recalculate dependent challenge progress.

An unspent grant that depends solely on invalidated progress can be revoked according to its terms. Already redeemed grants create a recorded exception; the platform does not silently charge the customer, make their wallet negative or demand a new payment. Repeated deliberate abuse can trigger a reversible account restriction and review process with evidence.

Visits, self-dealing or merchant-confirmed cash transactions can be excluded from a sponsor's high-value campaign through upfront assurance rules. Do not advertise cash as provider-verified. Administrators cannot issue an arbitrary purchase stamp to make a demo or complaint disappear; replay or correct the original qualified evidence.

## 9. Passport UX

The passport screen has a collection view, active challenges and rewards. Each stamp identifies its merchant/action/date and links to the relevant public shop or receipt when owned. Pending online purchases are clearly separate from earned stamps. Reversed stamps retain a plain-language explanation. Expired rewards do not erase earned history.

Celebrate a new stamp without forcing animation, sound, sharing, review or marketing consent. Use accessible progress text such as “2 of 3 merchants” alongside graphics. Arabic mirrors the layout appropriately while preserving readable amounts and identifiers. A lost connection can leave the current session's already-rendered collection in memory with a freshness indication; private passport/receipt responses are not placed in the public service-worker cache. The application cannot award or redeem locally.

“Passport never expires” describes the continuing account collection, subject to the user's account/deletion choices and adopted retention policy. It does not require retaining personal data against the user's request or maintaining a discontinued reward forever.

## 10. Acceptance scenarios

| Scenario | Expected result |
| --- | --- |
| Buy three items in one completed order | One purchase stamp |
| Repeated payment webhook or order event | Same existing stamp |
| Complete an online order after the festival | Eligible stamp added to the same passport |
| Pay online but wait for delivery | Pending progress; no completed purchase stamp |
| Visit one location twice on the same local day | One visit stamp |
| Visit without buying during a purchase challenge | Visit history only; purchase counter unchanged |
| Refund one line but still meet original minimum | Stamp remains active |
| Fully refund qualifying goods | Stamp reversed; dependent unused grants reevaluated |
| Two devices redeem the same grant | At most one successful redemption |
| Scan while offline | No authoritative award/redemption; reconnect state |
| Owner changes reward terms | New version; existing commitments preserved |

See [AirPay](06-AIRPAY.md), [campaigns](08-CAMPAIGNS-AND-LIWA-BOX.md) and [testing](15-TESTING.md) for connected contracts.
