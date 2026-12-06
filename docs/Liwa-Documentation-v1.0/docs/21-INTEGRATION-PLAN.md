# 21 — Frontend/backend integration plan

**Status:** DESIGN-BASELINE. **Owners:** Nati + Simeion + Agegnew ([team responsibilities §10](17-TEAM-RESPONSIBILITIES.md)). All INT tasks are TODO on 6 December 2026.

Integration means a visitor can finish a truthful journey using the real application API. A frontend mock and a backend endpoint reviewed separately are useful progress, but do not satisfy an integration gate. The shared contract is [the API specification](12-API-SPECIFICATION.md), including `api/openapi.yaml`, state names, permissions, money fields and errors.

## 1. Contract handoff

For each feature Agegnew provides endpoint/schema changes, actor/scope, expected statuses, examples, idempotency/version requirements and a seeded case. Nati and Simeion review whether the contract supports loading, success, empty, denied, pending, conflict and retry states. Resolve mismatches before each person builds a different interpretation.

Generate the shared API client/types from the canonical OpenAPI file. Mock handlers use the same schemas and fixtures; a hand-written second DTO definition must not silently become another source of truth. A generated-client diff is reviewed with the contract change. Backend data structures are not exposed directly as public API responses.

Rules that must stay aligned:

- API money is integer fils, with `Minor` field names; UI formats AED without floating-point recalculation of authoritative totals.
- UTC instants are serialized consistently; business hours and day caps use the supplied timezone.
- A prepared online/box purchase returns `OrderIntent { checkout, quoteId }`. It is not a CONFIRMED order. Orders are created after successful payment.
- A client redirect or WebSocket event is a cue to fetch/update authoritative state, not independent proof of capture.
- A refund does not rewrite historical checkout `PAID`; the payment/refund and order fulfillment fields describe separate facts.
- A guest, authenticated customer, merchant and region admin see different projections of the same resource.

## 2. Integration tasks

### INT-001 — Freeze the first contract and start both workspaces

| Field | Value |
|---|---|
| Owners | Agegnew: API/schema; Simeion: generated client/mocks; Nati: workspace and screen needs |
| Depends on | FE-001–007; BE-001–004 |
| Status | TODO |
| Deliverable | Reproducible local setup, shared API types, fixtures and login/permission behavior |

**Acceptance:** both workspaces build against the same contract; one customer and one merchant can authenticate; public browsing stays open; denied actions have defined UI states; no auth token is written to local storage. At least one intentional invalid API payload is rejected in the backend and represented correctly in the client.

**Evidence:** setup instructions tested from clean state, generated-client check and permission fixture walkthrough. If an unimplemented endpoint is mocked, the demo environment and progress record say so.

### INT-002 — Integrate onboarding, catalog and discovery

| Field | Value |
|---|---|
| Owners | Nati: business/admin/customer screens; Simeion: sign-in, business context and permission gating; Agegnew: business/catalog/discovery APIs |
| Depends on | INT-001; FE-008–013, FE-033; BE-005–009, BE-035 |
| Status | TODO |
| Deliverable | Draft → admin review → verified merchant → public map/storefront |

**Acceptance:** a pending business can edit its draft but is not public; approval exposes valid products/location/hours; a visitor sees consistent map and list details; expired temporary stalls disappear; owner edits cannot access another business. Empty and failed media processing states do not prevent manual catalog entry.

**Evidence:** T-001, T-004, T-033, T-043 and T-047 where applicable; one full cross-app walkthrough. Verify that UI-hidden draft data is also absent from public API responses.

### INT-003 — Connect Sell, QR, payment, receipt and passport

| Field | Value |
|---|---|
| Owners | Agegnew: transactional path; Nati: counter, QR monitor and passport; Simeion: customer claim, payment outcome and receipt |
| Depends on | INT-002; FE-014–019, FE-022; BE-010–016, BE-019; applicable BE-038 checks |
| Status | TODO |
| Deliverable | One sale across separate merchant and visitor devices |

**Acceptance:** merchant selects real seeded stock; visitor scans and explicitly confirms method; staff records cash or provider sandbox confirms electronically; receipt appears; exactly one eligible stamp follows completion; review becomes available. The merchant sees payment truth without needing the visitor to show an untrusted success screenshot.

Repeat the confirmation and webhook, close/reopen the customer tab, scan an expired QR, try a second claimant, then retry a lost response with the same idempotency key. None of these creates a second payment, order, stock movement or stamp. A pending electronic payment blocks cash collection. Guest payment then safe receipt attachment must also work.

**Evidence:** T-006–023 as applicable, including actual database state and outbox processing. A simulator is acceptable for this milestone if labeled and isolated. It cannot be described as a live integrated wallet.

### INT-004 — Integrate refunds and merchant-funded rewards

| Field | Value |
|---|---|
| Owners | Agegnew: eligibility/compensation; Simeion: refund and reward states; Nati: challenge progress and reversal display |
| Depends on | INT-003; FE-020–023; BE-017–020, BE-022 |
| Status | TODO |
| Deliverable | Correct purchase reversals and one controlled reward lifecycle |

**P0 subset:** the refund/review/receipt/stamp reversal part is required before the first core release, even if advanced rewards are still P1. Do not postpone refund correctness until the entire reward engine is done.

**Full acceptance:** partial refund keeps a stamp when original qualification remains; full disqualification reverses the stamp and unspent dependent grant; truthful reviews remain. A funded reward reserves and redeems once; staff retry cannot spend it again. When a previously redeemed reward loses eligibility, show an operator case rather than charging the customer or hiding history.

**Evidence:** T-024–029 and T-048; show both customer history and merchant/admin audit view. Test provider refund pending/failure separately from successful refund.

### INT-005 — Integrate discovery and the after-visit relationship

| Field | Value |
|---|---|
| Owners | Nati: discovery, route, feed, events and visit screens; Simeion: online order, tracking, follows, consent and notifications; Agegnew: route/feed/order/consent services |
| Depends on | INT-003 and P0 part of INT-004; FE-024–032, FE-040, FE-045; BE-021–028 |
| Status | TODO |
| Deliverable | Explore in Liwa, then return online without pretending to be physically there |

**Acceptance:** route honors interests/time/opening assumptions and falls back gracefully; Live Liwa expires stale activity; visitor can follow without subscribing; explicit newsletter opt-in/withdrawal works; returning online customer can prepare a single-merchant purchase, pay in sandbox, receive fulfillment completion and another valid purchase stamp. The online stamp is not a physical visit stamp.

Consent withdrawal suppresses an already-queued marketing message. Offline storefront/list information is marked stale; financial actions cannot declare success offline. Invitations and branch permissions are exercised with a real restricted staff session, not only owner fixtures.

**Evidence:** T-023, T-030–036 and T-044–045. Record the provider assumptions for shipping, maps and notifications. If delivery is simulated, say so on the demo flow and in evidence.

### INT-006 — Integrate community campaign and selectable box

| Field | Value |
|---|---|
| Owners | Agegnew: campaign terms, box checkout/child orders and wallet; Simeion: box economics, settlements, reports and the customer box/settlement/analytics/wallet screens; Nati: admin campaign builder and merchant acceptance |
| Depends on | INT-004/005; FE-034–039; BE-029–034 |
| Status | TODO |
| Deliverable | Consent-based, financially bounded multi-merchant campaign demonstration |

**Acceptance:** admin proposes terms; invited merchants explicitly accept eligible items/quantities and their payouts; campaign cannot publish before feasibility and consent checks pass. Customer selects only permitted combinations; quote identifies shipping/pickup, final amount and terms; checkout preparation reserves stock/funding; payment creates merchant child orders; completion and refund history reconcile to the campaign statement.

Choose a deliberately expensive forbidden combination and a last-stock concurrent purchase to show the controls. One customer's box must not expose another buyer's details or all merchants' private finances. Wallet/payout/fulfillment simulations remain labeled and cannot call live transfer APIs.

**Evidence:** T-037–042 and settlement reconciliation. If any financial rule is unimplemented, the box can remain a clearly labeled design prototype but INT-006 stays TODO/BLOCKED rather than DONE.

### INT-007 — Rehearse, restore and freeze a demonstrable release

| Field | Value |
|---|---|
| Owners | All three; Agegnew owns deployment and data recovery; Simeion owns the cross-app journey suite |
| Depends on | Applicable integrated milestones; FE-041–043; BE-036–039 |
| Status | TODO |
| Deliverable | A repeatable release, evidence bundle and honest demo script |

**Acceptance:** clean seed/reset works; two-device core path passes twice; EN/AR and accessibility checks pass; backup restore and restart recovery work; production rejects demo adapters; live service assumptions are documented; recorded fallback is labeled as recorded. Freeze optional changes and retain a known-good release.

**Evidence:** applicable P0 tests plus implemented P1/P2 tests, date/environment/commit, limitations and real-vs-synthetic metrics. Missing P2 features do not block a P0/P1 demonstration if clearly absent; unresolved P0 payment, permission or stock defects do.

## 3. Change and merge protocol

Each pull request states task ID, user behavior changed, API/schema impact, required migrations, tests and known limitation. Breaking contract changes require both owners to update the shared client/mocks together. Do not merge incompatible backend and frontend releases separately without an explicit compatibility window.

When a conflict occurs, first identify the source of truth: product behavior comes from the feature/rule documents; data shape from OpenAPI; stored invariants from database design; exact task state from progress. Fix the owning document and affected artifacts. Do not work around the conflict with an undocumented frontend constant or duplicate backend DTO.

## 4. Integration evidence template

```text
Milestone / task:
Commit or PR:
Environment and data mode:
People and devices used:
Applicable test IDs:
Observed result:
Known limitation / simulated dependency:
Evidence path or recording:
Next required action:
```

Store only sanitized evidence. Screenshots and videos must not reveal live OTPs, customer addresses, payment credentials or reusable QR/receipt secrets.
