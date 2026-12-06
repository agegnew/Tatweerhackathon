# 25 — Requirements traceability

This matrix preserves all forty requirements from [the feature catalog](02-FEATURES.md). It maps the product intent to its owning documents, named team tasks, integration gates and baseline acceptance cases. A link is planned coverage, not a claim that tests have run. Each task card adds its own verification details; later findings extend the catalogue without renumbering IDs.

Document numbers resolve through [the index](README.md). Frontend tasks belong to **Nati** or **Simeion**, and backend tasks to **Agegnew** or **Simeion** (owners in [TASK-INDEX.csv](TASK-INDEX.csv) and [team responsibilities §2](17-TEAM-RESPONSIBILITIES.md)). INT gates belong to all three. The optional AI assistant remains a P2 draft-only feature. The rejected Personal Impact Score is intentionally excluded from the build.

| Requirement | Coverage | Documents | Frontend tasks | Backend tasks | Gate | Baseline checks |
|---|---|---|---|---|---|---|
| RQ-001 | Lasting local opportunity across visit lifecycle | 01,02,23 | FE-012, FE-019, FE-028, FE-039 | BE-009, BE-016, BE-025, BE-034 | INT-003, INT-005 | T-023, T-035 |
| RQ-002 | Guest browsing and verified passwordless identity | 03,05,14 | FE-005, FE-006 | BE-003, BE-004 | INT-001 | T-001, T-002, T-003 |
| RQ-003 | Merchant onboarding and verification | 03,05 | FE-008, FE-033 | BE-005, BE-035 | INT-002 | T-003, T-047 |
| RQ-004 | Permanent branches and temporary festival stalls | 02,05 | FE-009, FE-012 | BE-005, BE-009 | INT-002 | T-033 |
| RQ-005 | Products, variants, inventory and prices | 04,11 | FE-010, FE-014 | BE-006, BE-007, BE-010 | INT-002, INT-003 | T-006, T-007, T-008 |
| RQ-006 | Merchant photos and short videos | 02,13,14 | FE-011, FE-027 | BE-008, BE-024 | INT-002, INT-005 | T-043, T-034 |
| RQ-007 | Storefronts, search and discovery feed | 02,05,13 | FE-013, FE-027 | BE-006, BE-009, BE-024 | INT-002 | T-001, T-034 |
| RQ-008 | Map, public location and directions | 02,13 | FE-012 | BE-009 | INT-002 | T-032, T-033 |
| RQ-009 | Smart Explorer Route | 02,05,13 | FE-026 | BE-023 | INT-005 | T-032, T-033 |
| RQ-010 | Live Liwa timed activity | 02,04,13 | FE-027 | BE-024 | INT-005 | T-034 |
| RQ-011 | Merchant-controlled promotions | 04,08 | FE-025 | BE-022 | INT-004, INT-005 | T-031 |
| RQ-012 | Scoped ownership, managers, staff and admins | 03,14,17 | FE-007, FE-045, FE-033 | BE-004, BE-035 | INT-001 | T-003, T-004, T-005, T-047 |
| RQ-013 | Sell / lightweight POS | 05,06 | FE-014, FE-015 | BE-010, BE-012 | INT-003 | T-007, T-012 |
| RQ-014 | Secure QR and payer claim | 06,14 | FE-015, FE-016 | BE-011 | INT-003 | T-009, T-010, T-013 |
| RQ-015 | Cash, terminal and provider payment | 06,09 | FE-016, FE-017 | BE-012, BE-013 | INT-003 | T-011, T-012, T-014, T-015, T-017, T-018 |
| RQ-016 | Receipts and secure later guest claim | 05,06,12 | FE-017, FE-018 | BE-011, BE-015 | INT-003 | T-020, T-021 |
| RQ-017 | Purchase, visit and experience evidence/stamps | 07,11 | FE-019, FE-024 | BE-016, BE-021 | INT-003, INT-004 | T-022, T-030 |
| RQ-018 | Persistent passport; explicit reward expiry | 07,13 | FE-019, FE-021 | BE-016, BE-018 | INT-004 | T-022, T-029 |
| RQ-019 | Versioned passport challenges | 07 | FE-020 | BE-017 | INT-004 | T-022, T-024, T-030 |
| RQ-020 | Merchant-funded grants and redemption | 07,08 | FE-021, FE-025 | BE-018, BE-022 | INT-004 | T-028, T-029, T-048 |
| RQ-021 | Verified transaction reviews | 04,05 | FE-022 | BE-019 | INT-003 | T-027 |
| RQ-022 | Follow and save sellers | 02,05 | FE-030 | BE-026 | INT-005 | T-035 |
| RQ-023 | Independent opt-in newsletters and notifications | 04,14 | FE-030, FE-031 | BE-026, BE-027 | INT-005 | T-035, T-036 |
| RQ-024 | Online purchase and reorder after departure | 02,05,06 | FE-028, FE-029 | BE-025, BE-015 | INT-005 | T-023 |
| RQ-025 | Online completion earns passport stamps | 07 | FE-019, FE-029 | BE-016, BE-025 | INT-005 | T-023, T-022 |
| RQ-026 | Return to Liwa events and invitations | 02,05 | FE-032, FE-031 | BE-028, BE-027 | INT-005 | T-034, T-035, T-036 |
| RQ-027 | Voluntary community campaigns | 08 | FE-034, FE-035 | BE-029 | INT-006 | T-037 |
| RQ-028 | Selectable Liwa Box | 08,13 | FE-036 | BE-030, BE-031 | INT-006 | T-038, T-039 |
| RQ-029 | Worst-combination economics, budgets and stock | 08,11 | FE-034, FE-036 | BE-030, BE-031, BE-007 | INT-006 | T-038, T-039, T-040 |
| RQ-030 | Box fulfillment, refunds and settlement | 08,11,12 | FE-037, FE-023 | BE-031, BE-032, BE-020 | INT-006 | T-040, T-026 |
| RQ-031 | Merchant internal sales/retention analytics | 02,23 | FE-039 | BE-034 | INT-005, INT-007 | T-004 |
| RQ-032 | Regional internal analytics; no customer impact score | 01,02,23 | FE-039 | BE-034, BE-035 | INT-007 | T-047 |
| RQ-033 | English/Arabic, RTL and accessibility | 13 | FE-003, FE-041 | BE-001, BE-005 | INT-007 | T-045 |
| RQ-034 | Offline-friendly public browsing and recovery | 09,13,14 | FE-040 | BE-009, BE-038 | INT-007 | T-044 |
| RQ-035 | AirPay wallet simulation; live provider boundary | 06,14,24 | FE-038 | BE-033, BE-013 | INT-006, INT-007 | T-041, T-042 |
| RQ-036 | Trust, isolation, audit and operational reliability | 03,09,14,16 | FE-007, FE-042 | BE-004, BE-014, BE-036, BE-037, BE-038 | INT-007 | T-004, T-005, T-019, T-042, T-046, T-047 |
| RQ-037 | Refunds and reconciliation across payment methods | 06,07,11,12 | FE-023 | BE-020, BE-013 | INT-004 | T-018, T-024, T-025, T-026, T-048 |
| RQ-038 | Moderation, disputes and support | 03,14 | FE-033, FE-029 | BE-035 | INT-007 | T-027, T-043, T-047 |
| RQ-039 | Optional AI listing/translation drafts | 02,13 | FE-044 | BE-040 | INT-007 | T-003, T-043 |
| RQ-040 | Clean structure, team ownership and task contracts | 09,10,17,18,19,20,21,22 | FE-001, FE-004, FE-042 | BE-001, BE-002, BE-039 | INT-001, INT-007 | T-042, T-046 |

## Explicit exclusions and preserved boundaries

- No customer Personal Impact Score, charity pitch or guilt-based spending prompt.
- No merchant discount, reward or payout commitment without that merchant's acceptance.
- No automatic debit from scanning a QR.
- No newsletter enrollment from registration, purchase, follow, passport collection or review.
- No bank-verified label for merchant-confirmed cash/terminal evidence.
- No real-money internal wallet, live payout or assumed delivery agreement enabled by a demo screen.
- No separate native mobile app or microservices requirement introduced.
- No documentation outside `docs/`; no CLAUDE.md/AGENTS.md deliverable.

## Cross-domain acceptance ownership

The **frontend owners** (Nati and Simeion) prove the visitor/merchant/admin sees accurate prices, status, consent and recovery options. The **backend owners** (Agegnew, and Simeion for BE-030/032/034) prove those states are enforced by authoritative data, permissions, transactional invariants and provider evidence. **All three** complete the integrated journey with a second device/browser context and record evidence in [progress](22-PROGRESS.md).

The machine-readable API and SQL describe the complete planned system. P0/P1/P2 staging orders delivery; it does not remove an agreed feature. [Open decisions](24-DECISIONS-AND-OPEN-QUESTIONS.md) identify the live operating dependencies and safe prototype defaults.
