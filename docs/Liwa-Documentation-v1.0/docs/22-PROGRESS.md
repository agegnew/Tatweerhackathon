# 22 — Progress, blockers and decision log

**Snapshot date:** 5 December 2026, Asia/Dubai. **Purpose:** implementation handover. **Initial state:** documentation drafted; application implementation has not been completed or tested by this documentation task.

## 1. Status vocabulary

| Status | Meaning |
|---|---|
| TODO | Agreed task has not started |
| IN_PROGRESS | Owner is actively implementing; list branch/commit and next action |
| BLOCKED | A named dependency prevents progress; record owner and unblocking evidence |
| IN_REVIEW | Implementation is available with acceptance evidence |
| DONE | Definition of done satisfied, integrated where required, evidence linked |
| DEFERRED | Explicitly kept in the full vision but outside the current release; record reason/target |

Update this file and the detailed task card together. Never mark a UI-backed financial feature DONE because a mock looks complete. Implementation mode is a separate field: `simulator`, `provider sandbox`, `real approved pilot` or `production`, as applicable.

## 2. Initial dashboard

| Workstream | Owner | Total tasks | Done | Initial status |
|---|---|---:|---:|---|
| Frontend / UI / UX | Nati | 45 | 0 | TODO |
| Backend / database / infrastructure | Agegnew | 40 | 0 | TODO |
| Shared integration gates | Both | 7 | 0 | TODO |
| Total | Team | 92 | 0 | TODO |

These counts describe the implementation backlog, not real customers, revenue or measured product progress. No live provider, merchant partnership, delivery agreement or pilot result is implied. The documentation package and reference schemas/contracts are starting specifications, not deployed software.

## 3. Frontend tracker

Detailed acceptance criteria are in [Nati's task list](19-FRONTEND-TASKS.md).

| ID | Task | Owner | Status | Evidence / blocker |
|---|---|---|---|---|
| FE-001 | Create the frontend workspace | Nati | TODO | Not started |
| FE-002 | Create the shared design system | Nati | TODO | Not started |
| FE-003 | Establish English, Arabic and RTL | Nati | TODO | Not started |
| FE-004 | Generate API client and realistic mocks | Nati | TODO | Not started |
| FE-005 | Build application shells and public browsing | Nati | TODO | Not started |
| FE-006 | Implement passwordless authentication and sessions | Nati | TODO | Not started |
| FE-007 | Implement business context and permission-aware navigation | Nati | TODO | Not started |
| FE-008 | Build merchant onboarding and review status | Nati | TODO | Not started |
| FE-009 | Build profile and branch/stall management | Nati | TODO | Not started |
| FE-010 | Build catalog and inventory management | Nati | TODO | Not started |
| FE-011 | Build media upload and publishing UI | Nati | TODO | Not started |
| FE-012 | Build map and list discovery | Nati | TODO | Not started |
| FE-013 | Build public storefront and product detail | Nati | TODO | Not started |
| FE-014 | Build merchant Sell composer | Nati | TODO | Not started |
| FE-015 | Build checkout QR presentation and monitor | Nati | TODO | Not started |
| FE-016 | Build customer QR claim and payment choice | Nati | TODO | Not started |
| FE-017 | Build payment outcome, receipt and guest claim | Nati | TODO | Not started |
| FE-018 | Build merchant order handling and handover | Nati | TODO | Not started |
| FE-019 | Build persistent passport collection | Nati | TODO | Not started |
| FE-020 | Build challenge discovery and progress | Nati | TODO | Not started |
| FE-021 | Build reward reservation and redemption | Nati | TODO | Not started |
| FE-022 | Build verified purchase reviews and merchant response | Nati | TODO | Not started |
| FE-023 | Build cancellation, refund and reversal experiences | Nati | TODO | Not started |
| FE-024 | Build visit and experience stamp collection | Nati | TODO | Not started |
| FE-025 | Build merchant offers and reward configuration | Nati | TODO | Not started |
| FE-026 | Build Smart Explorer Route | Nati | TODO | Not started |
| FE-027 | Build Live Liwa and video discovery | Nati | TODO | Not started |
| FE-028 | Build single-merchant online cart and checkout | Nati | TODO | Not started |
| FE-029 | Build order history and delivery/pickup tracking | Nati | TODO | Not started |
| FE-030 | Build follows and granular communication consent | Nati | TODO | Not started |
| FE-031 | Build notifications and merchant newsletter UI | Nati | TODO | Not started |
| FE-032 | Build Return to Liwa event discovery | Nati | TODO | Not started |
| FE-033 | Build region-scoped admin verification and moderation | Nati | TODO | Not started |
| FE-034 | Build community campaign administration | Nati | TODO | Not started |
| FE-035 | Build merchant campaign acceptance | Nati | TODO | Not started |
| FE-036 | Build selectable Liwa Box | Nati | TODO | Not started |
| FE-037 | Build box fulfillment and settlement views | Nati | TODO | Not started |
| FE-038 | Build sandbox wallet experience | Nati | TODO | Not started |
| FE-039 | Build merchant and community analytics | Nati | TODO | Not started |
| FE-040 | Complete PWA and offline recovery | Nati | TODO | Not started |
| FE-041 | Verify accessibility, responsiveness and performance | Nati | TODO | Not started |
| FE-042 | Implement cross-app contract and journey tests | Nati | TODO | Not started |
| FE-043 | Prepare demo interface data and walkthrough | Nati | TODO | Not started |
| FE-044 | Build optional AI listing/translation draft UI | Nati | TODO | Not started |
| FE-045 | Build team invitations and granular permissions | Nati | TODO | Not started |

## 4. Backend tracker

Detailed acceptance criteria are in [Agegnew's task list](20-BACKEND-TASKS.md).

| ID | Task | Owner | Status | Evidence / blocker |
|---|---|---|---|---|
| BE-001 | Bootstrap the backend workspace and configuration | Agegnew | TODO | Not started |
| BE-002 | Implement the database migration foundation | Agegnew | TODO | Not started |
| BE-003 | Implement OTP authentication and server sessions | Agegnew | TODO | Not started |
| BE-004 | Enforce business, branch and region permissions | Agegnew | TODO | Not started |
| BE-005 | Implement merchant onboarding and branch lifecycle | Agegnew | TODO | Not started |
| BE-006 | Build product, variant and price APIs | Agegnew | TODO | Not started |
| BE-007 | Implement inventory, holds and movements | Agegnew | TODO | Not started |
| BE-008 | Implement safe media upload and publication | Agegnew | TODO | Not started |
| BE-009 | Implement public map and discovery queries | Agegnew | TODO | Not started |
| BE-010 | Build authoritative checkout composition and quoting | Agegnew | TODO | Not started |
| BE-011 | Implement QR links, payer binding and receipt claims | Agegnew | TODO | Not started |
| BE-012 | Record manual cash and external-terminal sales | Agegnew | TODO | Not started |
| BE-013 | Integrate the payment adapter and provider sandbox | Agegnew | TODO | Not started |
| BE-014 | Implement transactional outbox and event consumers | Agegnew | TODO | Not started |
| BE-015 | Implement order finalization, fulfillment and receipts | Agegnew | TODO | Not started |
| BE-016 | Implement the persistent passport and purchase stamps | Agegnew | TODO | Not started |
| BE-017 | Implement versioned challenges and eligibility | Agegnew | TODO | Not started |
| BE-018 | Implement funded rewards and atomic redemption | Agegnew | TODO | Not started |
| BE-019 | Implement transaction-linked reviews and seller replies | Agegnew | TODO | Not started |
| BE-020 | Implement cancellations, refunds and compensation | Agegnew | TODO | Not started |
| BE-021 | Implement visit and experience verification | Agegnew | TODO | Not started |
| BE-022 | Implement merchant offers and pricing eligibility | Agegnew | TODO | Not started |
| BE-023 | Build Smart Explorer Route planning | Agegnew | TODO | Not started |
| BE-024 | Implement Live Liwa, posts and video discovery | Agegnew | TODO | Not started |
| BE-025 | Implement after-visit single-merchant ordering | Agegnew | TODO | Not started |
| BE-026 | Implement follows and separate communication consent | Agegnew | TODO | Not started |
| BE-027 | Implement transactional and consented notifications | Agegnew | TODO | Not started |
| BE-028 | Implement Return to Liwa events and future offers | Agegnew | TODO | Not started |
| BE-029 | Implement community campaign proposals and consent | Agegnew | TODO | Not started |
| BE-030 | Validate box economics and selection constraints | Agegnew | TODO | Not started |
| BE-031 | Implement box checkout and merchant child orders | Agegnew | TODO | Not started |
| BE-032 | Implement settlement statements and payout simulation | Agegnew | TODO | Not started |
| BE-033 | Implement the AirPay wallet demonstration adapter | Agegnew | TODO | Not started |
| BE-034 | Implement internal business and community reporting | Agegnew | TODO | Not started |
| BE-035 | Implement administrative verification and moderation | Agegnew | TODO | Not started |
| BE-036 | Implement privacy, audit and retention jobs | Agegnew | TODO | Not started |
| BE-037 | Implement deployment, backups and observability | Agegnew | TODO | Not started |
| BE-038 | Verify transaction security and reliability gates | Agegnew | TODO | Not started |
| BE-039 | Create reproducible fixtures and demo reset tooling | Agegnew | TODO | Not started |
| BE-040 | Add optional merchant listing and translation drafts | Agegnew | TODO | Not started |

## 5. Integration tracker

Detailed gates are in [integration](21-INTEGRATION-PLAN.md).

| ID | Gate | Owners | Status | Evidence / blocker |
|---|---|---|---|---|
| INT-001 | Freeze the first contract and start both workspaces | Both | TODO | Not started |
| INT-002 | Integrate onboarding, catalog and discovery | Both | TODO | Not started |
| INT-003 | Connect Sell, QR, payment, receipt and passport | Both | TODO | Not started |
| INT-004 | Integrate refunds and merchant-funded rewards | Both | TODO | Not started |
| INT-005 | Integrate discovery and the after-visit relationship | Both | TODO | Not started |
| INT-006 | Integrate community campaign and selectable box | Both | TODO | Not started |
| INT-007 | Rehearse, restore and freeze a demonstrable release | Both | TODO | Not started |

## 6. Operational decisions and future gates

The authoritative decision details are in [decisions and open questions](24-DECISIONS-AND-OPEN-QUESTIONS.md). This table records their effect on delivery; it does not request a new approval for ordinary documentation or prototype work.

| Gate | Owner | Safe prototype assumption | What it blocks |
|---|---|---|---|
| D-002 final brand/operator identity | Both | Liwa Community Platform / AirPay are working names | Final branding/public representations |
| D-003 payment provider and real wallet | Agegnew | Simulator/provider sandbox; real-money wallet disabled | Real online capture/wallet/multi-party transfer |
| D-004 merchant eligibility/verification evidence | Agegnew with organizer/merchant input | Synthetic profiles; approval workflow demonstrated | Live merchant onboarding/commerce policy |
| D-005 fulfillment model | Agegnew with participating merchants | Simulated hub/pickup/delivery states, clearly labeled | Promised real delivery/box fulfillment |
| D-006 fees and settlements | Agegnew | Demo fee configuration and simulated statements | Live payout rules and platform revenue commitment |
| D-007 tax/returns terms | Agegnew with merchants | Explicit test policy, no invented VAT assumption | Live customer checkout/receipt/refund policy |
| D-008 rewards/campaign funding | Both with participating merchants | Synthetic stock/funding only | Real rewards or sponsor-backed offers |
| D-009 communications/provider setup | Agegnew | Local inbox; separate consent modeled | Real automated messaging beyond approved setup |
| D-010 map/hosting/operational costs | Agegnew; Nati for client map limits | Configured test keys/list fallback | Live service commitments and allowed caching |
| D-011 privacy/retention policy | Agegnew | Synthetic data/minimized test records | Real data retention/deletion commitments |
| D-012 actual capacity and release cutline | Both | P0 first, retained-relationship flow next | A reliable date commitment for the full backlog |

Implementation blockers are not yet observed because implementation has not started. When one is found, add it below rather than silently replacing a required feature.

## 7. Blocker template

```text
Blocker ID:
Related tasks / decision:
Owner:
Observed problem:
What can continue safely:
Evidence required to unblock:
Next action and target review date:
Status:
```

## 8. Change and evidence log

| Date | Change | Owner | Evidence |
|---|---|---|---|
| 2026-12-05 | Initial documentation handover and task baseline | Team planning package | Markdown specifications and reference contracts; implementation unstarted |

For future changes, record a concise reason and affected task/rule IDs. If the team intentionally changes a DESIGN-BASELINE default, update the owning specification and decision log together. User-confirmed product choices must not disappear because an implementation shortcut is convenient.

## 9. First working session

1. Both read the README, product scope, business rules, core user flows and API/state contracts.
2. Agegnew starts BE-001/002 and confirms concrete runtime/package versions; Nati starts FE-001/002 and establishes the shared visual foundation.
3. Agree INT-001 contract examples and implement auth/permissions before opening private merchant actions.
4. Continue in dependency order toward the first counter-sale → receipt → passport slice.
5. Update actual availability and the cutline in the implementation plan. Keep all unfinished tasks visible.
