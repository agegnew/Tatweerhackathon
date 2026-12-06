# 18 — Implementation roadmap and delivery boundaries

**Status:** DESIGN-BASELINE. **Planning date:** 5 December 2026, UAE time. **Owners:** Agegnew, Nati and Simeion (from 6 December 2026). On 6 December the M0–M3 backend is implemented; see [progress](22-PROGRESS.md).

The full vision is documented. Building every part before the finals is a different question. Two people can deliver a convincing, connected core; trying to launch a map, social feed, POS, wallet, logistics network and marketplace at production depth in one sprint is not a credible commitment. Priorities below preserve the full product while making the first delivery reviewable.

The finals dates, 25–27 December 2026, come from the user's event brief. The suggested work window ends 24 December and is an estimate, not an organizer requirement or guaranteed schedule.

## 1. Delivery definitions

| Level | Meaning | Included promise |
|---|---|---|
| P0 — Core proof | First integrated release | Approved merchant → products/map → Sell/QR → confirmed cash or sandbox provider payment → receipt → passport → review; permissions and refund handling |
| P1 — Full visitor relationship | Next integrated release | Challenges/rewards, routes, Live Liwa, videos, offers, online reordering, consented follow-up and Return to Liwa |
| P2 — Coordinated community commerce | Later release or controlled advanced demo | Admin campaigns, merchant opt-in, selectable box, funding/stock checks, child fulfillment and settlement simulation; demo wallet and optional AI drafting |
| OPEN-LIVE | Operational enablement | Approved real payment/wallet arrangements, merchant eligibility, fees/tax/returns, delivery, funding and retention |

P2 does not mean “unimportant” or “removed.” It means dependencies and real-world obligations are heavier. Its complete rules and task list remain in the package. A simulated wallet is not a production money system, and a box animation is not fulfilled logistics.

## 2. First working slice

The first milestone should be one synthetic merchant selling one stocked product to one visitor across two browser contexts. The visitor scans, sees the exact item and price, confirms the method, receives a recorded sale, gets one stamp and can leave one review. The team then retries the request and proves there is no duplicate effect.

Build that path before polishing dozens of empty dashboards. It validates the shared API, state machine, inventory, ownership and payment-to-passport link. Next add the refund path and a second merchant to prove isolation.

## 3. Dependency order

| Milestone | Nati's main work | Simeion's main work | Agegnew's main work | Completion gate |
|---|---|---|---|---|
| M0 Contract and workspace | FE-001–003, FE-005: workspace, design foundations, shells | FE-004, FE-006–007: typed API/mocks, session, permissions | BE-001–004: runtime, schema, auth, scoped access (implemented) | INT-001; same fixtures/contracts and permissions |
| M1 Merchant and discovery | FE-008–013, FE-033: onboarding, catalog, storefront, map, verification UI | Permission gating for these screens | BE-005–009, BE-035 (implemented) | INT-002; approved merchant public, draft private |
| M2 Counter sale and passport | FE-014–015, FE-018–019, FE-022 | FE-016–017, FE-023 | BE-010–016, BE-019–020 (implemented) | INT-003/004 core; sale, receipt, stamp, refund, review |
| M3 Retained relationship | FE-020, FE-024, FE-026–027, FE-032 | FE-021, FE-025, FE-028–031, FE-040, FE-045 | BE-017–018, BE-021–028 (implemented) | INT-004/005; reward plus after-visit purchase flow |
| M4 Community commerce | FE-034–035 | BE-030, BE-032, BE-034; FE-036–039 | BE-029, BE-031, BE-033 | INT-006; accepted and bounded campaign/box, simulation labels |
| M5 Rehearsal and evidence | FE-041, FE-043 | FE-042 | BE-036–039 | INT-007; safe repeatable demo and honest evidence |
| M6 Optional assistance | FE-044 | — | BE-040 | Draft-only assistant after core gates; no automatic publishing |

Security, accessibility, fixture creation and deployment are continuous tasks, even when their final gate appears at M5. Do not wait until the last day to deploy the first core loop. Backend outbox/reliability work BE-014 precedes relying on background stamp/notification effects.

## 4. Capacity before the deadline

For a 19-day development window, the following illustrates raw capacity for the original two people. Simeion joined on 6 December; add his actual availability to these figures. The team must replace assumed hours with actual availability before committing dates.

| Average availability per person | Two-person raw hours | Approximate feature time after a 25% integration/review buffer |
|---|---:|---:|
| 3 hours/day | 114 | 85 |
| 5 hours/day | 190 | 142 |
| 8 hours/day | 304 | 228 |

These are arithmetic planning scenarios, not productivity predictions. Agegnew's backend workload contains most of the transaction complexity; spare frontend hours do not automatically clear backend dependencies. Coding assistance can accelerate scaffolding but does not remove the need to validate money, stock and permissions.

At low availability, commit to P0 and one convincing after-visit path. At medium availability, add the most valuable P1 journeys. Only add a functioning P2 box demonstration after the P0/P1 gates remain green. Keep design/prototype previews labeled when their backend is not implemented.

## 5. Suggested calendar

| UAE dates | Intended result | Cutline if behind |
|---|---|---|
| Dec 5 | Review docs, choose actual capacity, confirm API and defaults | Resolve only choices that block scaffold; keep live integrations disabled |
| Dec 6–9 | M0/M1 foundations and seeded public merchant | Simple catalog, one branch, list fallback; defer elaborate video processing UI |
| Dec 10–14 | M2 real application loop in sandbox | One payment simulator plus recorded cash; no custom real wallet |
| Dec 15–18 | Priority M3: online return purchase, passport continuation, merchant reward and consent | Route/feed polish can follow; keep after-visit value visible |
| Dec 19–21 | Remaining M3; M4 only if core stable | Show box rules/prototype honestly rather than pretending simulated fulfillment is live |
| Dec 22–23 | M5: tests, language/accessibility, seller feedback, failure rehearsal | Freeze optional features; repair material defects |
| Dec 24 | Release freeze, evidence and demo rehearsal | No new payment/schema redesign unless required to fix a blocker |
| Dec 25–27 | Finals/presentation window from brief | Demonstrate only verified implemented flows |

## 6. Parallel working agreement

Agegnew publishes the endpoint contract, state transitions and fixture examples before implementing a feature. Nati and Simeion build against the same generated client and mocks. All agree on errors as well as success responses. A change to an enum, required field, permission or money calculation is a contract change; update the API, fixtures and affected tasks in the same review.

Use small vertical branches or pull requests with task IDs. Follow the path-ownership and shared-file rules in [team responsibilities §11](17-TEAM-RESPONSIBILITIES.md); avoid two people editing the same shared package without coordination. Nati owns reusable visual components. Simeion owns the generated client, mocks and frontend state rules. Agegnew owns authoritative API contracts, domain logic and database migrations, except the migrations for Simeion’s modules. Frontend state may render an optimistic draft but cannot declare a final paid/redeemed/stamped state before the backend confirms it.

At each integration checkpoint, stop adding unrelated work until the critical broken connection is fixed. “Frontend done” and “backend done” do not mean the user journey is done.

## 7. Definition of ready and done

**Ready:** feature requirements, owner, API shape, permission, error states, fixtures and dependency tasks are identified; any OPEN-LIVE dependency has a safe disabled/sandbox path.

**Done:** code implements the agreed scope; applicable tests pass; integrated states are usable in EN/AR; no secrets/demo-only behavior leak into production configuration; docs and progress are updated; reviewer can reproduce the result. For a provider or logistics dependency, completion must name whether it is simulated, sandbox-verified or live-approved.

The task is not done if it only has a polished screen, an unconnected endpoint, a fabricated success response, or a branch that cannot be reproduced from the recorded setup.

## 8. Blockers and scope decisions

Record blockers in [progress](22-PROGRESS.md) with owner, affected task, required evidence and next action. Do not invent provider credentials, merchant licenses, sponsor funding or delivery agreements to keep the plan looking green. Refer operational decisions to [the decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md).

Allowed simplifications: a curated route algorithm rather than generative AI; a merchant-confirmed physical card payment rather than invented terminal integration; one-business online cart before general cross-shop shopping; a single seeded region with a region-aware schema; static draft assistant disabled until later. These retain the agreed behavior where it matters.

Disallowed shortcuts: rewarding QR scans as purchases, trusting client totals, implicit newsletter subscription, arbitrary admin repricing, deleting negative reviews, spending unfunded rewards, unrestricted box combinations or representing simulated balances as money.

## 9. Handover after the hackathon

Carry unfinished P1/P2 tasks forward with their IDs. Preserve feedback and implementation evidence. Decide which merchants will pilot, resolve applicable OPEN-LIVE items, test the selected provider and fulfillment model, then expand the release deliberately. A successful demo opens the next stage; it does not replace operating agreements or prove year-round customer retention before time has passed.
