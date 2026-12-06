# 22 — Progress, blockers and decision log

**Snapshot date:** 6 December 2026, Asia/Dubai (team and backend status update; first issued 5 December 2026). **Purpose:** implementation tracking. **State:** the M0–M3 backend is implemented and tested on `main`; the frontend has not started. Simeion joined the team on 6 December 2026, and tasks were redistributed ([team responsibilities §2](17-TEAM-RESPONSIBILITIES.md)).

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

## 2. Dashboard

| Workstream | Owner | Total tasks | In review | In progress | TODO |
|---|---|---:|---:|---:|---:|
| Frontend / UI / UX | Nati | 26 | 0 | 0 | 26 |
| Frontend logic + 3 backend calculation tasks | Simeion | 22 (19 FE + 3 BE) | 0 | 0 | 22 |
| Backend / database / infrastructure | Agegnew | 37 | 37 | 0 | 0 |
| Shared integration gates | All three | 7 | 0 | 0 | 7 |
| Total | Team | 92 | 37 | 0 | 55 |

“In review” means implemented with automated acceptance evidence; DONE still requires the integrated journey through the frontend (INT gates). These counts describe the implementation backlog, not real customers, revenue or measured product progress. No live provider, merchant partnership, delivery agreement or pilot result is implied. The documentation package and reference schemas/contracts are starting specifications, not deployed software.

## 3. Frontend tracker

Detailed acceptance criteria are in the [frontend task list](19-FRONTEND-TASKS.md). Owners follow [team responsibilities §2](17-TEAM-RESPONSIBILITIES.md).

| ID | Task | Owner | Status | Evidence / blocker |
|---|---|---|---|---|
| FE-001 | Create the frontend workspace | Nati | TODO | Not started |
| FE-002 | Create the shared design system | Nati | TODO | Not started |
| FE-003 | Establish English, Arabic and RTL | Nati | TODO | Not started |
| FE-004 | Generate API client and realistic mocks | Simeion | TODO | Not started |
| FE-005 | Build application shells and public browsing | Nati | TODO | Not started |
| FE-006 | Implement passwordless authentication and sessions | Simeion | TODO | Not started |
| FE-007 | Implement business context and permission-aware navigation | Simeion | TODO | Not started |
| FE-008 | Build merchant onboarding and review status | Nati | TODO | Not started |
| FE-009 | Build profile and branch/stall management | Nati | TODO | Not started |
| FE-010 | Build catalog and inventory management | Nati | TODO | Not started |
| FE-011 | Build media upload and publishing UI | Nati | TODO | Not started |
| FE-012 | Build map and list discovery | Nati | TODO | Not started |
| FE-013 | Build public storefront and product detail | Nati | TODO | Not started |
| FE-014 | Build merchant Sell composer | Nati | TODO | Not started |
| FE-015 | Build checkout QR presentation and monitor | Nati | TODO | Not started |
| FE-016 | Build customer QR claim and payment choice | Simeion | TODO | Not started |
| FE-017 | Build payment outcome, receipt and guest claim | Simeion | TODO | Not started |
| FE-018 | Build merchant order handling and handover | Nati | TODO | Not started |
| FE-019 | Build persistent passport collection | Nati | TODO | Not started |
| FE-020 | Build challenge discovery and progress | Nati | TODO | Not started |
| FE-021 | Build reward reservation and redemption | Simeion | TODO | Not started |
| FE-022 | Build verified purchase reviews and merchant response | Nati | TODO | Not started |
| FE-023 | Build cancellation, refund and reversal experiences | Simeion | TODO | Not started |
| FE-024 | Build visit and experience stamp collection | Nati | TODO | Not started |
| FE-025 | Build merchant offers and reward configuration | Simeion | TODO | Not started |
| FE-026 | Build Smart Explorer Route | Nati | TODO | Not started |
| FE-027 | Build Live Liwa and video discovery | Nati | TODO | Not started |
| FE-028 | Build single-merchant online cart and checkout | Simeion | TODO | Not started |
| FE-029 | Build order history and delivery/pickup tracking | Simeion | TODO | Not started |
| FE-030 | Build follows and granular communication consent | Simeion | TODO | Not started |
| FE-031 | Build notifications and merchant newsletter UI | Simeion | TODO | Not started |
| FE-032 | Build Return to Liwa event discovery | Nati | TODO | Not started |
| FE-033 | Build region-scoped admin verification and moderation | Nati | TODO | Not started |
| FE-034 | Build community campaign administration | Nati | TODO | Not started |
| FE-035 | Build merchant campaign acceptance | Nati | TODO | Not started |
| FE-036 | Build selectable Liwa Box | Simeion | TODO | Not started |
| FE-037 | Build box fulfillment and settlement views | Simeion | TODO | Not started |
| FE-038 | Build sandbox wallet experience | Simeion | TODO | Not started |
| FE-039 | Build merchant and community analytics | Simeion | TODO | Not started |
| FE-040 | Complete PWA and offline recovery | Simeion | TODO | Not started |
| FE-041 | Verify accessibility, responsiveness and performance | Nati | TODO | Not started |
| FE-042 | Implement cross-app contract and journey tests | Simeion | TODO | Not started |
| FE-043 | Prepare demo interface data and walkthrough | Nati | TODO | Not started |
| FE-044 | Build optional AI listing/translation draft UI | Nati | TODO | Not started |
| FE-045 | Build team invitations and granular permissions | Simeion | TODO | Not started |

## 4. Backend tracker

Detailed acceptance criteria are in the [backend task list](20-BACKEND-TASKS.md). As-built notes are in `docs/BACKEND-PROGRESS.md` at the repository root.

| ID | Task | Owner | Status | Evidence / blocker |
|---|---|---|---|---|
| BE-001 | Bootstrap the backend workspace and configuration | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-002 | Implement the database migration foundation | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-003 | Implement OTP authentication and server sessions | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-004 | Enforce business, branch and region permissions | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-005 | Implement merchant onboarding and branch lifecycle | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-006 | Build product, variant and price APIs | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-007 | Implement inventory, holds and movements | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-008 | Implement safe media upload and publication | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-009 | Implement public map and discovery queries | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-010 | Build authoritative checkout composition and quoting | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-011 | Implement QR links, payer binding and receipt claims | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-012 | Record manual cash and external-terminal sales | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-013 | Integrate the payment adapter and provider sandbox | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-014 | Implement transactional outbox and event consumers | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-015 | Implement order finalization, fulfillment and receipts | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-016 | Implement the persistent passport and purchase stamps | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-017 | Implement versioned challenges and eligibility | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-018 | Implement funded rewards and atomic redemption | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-019 | Implement transaction-linked reviews and seller replies | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-020 | Implement cancellations, refunds and compensation | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-021 | Implement visit and experience verification | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-022 | Implement merchant offers and pricing eligibility | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-023 | Build Smart Explorer Route planning | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-024 | Implement Live Liwa, posts and video discovery | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-025 | Implement after-visit single-merchant ordering | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-026 | Implement follows and separate communication consent | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-027 | Implement transactional and consented notifications | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-028 | Implement Return to Liwa events and future offers | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-029 | Implement community campaign proposals and consent | Agegnew | IN_REVIEW | Merged to main; campaigns.spec 24 tests; BE-030 seam CampaignEconomicsService; evidence in docs/BACKEND-PROGRESS.md |
| BE-030 | Validate box economics and selection constraints | Simeion | TODO | Not started |
| BE-031 | Implement box checkout and merchant child orders | Agegnew | IN_REVIEW | Merged to main; liwa-box.spec 22 tests; BE-030 quote seam box-quote.contract.ts; delivery simulated (D-005) |
| BE-032 | Implement settlement statements and payout simulation | Simeion | TODO | Not started |
| BE-033 | Implement the AirPay wallet demonstration adapter | Agegnew | IN_REVIEW | Merged to main; demo-wallet.spec 14 tests; local/test/demo only |
| BE-034 | Implement internal business and community reporting | Simeion | TODO | Not started |
| BE-035 | Implement administrative verification and moderation | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-036 | Implement privacy, audit and retention jobs | Agegnew | IN_REVIEW | Merged to main (edc1125); full suite 427/427; evidence in docs/BACKEND-PROGRESS.md |
| BE-037 | Implement deployment, backups and observability | Agegnew | IN_REVIEW | Merged to main (edc1125); local deployment/backup/restore rehearsal; evidence in docs/BACKEND-PROGRESS.md |
| BE-038 | Verify transaction security and reliability gates | Agegnew | IN_REVIEW | Full suite in band 506/506 (47 suites) on the integrated P2 tip; race/replay/forgery tests per slice; independent review |
| BE-039 | Create reproducible fixtures and demo reset tooling | Agegnew | IN_REVIEW | Implemented on main (fe723a8); evidence in docs/BACKEND-PROGRESS.md |
| BE-040 | Add optional merchant listing and translation drafts | Agegnew | IN_REVIEW | Merged to main; disabled by default; content-assist specs 11 tests; provider approval needed before live use |

## 5. Integration tracker

Detailed gates are in [integration](21-INTEGRATION-PLAN.md).

| ID | Gate | Owners | Status | Evidence / blocker |
|---|---|---|---|---|
| INT-001 | Freeze the first contract and start both workspaces | All three | TODO | Not started |
| INT-002 | Integrate onboarding, catalog and discovery | All three | TODO | Not started |
| INT-003 | Connect Sell, QR, payment, receipt and passport | All three | TODO | Not started |
| INT-004 | Integrate refunds and merchant-funded rewards | All three | TODO | Not started |
| INT-005 | Integrate discovery and the after-visit relationship | All three | TODO | Not started |
| INT-006 | Integrate community campaign and selectable box | All three | TODO | Not started |
| INT-007 | Rehearse, restore and freeze a demonstrable release | All three | TODO | Not started |

## 6. Operational decisions and future gates

The authoritative decision details are in [decisions and open questions](24-DECISIONS-AND-OPEN-QUESTIONS.md). This table records their effect on delivery; it does not request a new approval for ordinary documentation or prototype work.

| Gate | Owner | Safe prototype assumption | What it blocks |
|---|---|---|---|
| D-002 final brand/operator identity | Team | Liwa Community Platform / AirPay are working names | Final branding/public representations |
| D-003 payment provider and real wallet | Agegnew | Simulator/provider sandbox; real-money wallet disabled | Real online capture/wallet/multi-party transfer |
| D-004 merchant eligibility/verification evidence | Agegnew with organizer/merchant input | Synthetic profiles; approval workflow demonstrated | Live merchant onboarding/commerce policy |
| D-005 fulfillment model | Agegnew with participating merchants | Simulated hub/pickup/delivery states, clearly labeled | Promised real delivery/box fulfillment |
| D-006 fees and settlements | Agegnew | Demo fee configuration and simulated statements | Live payout rules and platform revenue commitment |
| D-007 tax/returns terms | Agegnew with merchants | Explicit test policy, no invented VAT assumption | Live customer checkout/receipt/refund policy |
| D-008 rewards/campaign funding | Team with participating merchants | Synthetic stock/funding only | Real rewards or sponsor-backed offers |
| D-009 communications/provider setup | Agegnew | Local inbox; separate consent modeled | Real automated messaging beyond approved setup |
| D-010 map/hosting/operational costs | Agegnew; Nati for client map limits | Configured test keys/list fallback | Live service commitments and allowed caching |
| D-011 privacy/retention policy | Agegnew | Synthetic data/minimized test records | Real data retention/deletion commitments |
| D-012 actual capacity and release cutline | Team | P0 first, retained-relationship flow next | A reliable date commitment for the full backlog |

No implementation blocker is recorded yet. When one is found, add it below rather than silently replacing a required feature.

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
| 2026-12-06 | Backend statuses synced: BE-001–028, BE-035, BE-038, BE-039 IN_REVIEW; BE-036/037 IN_PROGRESS | Agegnew | `main` at fe723a8, `docs/BACKEND-PROGRESS.md`; full backend suite 408/408 |
| 2026-12-07 | Backend P2 synced: BE-029, BE-031, BE-033, BE-040 and BE-036/037 IN_REVIEW (all 37 Agegnew tasks). Platform region grants added under BE-004/BE-035. OpenAPI 182/189 implemented; the 7 left are BE-030/032/034 | Agegnew | `main` at eb63b99, `docs/BACKEND-PROGRESS.md`; full backend suite 506/506 (47 suites) |
| 2026-12-06 | Simeion joined. Reassigned to Simeion: BE-030, BE-032, BE-034 and FE-004, FE-006–007, FE-016–017, FE-021, FE-023, FE-025, FE-028–031, FE-036–040, FE-042, FE-045. GitHub path ownership and shared-file rules added | Team | [17-TEAM-RESPONSIBILITIES.md](17-TEAM-RESPONSIBILITIES.md) §2 and §11 |

For future changes, record a concise reason and affected task/rule IDs. If the team intentionally changes a DESIGN-BASELINE default, update the owning specification and decision log together. User-confirmed product choices must not disappear because an implementation shortcut is convenient.

## 9. First working session

1. Everyone reads the README, product scope, business rules, core user flows and API/state contracts.
2. Nati starts FE-001/002 and establishes the workspace and shared visual foundation. Simeion starts BE-034, then FE-004 as soon as FE-001 lands. Agegnew supports both frontend owners, the BE-030/032 seams and the INT gates.
3. Agree INT-001 contract examples and implement auth/permissions before opening private merchant actions.
4. Continue in dependency order toward the first counter-sale → receipt → passport slice.
5. Update actual availability and the cutline in the implementation plan. Keep all unfinished tasks visible.
