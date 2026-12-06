# 01 — Product vision

**Working product name:** Liwa Community Platform  
**Specification date:** 5 December 2026, UAE time  
**Product owners:** Agegnew, Nati and Simeion  
**Status:** implementation specification; no feature is represented as already built.

## 1. The promise

Help a visitor discover a good local business today and have a reason to return to it tomorrow. The platform connects the visit, the purchase, the digital passport and the continuing relationship with the merchant. Its value to the local community must continue after the festival ends.

The starting place is **Liwa, Al Dhafra, Abu Dhabi**. The starting beneficiary group is **local family businesses and small producers selling goods and experiences to visitors**. The problem hypothesis is that festival demand is temporary and many merchants lack an easy way to remain discoverable, retain customer relationships and accept repeat business once visitors leave. This is the team's chosen problem, not a research result already established by interviews.

The user supplied the Tatweer Hackathon Track 2 brief, with finals on 25–27 December 2026 at Wedding Hall, Mezaira'a, Liwa. The brief asks teams to show who in Al Dhafra gains, what they gain and proof that the solution works. Dates, venue and prize information originate from that supplied brief; they are not independently verified in this package. See [sources and assumptions](26-SOURCES-AND-ASSUMPTIONS.md).

## 2. What has been agreed

**USER-CONFIRMED** means the user explicitly requested or positively accepted the idea. **DESIGN-BASELINE** means a concrete implementation choice proposed here to make the product buildable. **OPEN-LIVE** means an external commercial, operational or provider decision remains necessary before the corresponding live service can operate. These labels prevent a design suggestion from becoming an invented user instruction.

The agreed experience has three connected stages:

| Stage | Customer value | Merchant value | Principal features |
| --- | --- | --- | --- |
| Before a visit | Find places, products and experiences worth visiting | Be visible before the customer arrives | Map, storefronts, videos, events, Smart Explorer Route |
| During a visit | Explore, pay easily, collect stamps and discover worthwhile rewards | Turn discovery into actual sales and a voluntary continuing relationship | Live Liwa, AirPay checkout, digital receipt, passport, review and follow |
| After a visit | Buy familiar products again and discover reasons to return | Repeat orders, new campaigns and retained customers | Online reordering, persistent passport, merchant offers, Liwa Box, Return to Liwa |

The passport is the central continuity mechanism. It records a customer's real experiences and eligible purchases across time. Merchants decide what rewards they will fund. A passport does not promise free goods forever, and its stamps are not a cash balance.

## 3. Participants and their needs

| Participant | Main job to be done | Product must make easy |
| --- | --- | --- |
| Visitor planning a trip | Decide where to go within time and budget | Browse without registration, compare places, build a realistic route |
| Visitor at a stall | Buy and keep a connection to the seller | Check the amount, choose payment, receive receipt and eligible stamp |
| Customer back home | Find the same merchant and reorder | Persistent shop history, availability, clear delivery or pickup terms |
| Small producer or family business | Sell without running a complex software operation | Passwordless onboarding, catalog, lightweight POS, offers and order management |
| Merchant employee | Serve a customer accurately | Limited branch access, clear checkout status, no unnecessary financial permissions |
| Community administrator | Coordinate businesses and maintain trust | Verification, moderation, voluntary campaigns and internal aggregate reporting |
| Team | Build and demonstrate a credible product | Clear contracts, a working transaction flow, measurable validation and controlled scope |

## 4. Product principles

1. **A merchant controls their business.** The merchant owns product choices, prices, offer eligibility, quantities, reward commitments and participation in community campaigns. Administrative authority does not include imposing a discount.
2. **Discovery is open.** A guest can explore the public experience. Login is requested when needed to save a passport, follow, review or perform another account-specific action.
3. **A scan is an invitation to review a checkout.** It is never, by itself, permission to charge a customer or issue a purchase stamp.
4. **Recorded evidence has a clear meaning.** A merchant-confirmed cash sale and a provider-verified payment are different assurances. The platform records that distinction.
5. **Rewards have a named funder.** A visible reward must have valid terms and available capacity. The platform cannot promise that another business will absorb its cost.
6. **Contact is a choice.** Creating an account, following a shop or reviewing a purchase does not subscribe the customer to marketing.
7. **The experience should feel worthwhile.** Customers come back because of the products, hospitality, convenience and rewards. The user explicitly rejected a customer-facing Personal Impact Score and charity-like presentation.
8. **Financial history remains explainable.** Refunds and corrections create traceable changes; they do not erase inconvenient transactions.

## 5. Scope and sequencing

The complete vision is recorded in [features](02-FEATURES.md). Implementation is staged without deleting later requirements:

- **P0 — Demonstrate the core:** verified merchant, catalog and location; customer discovery; Sell → QR → explicit payment → receipt → eligible passport stamp → review. Include cash and external-terminal recording plus a payment-provider sandbox.
- **P1 — Complete the visit and return loop:** routes, Live Liwa, videos, offers, challenges, rewards, online orders, follows, consented notifications and Return to Liwa.
- **P2 — Coordinate the community:** selectable multi-merchant boxes, controlled campaign funding, fulfillment and settlement simulation, advanced wallet simulation, richer internal reporting and optional merchant drafting assistance.

These are delivery priorities, not feature deletion. If time requires a smaller finals demo, [the implementation plan](18-IMPLEMENTATION-PLAN.md) identifies the cutline and the demo must clearly distinguish implemented features from plans.

## 6. Boundaries

The platform is initially a web application with a customer PWA, business portal and admin portal. It is not initially a nationwide marketplace, delivery fleet, banking product or universal business management suite. Region-aware data supports future expansion, but the first operating community remains Al Dhafra.

AirPay is a working feature name. A production payment partner, actual wallet capability, merchant eligibility, tax configuration, settlement obligations, reward funding and box fulfillment arrangements are **OPEN-LIVE** decisions. Prototype adapters can demonstrate these flows with clear sandbox labeling. No signed merchant, sponsor, courier or provider agreement is assumed.

No team name from the earlier brainstorming is treated as final. The user liked several candidates but did not conclusively select one.

## 7. What success means

The team should collect evidence in progressively stronger layers:

| Question | Evidence to seek | What must not be claimed |
| --- | --- | --- |
| Is the problem real? | Merchant interviews, present sales/retention practices, actual difficulties | That an untested hypothesis is established fact |
| Can merchants use it? | Observed onboarding and checkout attempts with completion time and errors | That a polished mockup proves usability |
| Does it create discovery? | Opt-in pilot route visits and eligible verified visits | That every map view is a new customer |
| Does the relationship continue? | Actual repeat orders or clearly labeled expressions of interest | That newsletter signups equal revenue |
| Does the money work? | Reconciled paid/refunded totals, campaign cost bounds, documented merchant terms | That simulated transactions are real economic impact |

Targets such as interviewing 5–10 merchants are proposed validation activities, not completed results. Keep operational merchant/community analytics internal; do not reintroduce the rejected customer spending score.

## 8. Ownership and next reading

Nati owns UI/UX and most frontend screens. Simeion owns the frontend logic (API client, session, permissions, transaction state) and the box-economics, settlement and reporting backend modules. Agegnew owns the rest of the backend, data, integrations, security enforcement and infrastructure. All three agree on API contracts and review the full purchase journey. The repository has separate `frontend/`, `backend/` and `infrastructure/` folders, with shared infrastructure separated from feature code. Every document, including the README, lives under `docs/`.

Read [features](02-FEATURES.md), [business rules](04-BUSINESS-RULES.md) and [team responsibilities](17-TEAM-RESPONSIBILITIES.md) before implementation planning.
