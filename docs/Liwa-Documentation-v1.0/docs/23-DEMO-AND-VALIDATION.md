# 23 — Hackathon demonstration and real-world validation

**Status:** DESIGN-BASELINE. **Owners:** both. **Implementation/validation results:** none recorded in this documentation package.

The event brief asks the team to identify who in Al Dhafra gains, what they gain and proof that the idea works. Do not invent a separate judging rubric. Our intended beneficiaries are local family businesses and producers in Liwa; the platform connects discovery during a visit with future purchases and returns. The passport is the thread between those moments.

## 1. What the demonstration must prove

The core technical claim is narrow and testable: a legitimate recorded sale can produce one durable customer receipt and one eligible passport stamp, across approved payment methods, without duplicate rewards. A later completed online purchase from the seller can continue that relationship after the visitor leaves.

The community claim needs evidence beyond working code. A working QR checkout proves the mechanism; it does not prove increased revenue, profitable delivery or year-round retention. Separate these claims in the presentation.

| Claim | Suitable evidence | Insufficient evidence |
|---|---|---|
| A merchant can onboard and sell | Observed completion with a willing participant; task time/errors | A polished empty dashboard |
| The passport follows real order state | Database-backed sale/refund/retry demonstration | A stamp animation triggered by a scan |
| Discovery reaches less-visible shops | Observed navigation/visits and seller feedback | Total map page views alone |
| Visitors want to stay connected | Explicit follows/opt-ins and interview reasons | Automatically created accounts counted as interest |
| Purchases continue after leaving | Recorded later purchases with delivery/pickup evidence | “Would buy again” survey answers counted as revenue |
| A box is financially controlled | Merchant accepted terms, worst-case calculation, stock/budget tests | Average margin or an unrestricted product picker |

## 2. Five-minute demo script

This is a suggested pacing plan. Adjust to the organizer's actual presentation time when provided.

| Time | Screen/action | Point to explain |
|---|---|---|
| 0:00–0:30 | Short problem statement and one local-business persona | A festival visit can start a continuing relationship; name the specific beneficiary |
| 0:30–1:15 | Visitor map/storefront and Smart Explorer Route if implemented | Find relevant local businesses, with hours and practical route assumptions |
| 1:15–2:20 | Merchant taps Sell, selects stock, shows QR; visitor scans and confirms | Payment is explicit; cash is merchant-confirmed or electronic payment is sandbox/provider-confirmed |
| 2:20–3:00 | Receipt, passport stamp, reward progress and a duplicate retry | One eligible sale, one stamp; no reward for merely scanning |
| 3:00–3:45 | The same customer returns online and completes a later order scenario | Passport continues after leaving; distinguish simulated fulfillment from observed delivery |
| 3:45–4:30 | Optional merchant-funded reward or bounded Liwa Box | Offers come from merchants; admin coordinates accepted terms and controlled selections |
| 4:30–5:00 | Evidence and next pilot step | State measured results, what remains unproven and the next practical validation |

If only P0/P1 is implemented, demonstrate a merchant reward instead of an unfinished box. A static box design can be shown briefly as the planned next release, with explicit labeling. Do not present a clickable mock as an integrated transaction.

## 3. Demo setup and failure rehearsal

Prepare one merchant device/browser and one visitor phone/browser. Seed at least two merchants so isolation and discovery are visible. Include a simple, legible sale with prices matching the backend fixture, one existing passport stamp, one eligible reward and an independent customer for negative access checks. Mark names/products as synthetic unless a real merchant has agreed to appear.

Keep the core path fast: short product list, readable QR, clear total and payment method, visible pending status and a receipt that explains whether payment was merchant-confirmed or provider-verified. Do not force newsletter consent or app installation to reach the stamp.

Rehearse twice from a clean reset. Also rehearse denied camera access, expired QR, lost connection after confirmation, slow webhook, duplicate request and a refund. Have a local/recorded fallback from a verified run, labeled as recorded or offline demonstration. Do not use a fake success screen to hide a backend failure.

The final presentation may show aggregate counts or sanitized activity but no live customer contact details, OTPs, bank data, reusable receipt claim secrets or private merchant financial terms. Any visible transaction numbers used in slides must be synthetic or consented and redacted.

## 4. Merchant interviews before building beyond the core

Target five to ten willing local sellers as a proposed research sample, not a claimed partnership count. Include more than one product category and at least one seller outside the busiest festival cluster where possible. Participation and real-sale eligibility follow D-004; do not imply every informal producer is automatically cleared for live platform commerce.

Ask open questions before pitching features:

1. Where do customers find you during the festival, and what happens afterwards?
2. Can a previous visitor find and reorder from you today? Show the actual process.
3. Which products can you reliably keep stocked, pack and deliver after the season?
4. How do you record a cash or card sale now, and who at the stall would use this system?
5. What reward could you afford and honor? What quantity, expiry and restrictions would you need?
6. Would you join a shared box at an agreed per-item payout? Who would pack/hand over the items?
7. What customer information do you actually need to fulfill an order? Which communication channels are practical?
8. What would make you stop using this platform after the festival?

Record actual answers, relevant constraints and quotes only with permission. Never invent merchant pain points, revenues or willingness to discount. Evidence that an existing WhatsApp process already works is useful: the product must earn its place by improving the parts that remain difficult.

## 5. Visitor usability sessions

Use short sessions with a clear task, not a tour in which the team explains every button. Ask a participant to find a seller, see whether it is open, choose a route if available, understand a promotion, scan a purchase QR, find their stamp and decide whether to follow or opt in. Observe confusion, time and errors.

For after-visit testing, ask the same participant later to find the seller and prepare a reorder without help. If no real purchase occurs, label the result as task completion or reorder intent. A survey promise is not a transaction. Ask whether they understand reward expiry despite the passport history remaining available.

Recruitment should not require the person to buy or subscribe. Test English and Arabic layouts with users who can assess the language; generated translations alone do not establish language quality. Where feasible, test a lower-powered phone, denied GPS and weak connectivity.

## 6. Pilot experiments and measurement definitions

### Experiment A — Counter workflow

Observe participating sellers using the sale/QR flow with permitted test or pilot transactions. Measure successful task completion, cashier time, scan/claim failures, reconciliation exceptions and duplicate effects. This tests operational usability and correctness, not incremental demand.

### Experiment B — Discovery

Place an approved discovery entry point before the point of purchase, or invite participants to use the map/route before choosing a seller. Record which businesses were discovered and visited with consent. A QR scanned only after the customer already bought cannot prove it generated that purchase. Small samples provide directional evidence; report the sample and limitations.

### Experiment C — After-visit continuity

Among users who explicitly agree to receive relevant follow-up, measure later storefront visits, initiated orders, completed purchases and failures in fulfillment. Define the observation window in advance, for example 7 or 30 days after the first visit. The finals may occur before a meaningful post-festival window exists; state that honestly and report early usability or intent separately.

### Experiment D — Controlled community box

Obtain actual proposed payouts/stock limits from willing sellers, assemble the eligible set, test the most expensive allowed combination and validate packaging/delivery cost assumptions. Before a real campaign, confirm who packs, who handles customer support and who funds any gap. A viable synthetic fixture does not prove a viable real campaign.

| Metric | Definition | Reporting rule |
|---|---|---|
| Participating merchants | Distinct verified merchants actively testing/using the agreed flow | Separate invited, interested, onboarded and active |
| Successful checkout rate | Completed valid checkout attempts ÷ eligible initiated checkout attempts | Define exclusions; separate simulation/manual/provider evidence |
| Passport claim rate | Qualifying completed purchases attached to a customer passport ÷ qualifying completed purchases | Guests and later claims tracked without double counting |
| Repeat customer rate | Customers with at least two completed eligible orders ÷ customers with at least one, within stated cohort/window | Separate same-day repeats from after-visit repeats |
| After-visit purchase count/value | Eligible completed purchases after the defined visit window | Do not infer physical departure solely from an online checkout |
| Merchant net merchandise sales | Completed merchandise amounts minus confirmed merchandise refunds | State fee/shipping/tax treatment; exclude demo records |
| Reward redemption rate | Confirmed unique redemptions ÷ eligible issued grants, within stated period | Track expired/revoked separately |
| Follow-up opt-in rate | Explicit valid marketing opt-ins ÷ users offered the choice | Follows/reviews/accounts are not opt-ins |
| Fulfillment success | Delivered/collected eligible orders ÷ paid orders due for fulfillment | Report cancellation, pending and failed delivery separately |

The user's rejected Personal Impact Score remains excluded. These measures are internal validation and merchant/community reporting; the visitor experience should feel useful and desirable, not like a request for charity.

## 7. Evidence log template

```text
Evidence ID and date:
Claim being tested:
Participant/business pseudonym and consent status:
Environment: synthetic / real approved pilot:
Payment evidence: sandbox / merchant-confirmed / provider-verified:
Task or experiment:
Observation window and sample:
Observed result (include failures):
What this supports:
What it does not yet support:
Sanitized evidence location:
Next change or experiment:
```

Keep observations and interpretations separate. Record failed attempts and refusals, not just positive quotes. Do not publish personal data or merchant financial details without permission. The initial log is empty; this package contains no invented participants, partner agreements, revenue or test outcomes.

## 8. Pitch and handover boundaries

Describe the implemented mechanism with confidence and the unvalidated economics with precision. “A customer can keep collecting stamps on completed online purchases” is a demonstrable product behavior. “This creates year-round income” is a hypothesis until follow-up sales and fulfillment support it.

The presentation should end with a concrete next step: an approved small merchant pilot, resolved delivery/payment partners where needed, and a defined follow-up measurement window. Do not invent sponsors, institutional endorsements or a community-ownership structure. The project is a community platform working concept; the final name, operator and live agreements remain decisions.
