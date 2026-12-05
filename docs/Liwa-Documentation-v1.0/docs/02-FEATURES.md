# 02 — Feature specification and requirement catalog

This is the canonical requirement-ID catalog. Requirement IDs remain stable when a feature changes priority. Each requirement traces to the team's conversation or an explicitly labeled design baseline. [Traceability](25-REQUIREMENTS-TRACEABILITY.md) maps these requirements to implementation and validation.

## 1. Complete catalog

| ID | Requirement | Priority | Origin |
| --- | --- | --- | --- |
| RQ-001 | Create lasting opportunity for local businesses before, during and after visits | All | USER-CONFIRMED |
| RQ-002 | Guest public browsing and lightweight passwordless identity | P0 | USER-CONFIRMED; authentication details DESIGN-BASELINE |
| RQ-003 | Merchant registration, draft preparation and community verification | P0 | USER-CONFIRMED |
| RQ-004 | Permanent branches and temporary festival locations with hours and dates | P0 | USER-CONFIRMED; lifecycle DESIGN-BASELINE |
| RQ-005 | Products, variants, prices, availability and inventory | P0 | USER-CONFIRMED |
| RQ-006 | Merchant photos and short promotional videos | P1 | USER-CONFIRMED |
| RQ-007 | Public storefronts and relevant business/product discovery feed | P0/P1 | USER-CONFIRMED |
| RQ-008 | Interactive map, filters and directions | P0 | USER-CONFIRMED |
| RQ-009 | Smart Explorer Route based on interests, time, budget and availability | P1 | USER-CONFIRMED |
| RQ-010 | Live Liwa timed offers, announcements and activities | P1 | USER-CONFIRMED |
| RQ-011 | Merchant-created and merchant-controlled offers | P1 | USER-CONFIRMED |
| RQ-012 | Role permissions scoped to customer, business, branch and region | P0 | USER-CONFIRMED; exact matrix DESIGN-BASELINE |
| RQ-013 | Lightweight Sell/POS flow with server-calculated checkout | P0 | USER-CONFIRMED |
| RQ-014 | Expiring QR checkout with safe buyer binding and replay protection | P0 | USER-CONFIRMED; security DESIGN-BASELINE |
| RQ-015 | Cash, external terminal and provider payment paths with distinct assurance | P0 | USER-CONFIRMED; provider OPEN-LIVE |
| RQ-016 | Digital receipt and secure account claim after guest purchase | P0 | USER-CONFIRMED; claim details DESIGN-BASELINE |
| RQ-017 | Verified purchase, visit and experience stamp mechanisms | P0/P1 | USER-CONFIRMED; eligibility DESIGN-BASELINE |
| RQ-018 | Persistent passport collection; explicit reward/challenge expiry | P0 | USER-CONFIRMED |
| RQ-019 | Merchant and community passport challenges | P1 | USER-CONFIRMED |
| RQ-020 | Funded reward grants, reservations and controlled redemption | P1 | USER-CONFIRMED; funding OPEN-LIVE |
| RQ-021 | Reviews from qualifying transactions and merchant replies | P0 | USER-CONFIRMED |
| RQ-022 | Follow and save businesses for later discovery | P1 | USER-CONFIRMED |
| RQ-023 | Independent consent for newsletters, offers and notifications | P1 | USER-CONFIRMED; channel policy DESIGN-BASELINE |
| RQ-024 | Single-business online ordering and reordering with fulfillment terms | P1 | USER-CONFIRMED; delivery OPEN-LIVE |
| RQ-025 | Eligible completed online purchases continue the same passport | P1 | USER-CONFIRMED |
| RQ-026 | Return to Liwa: future events, seasonal experiences and returning-customer offers | P1 | USER-CONFIRMED |
| RQ-027 | Community-admin campaigns with explicit merchant participation | P2 | USER-CONFIRMED |
| RQ-028 | Build a Liwa Box from a controlled selectable product pool | P2 | USER-CONFIRMED |
| RQ-029 | Validate campaign economics, quantity limits, inventory and funding capacity | P2 | USER-CONFIRMED; algorithm DESIGN-BASELINE |
| RQ-030 | Box fulfillment ownership, refunds and transparent settlement records | P2 | USER-CONFIRMED; live operations OPEN-LIVE |
| RQ-031 | Merchant operational and sales reporting | P1/P2 | USER-CONFIRMED |
| RQ-032 | Internal aggregate community reporting and validation evidence | P2 | USER-CONFIRMED |
| RQ-033 | English/Arabic, RTL, mobile usability and accessibility | P0 onward | Agreed addition; details DESIGN-BASELINE |
| RQ-034 | Offline-friendly public pages and honest connectivity states | P1 | Agreed addition; limits DESIGN-BASELINE |
| RQ-035 | Wallet experience in sandbox; real wallet through a suitable provider | P2 | USER-CONFIRMED; live capability OPEN-LIVE |
| RQ-036 | Tenant isolation, audit history, fraud controls and trustworthy evidence | P0 onward | USER-CONFIRMED; enforcement DESIGN-BASELINE |
| RQ-037 | Refunds, failed payments and reconciliation without duplicate benefits | P0 onward | DESIGN-BASELINE required by agreed commerce |
| RQ-038 | Moderation, appeals and bounded administrative support | P0 onward | USER-CONFIRMED; procedure DESIGN-BASELINE |
| RQ-039 | Optional AI assistance for listing/translation drafts reviewed by merchants | P2 optional | Earlier proposed feature retained; not core |
| RQ-040 | Clean repository, separate frontend/backend/core/features, explicit team tasks | P0 onward | USER-CONFIRMED |

## 2. Discovery and storefronts

**RQ-004–010.** A public business profile contains its verified trading identity, display name, bilingual description when provided, categories, logo and cover image, participating locations, hours, catalog, relevant offers, media, review summary and a contact method the owner has chosen to publish. The platform's verification label means the platform completed its documented review; do not imply a government endorsement.

Each location includes coordinates, address/directions, contact visibility, opening hours, exceptions and permanent/temporary type. Temporary stalls require start/end dates. A closed or expired stall does not appear as currently open. A business can remain discoverable after its festival stall closes if it has an active online catalog or another public location.

The map and list use the same filters: region, category, open now, availability, relevant passport challenge and distance when location is available. Geolocation permission is optional. Visitors can select a starting point manually. Public location responses never expose private production addresses that the owner has not selected for display.

The feed contains merchant content, relevant products, offers and events. Initial ranking is explainable: current region, chosen interests, freshness, availability and followed businesses. No secret paid ranking or unsupported claim of AI personalization. Reported or suspended content leaves public surfaces. A video must have a title/caption and poster image; autoplay is muted and respects reduced motion/data preferences. Upload limits and moderation are specified in [UI/UX](13-UI-UX-DESIGN.md) and [security](14-SECURITY.md).

Smart Explorer Route accepts a start point, available duration, interests, maximum spending preference, travel mode and optional passport goal. It returns a suggested sequence with travel estimates, visit durations, opening-time compatibility and optional spending estimates. Estimated product/experience spending is not a guarantee of total trip cost. The visitor can remove stops, reorder when feasible and regenerate. If routing data is unavailable, show an explicitly estimated/manual itinerary with directions links; do not display invented precise travel times. Recheck opening hours and temporary-stall dates at preview time.

Live Liwa is a time-bounded publishing capability: owner-created offers, fresh products, demonstrations, events and announcements. Every post includes a start/end instant and a location or online applicability. An offer post links to an actual offer definition; marketing copy alone cannot alter checkout prices. Expired announcements remain in owner history but leave the live feed. Merchant edits cannot rewrite offers already snapshotted into paid orders.

**Acceptance examples:** a guest can find a verified stall without logging in; denying location still permits discovery; an expired stall is excluded from open-now routes; an expired Live Liwa deal cannot be applied by reusing its URL.

## 3. Business operating tools

**RQ-003, 005, 011–013, 031.** A merchant scans a public onboarding QR, verifies contact information, creates an account and drafts a business profile. An account is required to own or edit catalog data; public QR access does not permit anonymous merchant publishing. The owner submits verification information and sees review status and required corrections. Draft data is private until authorized publication.

Products have a stable identity, bilingual display text where available, category, media, variants/SKUs, price, availability and fulfillment eligibility. A product may be active for in-person sale but unavailable for shipping. Inventory is tracked by variant and fulfillment location. Archiving a product stops future sale without erasing historical order lines. Negative availability is not a supported selling mode in the baseline.

The owner creates discounts, bundles, buy-one-get-one offers, returning-customer offers and passport rewards. All require validity, eligibility, capacity and combinability terms. UI explains why an offer does or does not apply. Owner-defined text cannot bypass automatic price and quantity validation. Staff permissions are narrower than ownership; [the role matrix](03-ROLES-AND-PERMISSIONS.md) is authoritative.

Merchant reporting shows confirmed orders, revenue, refunds, net sales, qualifying repeat customers, inventory and funded redemption use. It distinguishes recorded cash/terminal sales from provider-verified sales and simulation from live activity. It is not an unrestricted list of customers' contact details.

## 4. Checkout and passport

**RQ-013–021, 035, 037.** The merchant starts a sale, chooses items and presents a checkout QR. The customer sees the merchant, items, amount and available methods, then confirms the intended action. Cash or an external terminal requires an authorized merchant's confirmation. Online payment requires provider-confirmed success. Wallet-like transfers are sandbox-only until provider and operating arrangements are resolved.

Payment and fulfillment determine the passport outcome. For in-person sale, payment plus handover completes the merchant order, allowing its eligible stamp. For shipped orders, payment alone does not finalize the purchase stamp; completion after fulfillment does. A customer can see pending progress while waiting. One eligible merchant order yields one purchase stamp per program, irrespective of the number of products.

The passport retains its history across visits and purchases. A challenge can reward variety, repeated support of one merchant, completed experiences or visits to different places. The challenge definition distinguishes visit evidence from paid-purchase evidence. A purchase stamp can contribute to multiple distinct challenges only when each challenge's terms permit it.

Reviews require the relevant qualifying merchant order. One review per merchant order can be edited by its author; business replies are separate. Moderators may remove prohibited content according to a published reason, but owners cannot delete a review simply because it is negative. A refund does not erase an authentic review of an actual transaction.

See [AirPay](06-AIRPAY.md) and [Passport](07-PASSPORT.md) for the complete lifecycle, replay prevention and reversal mechanics.

## 5. The relationship after leaving

**RQ-022–026.** The account retains followed businesses, purchase history and passport progress. The discovery experience can emphasize recent products and relevant offers from these merchants without changing the customer's marketing consent. A follow is an in-app relationship; subscribing to email, SMS or push marketing is a separate action.

Reorder starts a new quote from the current catalog. It does not blindly repeat old prices, stock, tax or delivery terms. Changed or unavailable items are explained before payment. The first general online cart contains products from one business. Multi-business ordering is supported only through the defined community campaign flow in P2; unrestricted cross-shop carts are not implied.

Return to Liwa shows future local events and merchant experiences, with date, organizer, place, capacity where relevant and a clear action such as directions or an external booking link. Listing an event does not imply that the platform supports ticket inventory, accommodation booking or transport booking. Those are separate future decisions.

Notifications include transactional messages and optional marketing. Receipt/order updates do not contain unrelated marketing by default. Unsubscribe is straightforward and queued marketing checks consent again before sending. Quiet hours, frequency caps and channel configuration are proposed operating rules, not assumptions of blanket permission.

## 6. Community campaigns and Liwa Box

**RQ-027–030.** A community administrator can propose “choose exactly 10 eligible items for AED 200,” with the amount and count treated as an example. The administrator defines the campaign boundary. Each merchant approves their products, stock commitment, payout and terms. Visitors choose only from the accepted pool and see how many items remain to complete the box.

A publish gate checks affordability for every allowed selection, using a safe upper bound or an exact bounded search. An average profitable box is not sufficient. Each checkout also reserves real stock, campaign capacity and funding atomically. Shipment, collection and settlement responsibilities are explicit before the campaign is sellable. See [campaigns](08-CAMPAIGNS-AND-LIWA-BOX.md).

## 7. Quality requirements that cross every feature

Arabic and English navigation, RTL layout, keyboard operation, visible focus, accessible labels, readable contrast, reduced-motion behavior and clear failure states are part of the implementation baseline. Merchant content may remain in its original language with a clear fallback; fabricated translations must not be silently published.

Offline mode can retain an approved subset of public pages and saved route information. It cannot claim an old price is current, confirm a payment, mint a stamp, reserve inventory or redeem a reward. Map tile caching depends on the chosen provider's actual terms and supported capability. The application must show reconnect instructions instead of a false financial success.

The optional AI merchant assistant creates drafts only. The owner approves factual product details, translations, prices and marketing claims before publication. The core experience works without AI availability.

## 8. Explicit exclusions and unresolved details

- Personal Impact Score, donation framing and a customer-facing spending leaderboard are rejected.
- Automatic newsletter enrollment from reviews, follows or account creation is rejected by this baseline.
- A real-money wallet, cash-out, customer-to-customer transfer and live pooled settlements are not enabled by a sandbox demonstration.
- Merchant commission, subscription pricing, delivery operator, payment provider, merchant eligibility and final brand remain named decisions in [the decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md).
- The user requested complete documentation and team tasks, not application code in this ZIP. Documentation files describe the intended repository; they do not claim it has been implemented.
