# 15 — Testing and acceptance strategy

**Status:** DESIGN-BASELINE; no implementation tests have run. **Owners:** Agegnew for backend/security, Nati for frontend UI/accessibility, Simeion for frontend logic and cross-app journeys (and his backend modules), all three for integration.

Test the promises that can break: one charge, correct stock, one eligible stamp, controlled rewards, merchant independence and a usable bilingual journey. Do not spend the deadline writing tests that merely repeat a function's implementation or assert that a static label exists.

## 1. Test layers and environments

| Layer | Scope | Tooling baseline | Owner |
|---|---|---|---|
| Domain tests | Money allocation, eligibility, transitions, campaign feasibility | Backend test runner chosen with Nest bootstrap | Agegnew |
| Database integration | Transactions, constraints, locks, scoped queries, outbox | Real disposable PostgreSQL with PostGIS | Agegnew |
| API/contract tests | Authorization, status codes, request/response schemas | OpenAPI validation and HTTP integration runner | Agegnew; Nati consumes |
| UI behavior | Forms, disabled states, recovery, RTL layout logic | Frontend test runner + DOM tooling | Nati; Simeion for state and permission logic |
| Browser journey | Merchant and visitor flows across actual APIs | Playwright baseline | Both |
| Provider sandbox | Payment success, failure, duplicate/late webhook, refunds | Selected provider's test mode or explicit simulator | Agegnew |
| Operational rehearsal | Backup restore, deployment, restart recovery | Disposable staging environment | Agegnew |

Use seeded synthetic businesses/users. Include two separate businesses, two regions, a branch-scoped staff member, owner, manager, region admin, ordinary customer and guest. A test account's phone/email must not belong to an uninvolved person. Store no real card data. Keep test-only event injection behind an environment boundary and unavailable in production.

Contract fixtures live in the shared frontend testing package or approved fixtures folder and derive from [the API specification](12-API-SPECIFICATION.md). A mocked success screen proves UI behavior only; it does not prove a payment, booking, reward or delivery happened.

## 2. Risk-based acceptance catalogue

These IDs are stable references for tasks and review evidence. Additional cases can be added without renumbering earlier ones.

| ID | Scenario and action | Expected result | Priority |
|---|---|---|---|
| T-001 | Guest browses map, products, feed and events | No login wall; only published approved data returned | P0 |
| T-002 | Expired/used/wrong OTP and repeated resend | No session; bounded attempts; safe retry information | P0 |
| T-003 | Customer changes role/business identifiers in a request | No privilege escalation or ownership reassignment | P0 |
| T-004 | Business A user requests B's private order, stock or employee data | Denied without sensitive response leakage | P0 |
| T-005 | Removed staff reuses session and open WebSocket | Mutations denied; subscriptions/access revoked appropriately | P0 |
| T-006 | Merchant edits price while customer has an open checkout | Existing immutable snapshot preserved; new sale uses new version | P0 |
| T-007 | Client tampers with price/discount/tax/total, or prepares a zero-total commerce basket | Server recalculates/rejects; zero total returns `ZERO_TOTAL_USE_REDEMPTION`, with no payment/order/stamp created | P0 |
| T-008 | Two buyers race for the last available item | Exactly one valid reservation; no negative available stock | P0 |
| T-009 | Customer scans/reloads/shares checkout QR | Viewing does not charge; second payer cannot take over a claimed active sale | P0 |
| T-010 | QR expires before claim | New claim rejected with expiry state; merchant can create a fresh valid link | P0 |
| T-011 | Customer invokes manual cash-confirm endpoint | Forbidden; no payment, order completion or stamp | P0 |
| T-012 | Merchant confirms cash + handover twice | One payment fact, stock decrement, completed order, receipt and stamp entitlement | P0 |
| T-013 | Same idempotency key reused with different input | Conflict; original effect not changed | P0 |
| T-014 | Provider redirect says success without verified event | UI remains pending/reconciling; no paid record or stamp | P0 |
| T-015 | Signed success webhook delivered repeatedly/out of order | One durable settlement effect; no duplicate downstream effects | P0 |
| T-016 | Webhook signature invalid or amount/currency wrong | Reject/quarantine safely; no success entitlement | P0 |
| T-017 | Provider is pending and cashier tries cash | Conflict/blocked; reconciliation offered, no double collection | P0 |
| T-018 | Provider reports capture after terminal checkout expiry | Captured fact retained; exception/refund path; no stock oversell or silent loss | P0 |
| T-019 | API/worker crashes between payment commit and notification | Outbox resumes; event applied once; payment remains durable | P0 |
| T-020 | Guest claims order with order ID only or wrong secret | Denied; no account attachment or receipt leak | P0 |
| T-021 | Two authenticated accounts race to claim a guest receipt | Exactly one owner; loser receives conflict; no second stamp | P0 |
| T-022 | Completed order processed twice by passport consumer | One purchase stamp per eligible merchant order/program | P0 |
| T-023 | Online paid order is still preparing/shipped | Stamp shown pending; award only on defined completion evidence | P1 |
| T-024 | Refund fully removes eligible value | Confirmed refund reverses relevant stamp and unspent dependent entitlement | P0 |
| T-025 | Partial refund leaves threshold satisfied | Stamp remains; refund and recalculated value visible | P0 |
| T-026 | Concurrent refunds would exceed captured amount | Excess rejected; total successful refunds bounded | P0 |
| T-027 | A refunded purchase has a negative review | Review retained subject to ordinary moderation; refund label updated | P0 |
| T-028 | Two staff redeem the same reward simultaneously; repeat with a free PRODUCT/EXPERIENCE reward | One redemption; second gets conflict; free benefit uses redemption without a fictitious payment/order/purchase stamp | P1 |
| T-029 | Reward reservation times out/merchant cancels | Availability restored if still valid; expired grant not revived | P1 |
| T-030 | Visitor repeats visit claim across local-day boundary | Per-location/day rules use Asia/Dubai; visit never becomes purchase proof | P1 |
| T-031 | Offer expired, stock sold out, cap exhausted or stacking disallowed | Quote explains ineligibility; checkout cannot bypass it | P1 |
| T-032 | GPS denied or map/route service unavailable | Manual start/list alternative; route is not fabricated as verified travel time | P1 |
| T-033 | Selected route stop closes or temporary stall expires | Recompute/warn; user sees updated availability | P1 |
| T-034 | Merchant deletes/pauses a Live Liwa post or it expires | Removed from new discovery responses and relevant caches | P1 |
| T-035 | Follow/review/account creation occurs without newsletter opt-in | Marketing permission remains false | P1 |
| T-036 | Customer unsubscribes while a campaign message is queued | Send-time consent check suppresses message | P1 |
| T-037 | Admin attempts to include merchant product before accepted terms | Campaign cannot publish/use that item | P2 |
| T-038 | Allowed box combinations include one expensive basket | Feasibility gate catches worst case; average margin is insufficient | P2 |
| T-039 | Two box checkouts race on shared stock or sponsor budget | Atomic cap enforcement; no oversell or funding oversubscription | P2 |
| T-040 | Box refund allocation involves indivisible fils | Deterministic line allocations sum exactly to amount; no rounding drift | P2 |
| T-041 | Sandbox wallet attempts negative balance/double spend | Serialized ledger rejection; zero real-money effects | P2 |
| T-042 | Production starts with mock OTP/demo minting/payment simulator | Startup/release gate fails | P0 |
| T-043 | Uploaded malicious/disguised/oversized media | Rejected/quarantined; never public as an approved asset | P0 |
| T-044 | Customer opens checkout without network, then reconnects | Cannot claim success offline; fetches authoritative status before retry | P0 |
| T-045 | EN/AR, narrow phone, keyboard and screen-reader journey | Readable layout, accessible controls/errors and correct number/direction handling | P0 |
| T-046 | Backup restored into isolated environment | Critical rows and relations reconcile; application can load receipts/passports | P0 |
| T-047 | Admin from region A accesses region B's moderation or reports | Denied; no universal contact export | P0 |
| T-048 | Already-redeemed reward loses qualification after refund | Flagged case; no unconsented charge/debt or history deletion | P1 |

## 3. Exact-once business effects, not exactly-once delivery claims

The system assumes events and requests can arrive more than once. Tests should demonstrate idempotent effects using unique database keys, row locks and recorded processing state. Do not claim that a queue will deliver every message exactly once.

Run payment/stock tests against PostgreSQL, not an in-memory repository that cannot reproduce locking. Coordinate concurrent requests with a barrier rather than hoping two sequential calls collide. After each scenario, inspect the authoritative payment/order, inventory movement, stamp and outbox records. Assert the business invariant and final counts, not an internal call sequence.

For rollback tests, inject controlled failure after each durable boundary: before transaction commit, after commit but before queue delivery, after consumer effect but before acknowledgement, and during notification delivery. Reprocess and compare the final business state. Side effects outside the database require explicit retry/reconciliation; a database rollback cannot undo an already-captured external payment.

## 4. Money and campaign property tests

For discount/refund allocation, generate bounded random baskets and assert:

- Every monetary value is an integer number of fils within configured safe limits.
- No line discount exceeds its allowed eligible amount; no refund exceeds the remaining refundable amount.
- Allocated discounts/refunds sum exactly to the intended total using the documented deterministic rounding method.
- Merchant payout commitments are separate from customer price allocations.
- Zero-total commerce checkout is rejected with `ZERO_TOTAL_USE_REDEMPTION`; a free product or experience follows the dedicated reward-redemption flow instead of a fake zero-value capture.
- For small box catalogues, enumerate all allowed selections and compare them with the feasibility algorithm's result. For larger catalogues, verify a conservative bound cannot approve an unaffordable selection.
- Stock, campaign redemption caps and funding never go below their permitted floor after concurrent activity.

Tax fixtures use an explicit test policy and label it. They do not establish a live business's tax registration or applicable legal treatment.

## 5. Browser journeys that matter

The minimum release rehearsal uses two browser contexts or devices, one for cashier and one for visitor. Nati or Simeion drives the visitor flow while Agegnew observes server evidence; then swap. Cover:

1. Guest discovery → storefront → sign-in → merchant sale → QR → explicit payment selection → confirmed receipt → passport stamp → review.
2. Same flow as a guest who claims the receipt afterwards, including a failed unauthorized claim.
3. Pending provider checkout, disconnect/reconnect, duplicate callback and recovered final status.
4. Partial/full refund, corrected passport history and retained review.
5. After-visit return: saved merchant → online order → completion → additional eligible purchase stamp, without claiming the visitor is physically present.
6. Merchant-funded reward redemption and a blocked duplicate redemption.
7. Community campaign opt-in → valid selectable box → capped order → child fulfillment → simulated settlement, when P2 is implemented.

Test list fallback without map/GPS, camera-denied code entry, empty passport, no available rewards, out-of-stock cart, suspended seller and expired campaign. A loading skeleton must not remain indefinitely; every uncertain network state needs a retry or status-check path.

## 6. Performance and accessibility budgets

Initial acceptance targets are engineering budgets, not measured achievements: usable public storefront on a normal mid-range phone, bounded API pagination, responsive sale creation and no frozen QR screen during payment polling. During staging measurement, record device, network, dataset and concurrency; do not publish a single “fast” number without conditions.

Proposed backend targets for the first test profile are p95 below one second for ordinary reads and below two seconds for internal checkout mutations, excluding external provider response time. Start with a synthetic profile of 20 concurrent visitors and two cashiers, then raise only if the actual pilot expects more. Route/media jobs may be asynchronous and must expose progress/timeouts. These targets can be revised with evidence before live rollout.

Accessibility review covers keyboard order, labels, focus after errors/dialogs, visible focus, touch target usability, reduced motion, contrast, non-colour status indicators, Arabic text expansion and LTR amounts/phone numbers within RTL layouts. Test actual flows rather than relying on an automated scanner alone.

## 7. Completion evidence and stop rules

Each completed task links a commit/PR, relevant test IDs, execution command/environment, result and any remaining limitation. No screenshots of a mocked success state can substitute for backend evidence where money or entitlement is involved. Failed required tests keep the task blocked.

P0 can ship to a controlled sandbox demonstration when all applicable P0 cases pass and production-mode refusal is verified. P1/P2 features stay hidden or visibly unavailable until their own flows pass. Fix regressions and material gaps; do not expand the test suite endlessly once the defined gate is satisfied. Full vision documentation is complete independently of the amount of implementation completed.
